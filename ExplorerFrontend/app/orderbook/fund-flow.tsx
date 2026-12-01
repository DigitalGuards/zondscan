'use client';
import { SITE_NAME } from '../lib/site';

import { useMemo, useState } from 'react';
import { useParentSize } from '@visx/responsive';
import axios from 'axios';
import { useQuery } from '@tanstack/react-query';
import config from '../../config';
import { isArray, isRecord, InvalidInputError } from '../lib/guards';
import { palette } from '../lib/theme';
import {
  axisLabelPlacement,
  columnLabelPlacement,
  columnPath,
  coverageNotice,
  flowBaselineY,
  flowColumn,
  flowTicks,
  niceFlowScale,
  formatBandLabel,
  formatBandRange,
  formatCompactQuantity,
  formatFlowDay,
  formatFlowInterval,
  formatFlowPeriod,
  formatFlowTimestamp,
  formatSignedQuantity,
  formatWindowLabel,
  orderBuckets,
  type FlowScale,
  type MarketFlowBucket,
  type MarketFlowCoverage,
  type MarketFlowPoint,
  type MarketFundFlowResponse,
  type MarketSizeBands,
  type MarketVenueInfo,
} from '../lib/marketflow';

function num(rec: Record<string, unknown>, key: string): number {
  const val = rec[key];
  return typeof val === 'number' ? val : 0;
}

function parseVenueInfo(raw: unknown): MarketVenueInfo | null {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    typeof raw.name !== 'string' ||
    typeof raw.symbol !== 'string' ||
    typeof raw.quoteAsset !== 'string'
  ) {
    return null;
  }
  return { id: raw.id, name: raw.name, symbol: raw.symbol, quoteAsset: raw.quoteAsset };
}

function parseFlowBucket(raw: unknown): MarketFlowBucket | null {
  if (!isRecord(raw) || typeof raw.bucket !== 'string') return null;
  return {
    bucket: raw.bucket,
    buyQuantity: num(raw, 'buyQuantity'),
    sellQuantity: num(raw, 'sellQuantity'),
    netQuantity: num(raw, 'netQuantity'),
    buyQuote: num(raw, 'buyQuote'),
    sellQuote: num(raw, 'sellQuote'),
    netQuote: num(raw, 'netQuote'),
    buyTradeCount: num(raw, 'buyTradeCount'),
    sellTradeCount: num(raw, 'sellTradeCount'),
  };
}

function parseFlowPoints(raw: unknown): MarketFlowPoint[] {
  if (!isArray(raw)) return [];
  return raw.flatMap((item) =>
    isRecord(item) && typeof item.time === 'number'
      ? [
          {
            time: item.time,
            buyQuantity: num(item, 'buyQuantity'),
            sellQuantity: num(item, 'sellQuantity'),
            netQuantity: num(item, 'netQuantity'),
          },
        ]
      : []
  );
}

function parseFundFlowResponse(raw: unknown): MarketFundFlowResponse {
  if (!isRecord(raw)) throw new InvalidInputError('Invalid fund flow response');
  const venue = parseVenueInfo(raw.venue);
  const totals = parseFlowBucket(raw.totals);
  const bandsRec = isRecord(raw.bands) ? raw.bands : null;
  const coverageRec = isRecord(raw.coverage) ? raw.coverage : null;
  if (!venue || !totals || !bandsRec || !coverageRec) {
    throw new InvalidInputError('Incomplete fund flow response');
  }
  const bands: MarketSizeBands = {
    mediumFrom: num(bandsRec, 'mediumFrom'),
    largeFrom: num(bandsRec, 'largeFrom'),
    quoteAsset: typeof bandsRec.quoteAsset === 'string' ? bandsRec.quoteAsset : venue.quoteAsset,
  };
  const coverage: MarketFlowCoverage = {
    firstTradeAt: typeof coverageRec.firstTradeAt === 'number' ? coverageRec.firstTradeAt : null,
    lastTradeAt: typeof coverageRec.lastTradeAt === 'number' ? coverageRec.lastTradeAt : null,
    tradeCount: num(coverageRec, 'tradeCount'),
    complete: typeof coverageRec.complete === 'boolean' ? coverageRec.complete : false,
  };
  return {
    venue,
    venues: isArray(raw.venues)
      ? raw.venues.map(parseVenueInfo).filter((v): v is MarketVenueInfo => v !== null)
      : [venue],
    window: typeof raw.window === 'string' ? raw.window : '1d',
    windows: isArray(raw.windows)
      ? raw.windows.filter((w): w is string => typeof w === 'string')
      : [],
    windowStart: num(raw, 'windowStart'),
    windowEnd: num(raw, 'windowEnd'),
    seriesStepMs: num(raw, 'seriesStepMs'),
    bands,
    buckets: isArray(raw.buckets)
      ? raw.buckets.map(parseFlowBucket).filter((b): b is MarketFlowBucket => b !== null)
      : [],
    totals,
    series: parseFlowPoints(raw.series),
    daily: parseFlowPoints(raw.daily),
    dailyDays: typeof raw.dailyDays === 'number' ? raw.dailyDays : undefined,
    dailyStart: typeof raw.dailyStart === 'number' ? raw.dailyStart : undefined,
    dailyEnd: typeof raw.dailyEnd === 'number' ? raw.dailyEnd : undefined,
    coverage,
  };
}

// The chart renders in pixel space: the SVG viewport and its viewBox are the
// measured width, so one unit is one pixel. A fixed viewBox scaled by w-full
// instead ties height AND type size to the container's width, which made the
// two charts render at different heights and different label sizes purely
// because one sits in a half-width grid column.
const CHART_HEIGHT = 220;
const PADDING = { top: 16, right: 12, bottom: 22, left: 46 };
const MIN_PLOT_WIDTH = 120;
const PLOT_HEIGHT = CHART_HEIGHT - PADDING.top - PADDING.bottom;

// Marks stay thin and the band's leftover width is air, so columns never
// fuse into a solid block at low point counts.
const MAX_BAR_WIDTH = 24;
const BAR_GAP = 2;
const CORNER_RADIUS = 4;

const GRID_COLOR = 'var(--color-border)';
const ZERO_LINE_COLOR = palette.textMuted;

interface ChartPoint {
  time: number;
  value: number;
  label: string;
  detail: string;
}

function DivergingColumnChart({
  points,
  title,
  emphasise,
  valueUnit,
}: {
  points: ChartPoint[];
  title: string;
  /** Indices to direct-label. Labelling every column reads as noise, so the
   *  caller picks the few that carry the story. */
  emphasise: number[];
  valueUnit: string;
}): JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  const { parentRef, width } = useParentSize({ debounceTime: 40 });

  const chartWidth = Math.max(MIN_PLOT_WIDTH + PADDING.left + PADDING.right, width);
  const plotWidth = chartWidth - PADDING.left - PADDING.right;

  const scale: FlowScale = useMemo(
    () => niceFlowScale(points.map((point) => point.value)),
    [points]
  );
  const baseline = flowBaselineY(scale, PLOT_HEIGHT);
  const ticks = flowTicks(scale);
  const bandWidth = points.length > 0 ? plotWidth / points.length : plotWidth;
  const barWidth = Math.max(3, Math.min(MAX_BAR_WIDTH, bandWidth - BAR_GAP));
  const labelWidth = Math.max(5, ...points.map((point) => point.label.length)) * 6 + 16;
  const labelCount = Math.max(1, Math.min(6, Math.floor(plotWidth / labelWidth)));
  const labelEvery = Math.max(1, Math.ceil(points.length / labelCount));
  const emphasised = new Set(emphasise);
  const activePoint = active === null ? null : points[active];

  return (
    <div ref={parentRef} className="relative mt-2 w-full" style={{ height: CHART_HEIGHT }}>
      <svg
        width={chartWidth}
        height={CHART_HEIGHT}
        viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}
        role="group"
        aria-label={title}
      >
        <g transform={`translate(${PADDING.left} ${PADDING.top})`}>
          {ticks.map((tick) => {
            const y = flowColumn(tick, scale, PLOT_HEIGHT);
            const tickY = tick >= 0 ? y.y : y.y + y.height;
            return (
              <g key={tick}>
                <line
                  x1={0}
                  x2={plotWidth}
                  y1={tickY}
                  y2={tickY}
                  stroke={tick === 0 ? ZERO_LINE_COLOR : GRID_COLOR}
                  strokeWidth={1}
                />
                <text
                  x={-8}
                  y={tickY + 3}
                  textAnchor="end"
                  fill={palette.textMuted}
                  fontSize={10}
                  fontFamily="IBM Plex Mono, ui-monospace, monospace"
                >
                  {formatCompactQuantity(tick)}
                </text>
              </g>
            );
          })}

          {points.map((point, index) => {
            const column = flowColumn(point.value, scale, PLOT_HEIGHT);
            const x = index * bandWidth + (bandWidth - barWidth) / 2;
            const positive = point.value >= 0;
            const isActive = active === index;
            const describedValue = `${formatSignedQuantity(point.value)} ${valueUnit}`;
            return (
              <g
                key={point.time}
                role="img"
                aria-label={`${point.detail}: net buy volume ${describedValue}`}
                tabIndex={0}
                className="cursor-help outline-none"
                onMouseEnter={() => { setActive(index); }}
                onMouseLeave={() => { setActive((current) => (current === index ? null : current)); }}
                onFocus={() => { setActive(index); }}
                onBlur={() => { setActive((current) => (current === index ? null : current)); }}
              >
                {/* Full-height hit area so the pointer target is far larger
                    than the mark, which can be only a few pixels tall. */}
                <rect
                  x={index * bandWidth}
                  y={0}
                  width={bandWidth}
                  height={PLOT_HEIGHT}
                  fill={isActive ? palette.backgroundSecondary : 'transparent'}
                />
                {column.height > 0.15 && (
                  <path
                    d={columnPath(x, barWidth, column.y, column.height, positive, CORNER_RADIUS)}
                    fill={positive ? palette.success : palette.error}
                    opacity={active === null || isActive ? 1 : 0.55}
                  />
                )}
                {emphasised.has(index) &&
                  (() => {
                    const placement = columnLabelPlacement(column, positive, PLOT_HEIGHT);
                    if (!placement.visible) return null;
                    return (
                      <text
                        x={x + barWidth / 2}
                        y={placement.y}
                        textAnchor="middle"
                        // Ink on the fill when the label sits inside the
                        // column, so it clears the mark's light hue.
                        fill={placement.inside ? palette.background : palette.textSecondary}
                        fontSize={10}
                        fontWeight={placement.inside ? 600 : 400}
                        fontFamily="IBM Plex Mono, ui-monospace, monospace"
                      >
                        {formatSignedQuantity(point.value)}
                      </text>
                    );
                  })()}
              </g>
            );
          })}

          {points.map((point, index) => {
            if (index % labelEvery !== 0) return null;
            const placement = axisLabelPlacement(
              index * bandWidth + bandWidth / 2,
              point.label.length,
              plotWidth
            );
            return (
              <text
                key={`label:${point.time}`}
                x={placement.x}
                y={PLOT_HEIGHT + 14}
                textAnchor={placement.anchor}
                fill={palette.textMuted}
                fontSize={10}
                fontFamily="IBM Plex Mono, ui-monospace, monospace"
              >
                {point.label}
              </text>
            );
          })}
        </g>
      </svg>

      {activePoint && (
        <div
          className="pointer-events-none absolute z-10 w-48 max-w-full -translate-x-1/2 -translate-y-full rounded-lg border border-border bg-background/95 px-2.5 py-1.5 text-xs shadow-lg backdrop-blur-sm"
          style={{
            // Pixel space, same as the SVG, so the tooltip tracks its column
            // exactly at any container width.
            left: Math.max(
              100,
              Math.min(chartWidth - 100, PADDING.left + (active ?? 0) * bandWidth + bandWidth / 2)
            ),
            top: PADDING.top + baseline,
          }}
          role="status"
        >
          <p className="font-mono text-[11px] text-text-muted">{activePoint.detail}</p>
          <p className="mt-0.5 font-mono text-text-primary">
            Net buy volume {formatSignedQuantity(activePoint.value)} {valueUnit}
          </p>
        </div>
      )}

      {/* Table twin: every plotted value stays reachable without relying on
          the hover layer or on telling the two mark colours apart. */}
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">Net buy volume ({valueUnit})</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={`row:${point.time}`}>
              <th scope="row">{point.detail}</th>
              <td>{formatSignedQuantity(point.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function extremeIndex(points: ChartPoint[]): number[] {
  if (points.length === 0) return [];
  let index = 0;
  for (let i = 1; i < points.length; i += 1) {
    if (Math.abs(points[i].value) > Math.abs(points[index].value)) index = i;
  }
  return Math.abs(points[index].value) > 0 ? [index] : [];
}

export default function FundFlowPanel(): JSX.Element {
  const [windowId, setWindowId] = useState('1d');
  const [venueId, setVenueId] = useState<string>('');

  const query = useQuery<MarketFundFlowResponse>({
    queryKey: ['market-fundflow', venueId || 'default', windowId],
    queryFn: async () => {
      const params = new URLSearchParams({ window: windowId });
      if (venueId) params.set('venue', venueId);
      const response = await axios.get<unknown>(
        `${config.handlerUrl}/market/fundflow?${params.toString()}`,
        { timeout: 12_000 }
      );
      return parseFundFlowResponse(response.data);
    },
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 15_000,
    // Hold the previous rollup while a new one loads: a skeleton on every
    // refetch would make the panel jump on a 30s cycle.
    placeholderData: (previous) => previous,
    retry: 2,
  });

  const data = query.data;

  const seriesPoints = useMemo<ChartPoint[]>(
    () =>
      (data?.series ?? []).map((point: MarketFlowPoint) => ({
        time: point.time,
        value: point.netQuantity,
        label: formatFlowPeriod(
          point.time,
          data?.seriesStepMs ?? 0,
          (data?.windowEnd ?? 0) - (data?.windowStart ?? 0)
        ),
        detail: formatFlowTimestamp(point.time),
      })),
    [data]
  );

  const dailyPoints = useMemo<ChartPoint[]>(
    () =>
      (data?.daily ?? []).map((point: MarketFlowPoint) => ({
        time: point.time,
        value: point.netQuantity,
        label: formatFlowDay(point.time),
        detail: formatFlowTimestamp(point.time),
      })),
    [data]
  );

  if (query.isError && !data) {
    return (
      <section className="card p-6 text-center" aria-label="Fund flow">
        <h2 className="font-display text-xl font-semibold text-text-primary">
          Fund flow unavailable
        </h2>
        <p className="mt-2 text-sm text-text-secondary">
          {SITE_NAME} could not load the collected trade rollup.
        </p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="mt-4 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-background hover:bg-accent-hover"
        >
          Retry
        </button>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="card p-4" aria-label="Fund flow">
        <div className="h-5 w-40 skeleton rounded mb-3" />
        <div className="h-48 skeleton rounded-lg" />
      </section>
    );
  }

  const buckets = orderBuckets(data.buckets);
  const notice = coverageNotice(data.coverage, data.windowStart);
  const hasFlow = data.totals.buyTradeCount + data.totals.sellTradeCount > 0;
  const hasDailyFlow = data.daily.some((point) => point.buyQuantity > 0 || point.sellQuantity > 0);
  const dailyDays = data.dailyDays ?? data.daily.length;
  const dailyNotice = coverageNotice(
    data.coverage,
    data.dailyStart ?? (data.daily.length > 0 ? data.daily[0].time : data.windowStart)
  );
  const dailyEmphasis = (() => {
    const marks = new Set(extremeIndex(dailyPoints));
    if (dailyPoints.length > 0) marks.add(dailyPoints.length - 1);
    return [...marks];
  })();

  return (
    <section
      className="card min-w-0 overflow-hidden"
      aria-label="Fund flow analysis"
      aria-busy={query.isFetching}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-text-primary">
            Fund flow analysis
          </h2>
          <p className="text-xs text-text-muted mt-0.5">
            {data.venue.name} {data.venue.symbol} taker buy and sell volume
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.venues.length > 1 && (
            <label className="flex items-center gap-2 text-xs text-text-muted">
              <span className="hidden sm:inline">Venue</span>
              <select
                value={venueId || data.venue.id}
                onChange={(event) => { setVenueId(event.target.value); }}
                className="rounded-md border border-border bg-surface-2 px-2 py-1.5 text-xs text-text-primary outline-none focus:border-accent"
                aria-label="Trading venue"
              >
                {data.venues.map((venue) => (
                  <option key={venue.id} value={venue.id}>
                    {venue.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div
            className="flex max-w-full flex-wrap gap-0.5 rounded-lg border border-border bg-surface p-0.5"
            role="group"
            aria-label="Analysis timeframe"
          >
            {data.windows.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => { setWindowId(option); }}
                aria-pressed={option === windowId}
                className={`min-h-9 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  option === windowId
                    ? 'bg-surface-3 text-text-primary'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                {formatWindowLabel(option)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {query.isPlaceholderData && (
        <p role="status" className="border-b border-border px-4 py-2 text-xs text-text-secondary">
          Loading {formatWindowLabel(windowId)} data. Showing the previous{' '}
          {formatWindowLabel(data.window)} view until it arrives.
        </p>
      )}
      {query.isError && (
        <p role="alert" className="border-b border-border px-4 py-2 text-xs text-warning">
          Refresh failed. Showing the last loaded data.{' '}
          <button type="button" className="underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      )}

      <div className={`transition-opacity ${query.isFetching ? 'opacity-60' : 'opacity-100'}`}>
        {notice && (
          <p className="border-b border-border bg-surface-2 px-4 py-2 text-xs text-text-secondary">
            {notice}
          </p>
        )}

        <div className="grid gap-4 p-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="eyebrow">Net buy volume, {formatWindowLabel(data.window)}</h3>
              <p
                className={`num text-lg sm:text-xl font-medium ${
                  data.totals.netQuantity >= 0 ? 'text-success' : 'text-error'
                }`}
              >
                {formatSignedQuantity(data.totals.netQuantity)} QRL
              </p>
            </div>

            <table className="mt-3 w-full table-fixed">
              <thead>
                <tr className="text-[11px] font-medium uppercase tracking-[0.12em] text-text-muted">
                  <th scope="col" className="py-1.5 pr-2 text-left font-medium">
                    Trade size
                  </th>
                  <th scope="col" className="py-1.5 px-2 text-right font-medium">
                    Buy
                  </th>
                  <th scope="col" className="py-1.5 px-2 text-right font-medium">
                    Sell
                  </th>
                  <th scope="col" className="py-1.5 pl-2 text-right font-medium">
                    Net
                  </th>
                </tr>
              </thead>
              <tbody className="font-mono text-xs">
                {buckets.map((bucket) => (
                  <tr key={bucket.bucket} className="border-t border-border/50">
                    <th scope="row" className="py-2 pr-2 text-left font-normal">
                      <span className="block text-text-primary">
                        {formatBandLabel(bucket.bucket)}
                      </span>
                      <span className="block text-[10px] text-text-muted">
                        {formatBandRange(bucket.bucket, data.bands)}
                      </span>
                    </th>
                    <td className="py-2 px-2 text-right text-text-primary">
                      <span
                        className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle"
                        style={{ backgroundColor: palette.success }}
                        aria-hidden="true"
                      />
                      {formatCompactQuantity(bucket.buyQuantity)}
                    </td>
                    <td className="py-2 px-2 text-right text-text-primary">
                      <span
                        className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle"
                        style={{ backgroundColor: palette.error }}
                        aria-hidden="true"
                      />
                      {formatCompactQuantity(bucket.sellQuantity)}
                    </td>
                    <td className="py-2 pl-2 text-right text-text-primary">
                      {formatSignedQuantity(bucket.netQuantity)}
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-border">
                  <th scope="row" className="py-2 pr-2 text-left font-normal text-text-secondary">
                    Total
                  </th>
                  <td className="py-2 px-2 text-right text-text-primary">
                    {formatCompactQuantity(data.totals.buyQuantity)}
                  </td>
                  <td className="py-2 px-2 text-right text-text-primary">
                    {formatCompactQuantity(data.totals.sellQuantity)}
                  </td>
                  <td className="py-2 pl-2 text-right text-text-primary">
                    {formatSignedQuantity(data.totals.netQuantity)}
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-text-muted">
              Size bands are {SITE_NAME}&apos;s own classification by {data.bands.quoteAsset} notional.
              Quantities are QRL.
            </p>
          </div>

          <div>
            <h3 className="eyebrow">Net buy volume per {formatFlowInterval(data.seriesStepMs)}</h3>
            {hasFlow ? (
              <DivergingColumnChart
                points={seriesPoints}
                title={`Net QRL buy volume per ${formatFlowInterval(data.seriesStepMs)} over ${formatWindowLabel(data.window)}`}
                emphasise={extremeIndex(seriesPoints)}
                valueUnit="QRL"
              />
            ) : (
              <EmptyChart />
            )}
          </div>
        </div>

        <div className="border-t border-border p-4">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="eyebrow">Daily net buy volume, last {dailyDays} days</h3>
            <p className="text-[11px] text-text-muted">UTC days, today in progress</p>
          </div>
          {dailyNotice && dailyNotice !== notice && (
            <p className="mt-2 text-xs text-text-secondary">{dailyNotice}</p>
          )}
          {hasDailyFlow ? (
            <DivergingColumnChart
              points={dailyPoints}
              title={`Daily net QRL buy volume over the last ${dailyDays} UTC days`}
              emphasise={dailyEmphasis}
              valueUnit="QRL"
            />
          ) : (
            <EmptyChart />
          )}
        </div>
        <div className="border-t border-border px-4 py-3 text-xs leading-relaxed text-text-muted">
          <p>
            Net buy volume is taker buy volume minus taker sell volume, measured in QRL. Positive
            values indicate more buying; negative values indicate more selling. Deposits and
            withdrawals are excluded.
          </p>
          <p className="mt-1">
            Recorded executions only; collection gaps may exist. Empty intervals indicate no
            recorded trades.{' '}
            {data.coverage.lastTradeAt !== null &&
              `Last recorded trade: ${formatFlowTimestamp(data.coverage.lastTradeAt)}.`}
          </p>
        </div>
      </div>
    </section>
  );
}

function EmptyChart(): JSX.Element {
  return (
    <div className="mt-2 flex h-40 items-center justify-center rounded-lg border border-dashed border-border px-6 text-center">
      <p className="text-xs text-text-muted">
        No trades recorded for this period. Values reflect the available collected history.
      </p>
    </div>
  );
}
