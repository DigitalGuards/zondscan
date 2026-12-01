'use client';

import { useMemo, useState } from 'react';
import axios from 'axios';
import { useQuery } from '@tanstack/react-query';
import config from '../../config';
import Badge from '../components/Badge';
import { isArray, isOneOf, isRecord, InvalidInputError } from '../lib/guards';
import { formatGasPrice, hexToBigInt, hexToNumber, formatBigGas } from '../lib/helpers';
import {
  formatWeiCompact,
  parseBigIntQuantity,
  sumBigIntStrings,
} from '../lib/explorerTelemetry';
import { palette, chartTheme } from '../lib/theme';
import { usePreferences } from '../components/PreferencesProvider';
import type { TimeZonePreference } from '../lib/preferences';
import { useDisplayCurrency } from '../components/useDisplayCurrency';

interface GasSummary {
  avgGasPriceHex: string;
  avgGasUsedHex: string;
  avgGasLimitHex: string;
  avgBlockTimeSec: number | null;
  pendingCount: number;
  lastBlockNumberHex: string;
  lastGasUsedHex: string;
  lastGasLimitHex: string;
  gasPriceHistogram: { shorLow: number; shorHigh: number; count: number }[];
  qrlUsdPrice?: number;
}

interface GasHistoryRow {
  blockNumber: number;
  timestamp: number;
  gasUsed: string;
  gasLimit: string;
  baseFeePerGas: string;
  baseFeeBurnedWei?: string;
  priorityTipsWei?: string;
  txCount: number;
}

interface GasHistoryResp {
  range: '24h' | '7d';
  data: GasHistoryRow[];
}

const GAS_RANGES = ['24h', '7d'] as const;

function parseGasSummary(raw: unknown): GasSummary {
  if (!isRecord(raw)) throw new InvalidInputError('Invalid gas summary');
  const histogram = isArray(raw.gasPriceHistogram)
    ? raw.gasPriceHistogram.flatMap((b) =>
        isRecord(b) &&
        typeof b.shorLow === 'number' &&
        typeof b.shorHigh === 'number' &&
        typeof b.count === 'number'
          ? [{ shorLow: b.shorLow, shorHigh: b.shorHigh, count: b.count }]
          : []
      )
    : [];
  return {
    avgGasPriceHex: typeof raw.avgGasPriceHex === 'string' ? raw.avgGasPriceHex : '0x0',
    avgGasUsedHex: typeof raw.avgGasUsedHex === 'string' ? raw.avgGasUsedHex : '0x0',
    avgGasLimitHex: typeof raw.avgGasLimitHex === 'string' ? raw.avgGasLimitHex : '0x0',
    avgBlockTimeSec: typeof raw.avgBlockTimeSec === 'number' ? raw.avgBlockTimeSec : null,
    pendingCount: typeof raw.pendingCount === 'number' ? raw.pendingCount : 0,
    lastBlockNumberHex: typeof raw.lastBlockNumberHex === 'string' ? raw.lastBlockNumberHex : '0x0',
    lastGasUsedHex: typeof raw.lastGasUsedHex === 'string' ? raw.lastGasUsedHex : '0x0',
    lastGasLimitHex: typeof raw.lastGasLimitHex === 'string' ? raw.lastGasLimitHex : '0x0',
    gasPriceHistogram: histogram,
    qrlUsdPrice: typeof raw.qrlUsdPrice === 'number' ? raw.qrlUsdPrice : undefined,
  };
}

function parseGasHistoryResp(raw: unknown, fallbackRange: '24h' | '7d'): GasHistoryResp {
  if (!isRecord(raw)) throw new InvalidInputError('Invalid gas history');
  const rows: GasHistoryRow[] = isArray(raw.data)
    ? raw.data.flatMap((r) =>
        isRecord(r) && typeof r.blockNumber === 'number' && typeof r.timestamp === 'number'
          ? [
              {
                blockNumber: r.blockNumber,
                timestamp: r.timestamp,
                gasUsed: typeof r.gasUsed === 'string' ? r.gasUsed : '0x0',
                gasLimit: typeof r.gasLimit === 'string' ? r.gasLimit : '0x0',
                baseFeePerGas: typeof r.baseFeePerGas === 'string' ? r.baseFeePerGas : '0x0',
                baseFeeBurnedWei:
                  typeof r.baseFeeBurnedWei === 'string' ? r.baseFeeBurnedWei : undefined,
                priorityTipsWei:
                  typeof r.priorityTipsWei === 'string' ? r.priorityTipsWei : undefined,
                txCount: typeof r.txCount === 'number' ? r.txCount : 0,
              },
            ]
          : []
      )
    : [];
  return {
    range: isOneOf(raw.range, GAS_RANGES) ? raw.range : fallbackRange,
    data: rows,
  };
}

// Cost of a `gas` units transaction at `gasPriceHex` (Planck) in USD,
// given the current QRL/USD spot price. Returns null if any input is
// missing/zero.
function gasCostUsd(gasPriceHex: string | undefined, gasUnits: number, qrlUsd: number | undefined): number | null {
  if (!gasPriceHex || !qrlUsd || qrlUsd <= 0) return null;
  const planck = hexToBigInt(gasPriceHex);
  if (planck === BigInt(0)) return null;
  // total Planck = gasPrice (Planck) × gasUnits.  USD = Planck × 10^-18 × QRL/USD.
  const totalPlanck = planck * BigInt(gasUnits);
  const qrl = Number(totalPlanck) / 1e18;
  return qrl * qrlUsd;
}

function StatCard({
  label,
  value,
  sub,
  tone = 'default',
  meterPct,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'accent' | 'quantum';
  meterPct?: number | null;
}): JSX.Element {
  const valueToneClass =
    tone === 'accent'
      ? 'text-accent'
      : tone === 'quantum'
        ? 'text-quantum'
        : 'text-text-primary';
  return (
    <div className="kpi-tile">
      <p className="kpi-label mb-1.5">{label}</p>
      <p className={`font-display text-xl font-semibold tabular-nums truncate ${valueToneClass}`}>
        {value}
      </p>
      {typeof meterPct === 'number' && (
        <div className="meter-track mt-2">
          <div
            className="h-full rounded-full bg-gradient-to-r from-accent to-quantum transition-all duration-500"
            style={{ width: `${meterPct > 0 ? Math.max(2, Math.min(100, meterPct)) : 0}%` }}
          />
        </div>
      )}
      {sub && <p className="text-xs font-mono text-text-muted mt-1.5 truncate">{sub}</p>}
    </div>
  );
}

function formatAxisTick(unixSec: number, range: '24h' | '7d', timeZone: TimeZonePreference): string {
  const d = new Date(unixSec * 1000);
  if (range === '7d') {
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: timeZone === 'utc' ? 'UTC' : undefined });
  }
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: timeZone === 'utc' ? 'UTC' : undefined, hour12: false });
}

function GasUsedChart({ rows, range }: { rows: GasHistoryRow[]; range: '24h' | '7d' }): JSX.Element {
  const { preferences } = usePreferences();
  // Inline SVG line+area chart. Self-contained so we don't fight with
  // AreaChart's block-shape coupling.
  const points = useMemo(() => {
    return rows
      .map((r) => ({ x: r.timestamp, y: hexToNumber(r.gasUsed) }))
      .filter((p) => p.x > 0);
  }, [rows]);

  if (points.length < 2) {
    return (
      <div className="text-center text-text-muted text-sm py-12">
        Not enough gas history yet, check back after the syncer has run its periodic task.
      </div>
    );
  }

  const w = 800;
  const h = 240;
  const pad = { l: 56, r: 16, t: 12, b: 28 };
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = 0;
  const yMax = Math.max(...ys) * 1.05 || 1;
  const sx = (x: number) => pad.l + ((x - xMin) / (xMax - xMin || 1)) * innerW;
  const sy = (y: number) => pad.t + innerH - ((y - yMin) / (yMax - yMin || 1)) * innerH;

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${sx(points[points.length - 1].x).toFixed(1)},${sy(0).toFixed(1)} L${sx(points[0].x).toFixed(1)},${sy(0).toFixed(1)} Z`;

  // Y-axis tick labels (4 ticks)
  const yTicks = [0.25, 0.5, 0.75, 1].map((f) => yMax * f);
  // X-axis tick labels (5 ticks)
  const xTicks = Array.from({ length: 5 }, (_, i) => xMin + ((xMax - xMin) * i) / 4);

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="gasGradient" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={palette.accent} stopOpacity="0.55" />
            <stop offset="100%" stopColor={palette.accent} stopOpacity="0.03" />
          </linearGradient>
        </defs>
        {/* Grid */}
        {yTicks.map((t, i) => (
          <line key={i} x1={pad.l} x2={w - pad.r} y1={sy(t)} y2={sy(t)} stroke={chartTheme.grid} strokeWidth="1" />
        ))}
        <path d={areaPath} fill="url(#gasGradient)" />
        <path d={linePath} fill="none" stroke={palette.accent} strokeWidth="1.5" />
        {/* Y labels */}
        {yTicks.map((t, i) => (
          <text key={i} x={pad.l - 6} y={sy(t)} dy="0.32em" textAnchor="end" fontSize="10" fill={chartTheme.tickLabel} fontFamily={chartTheme.fontFamily}>
            {Math.round(t).toLocaleString()}
          </text>
        ))}
        {/* X labels */}
        {xTicks.map((t, i) => (
          <text key={i} x={sx(t)} y={h - 8} textAnchor="middle" fontSize="10" fill={chartTheme.tickLabel} fontFamily={chartTheme.fontFamily}>
            {formatAxisTick(t, range, preferences.timeZone)}
          </text>
        ))}
      </svg>
    </div>
  );
}

function FeeBurnChart({ rows, range }: { rows: GasHistoryRow[]; range: '24h' | '7d' }): JSX.Element {
  const { preferences } = usePreferences();

  const series = useMemo(() => {
    const raw = rows
      .filter((r) => r.timestamp > 0)
      .map((r) => ({
        x: r.timestamp,
        burned: Number(parseBigIntQuantity(r.baseFeeBurnedWei) ?? BigInt(0)),
        tips: Number(parseBigIntQuantity(r.priorityTipsWei) ?? BigInt(0)),
      }));
    const peak = raw.reduce((acc, p) => Math.max(acc, p.burned, p.tips), 0);
    // Choose a single scale across the chart so Y ticks stay compact.
    let divisor = 1;
    let unit = 'Planck';
    if (peak >= 1e15) {
      divisor = 1e18;
      unit = 'Quanta';
    } else if (peak >= 1e9) {
      divisor = 1e9;
      unit = 'Shor';
    }
    return {
      points: raw.map((p) => ({
        x: p.x,
        burned: p.burned / divisor,
        tips: p.tips / divisor,
      })),
      unit,
      hasData: peak > 0,
    };
  }, [rows]);

  if (series.points.length < 2) {
    return (
      <div className="text-center text-text-muted text-sm py-12">
        Not enough fee history yet, check back after more blocks are indexed.
      </div>
    );
  }

  if (!series.hasData) {
    return (
      <div className="text-center text-text-muted text-sm py-12">
        No EIP-1559 base fee burns or priority tips recorded in this {range} window yet.
      </div>
    );
  }

  const w = 800;
  const h = 248;
  const pad = { l: 70, r: 16, t: 26, b: 28 };
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const xs = series.points.map((p) => p.x);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMax =
    Math.max(...series.points.map((p) => Math.max(p.burned, p.tips))) * 1.1 || 1;
  const sx = (x: number) => pad.l + ((x - xMin) / (xMax - xMin || 1)) * innerW;
  const sy = (y: number) => pad.t + innerH - (y / yMax) * innerH;

  const burnedLine = series.points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)},${sy(p.burned).toFixed(1)}`)
    .join(' ');
  const burnedArea = `${burnedLine} L${sx(series.points[series.points.length - 1].x).toFixed(1)},${sy(0).toFixed(1)} L${sx(series.points[0].x).toFixed(1)},${sy(0).toFixed(1)} Z`;
  const tipsLine = series.points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)},${sy(p.tips).toFixed(1)}`)
    .join(' ');

  const yTicks = [0.25, 0.5, 0.75, 1].map((f) => yMax * f);
  const xTicks = Array.from({ length: 5 }, (_, i) => xMin + ((xMax - xMin) * i) / 4);

  const fmtTick = (val: number) => {
    if (series.unit === 'Planck' || val >= 100) {
      return Math.round(val).toLocaleString('en-US');
    }
    if (val >= 1) return val.toFixed(2);
    return val.toFixed(4);
  };

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="burnGradient" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={palette.accent} stopOpacity="0.45" />
            <stop offset="100%" stopColor={palette.accent} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {yTicks.map((t, i) => (
          <line
            key={i}
            x1={pad.l}
            x2={w - pad.r}
            y1={sy(t)}
            y2={sy(t)}
            stroke={chartTheme.grid}
            strokeWidth="1"
          />
        ))}
        <path d={burnedArea} fill="url(#burnGradient)" />
        <path d={burnedLine} fill="none" stroke={palette.accent} strokeWidth="1.6" />
        <path d={tipsLine} fill="none" stroke={palette.quantum} strokeWidth="1.6" />
        {yTicks.map((t, i) => (
          <text
            key={i}
            x={pad.l - 6}
            y={sy(t)}
            dy="0.32em"
            textAnchor="end"
            fontSize="10"
            fill={chartTheme.tickLabel}
            fontFamily={chartTheme.fontFamily}
          >
            {fmtTick(t)}
          </text>
        ))}
        {xTicks.map((t, i) => (
          <text
            key={i}
            x={sx(t)}
            y={h - 8}
            textAnchor="middle"
            fontSize="10"
            fill={chartTheme.tickLabel}
            fontFamily={chartTheme.fontFamily}
          >
            {formatAxisTick(t, range, preferences.timeZone)}
          </text>
        ))}
        <text
          x={pad.l}
          y={13}
          textAnchor="start"
          fontSize="9"
          fill={chartTheme.axis}
          fontFamily={chartTheme.fontFamily}
        >
          Unit: {series.unit}
        </text>
      </svg>
    </div>
  );
}

function HistogramChart({ buckets }: { buckets: GasSummary['gasPriceHistogram'] }): JSX.Element {
  if (buckets.length === 0) {
    return <div className="text-center text-text-muted text-sm py-12">Mempool is empty.</div>;
  }
  const w = 800;
  const h = 220;
  const pad = { l: 40, r: 16, t: 12, b: 36 };
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const maxCount = Math.max(...buckets.map((b) => b.count), 1);
  const barW = innerW / buckets.length;
  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto" preserveAspectRatio="xMidYMid meet">
        {buckets.map((b, i) => {
          const barH = (b.count / maxCount) * innerH;
          const x = pad.l + i * barW + 2;
          const y = pad.t + innerH - barH;
          return (
            <g key={i}>
              <rect x={x} y={y} width={barW - 4} height={barH} rx={2} fill={palette.accent} opacity="0.8" />
              <text
                x={x + (barW - 4) / 2}
                y={h - 18}
                fontSize="9"
                fill={chartTheme.tickLabel}
                fontFamily={chartTheme.fontFamily}
                textAnchor="middle"
              >
                {b.shorLow === b.shorHigh ? b.shorLow.toFixed(0) : `${b.shorLow.toFixed(0)}-${b.shorHigh.toFixed(0)}`}
              </text>
              {b.count > 0 && (
                <text x={x + (barW - 4) / 2} y={y - 3} fontSize="9" fill={palette.textPrimary} fontFamily={chartTheme.fontFamily} textAnchor="middle">
                  {b.count}
                </text>
              )}
            </g>
          );
        })}
        <text x={w / 2} y={h - 4} fontSize="10" fill={chartTheme.axis} fontFamily={chartTheme.fontFamily} textAnchor="middle">
          gas price (Shor)
        </text>
      </svg>
    </div>
  );
}

export default function GasClient(): JSX.Element {
  const fiat = useDisplayCurrency();
  const [range, setRange] = useState<'24h' | '7d'>('24h');

  // Polling via TanStack Query so backgrounded tabs go quiet (the previous
  // raw setInterval polled regardless of visibility); same pattern as
  // /tx + /block detail's iter 26/28 confirmation polls. Summary at
  // ~block time, history range-keyed and refetched only on range change.
  const summaryQuery = useQuery<GasSummary>({
    queryKey: ['gas-summary'],
    queryFn: async () => {
      const r = await axios.get<unknown>(`${config.handlerUrl}/gas/summary`);
      return parseGasSummary(r.data);
    },
    refetchInterval: 10000,
    refetchIntervalInBackground: false,
    retry: 2,
  });
  const summary = summaryQuery.data ?? null;
  const err = summaryQuery.isError ? 'Failed to load gas summary' : null;

  const historyQuery = useQuery<GasHistoryResp>({
    queryKey: ['gas-history', range],
    queryFn: async () => {
      const r = await axios.get<unknown>(`${config.handlerUrl}/gas/history?range=${range}`);
      return parseGasHistoryResp(r.data, range);
    },
    retry: 2,
  });
  const history = useMemo(() => historyQuery.data?.data ?? [], [historyQuery.data]);

  const utilization = useMemo(() => {
    if (!summary) return null;
    const used = hexToBigInt(summary.lastGasUsedHex);
    const limit = hexToBigInt(summary.lastGasLimitHex);
    if (limit === BigInt(0)) return null;
    // percentage with 1 decimal
    const pct = Number((used * BigInt(1000)) / limit) / 10;
    return pct;
  }, [summary]);

  const feeTotals = useMemo(() => {
    const burnedWei = sumBigIntStrings(history.map((r) => r.baseFeeBurnedWei));
    const tipsWei = sumBigIntStrings(history.map((r) => r.priorityTipsWei));
    const totalTxs = history.reduce((sum, r) => sum + (r.txCount || 0), 0);
    return {
      burned: formatWeiCompact(burnedWei),
      tips: formatWeiCompact(tipsWei),
      totalTxs,
      blockCount: history.length,
    };
  }, [history]);

  return (
    <div className="page-content py-4 sm:py-6 lg:py-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <p className="eyebrow mb-1.5">Execution Telemetry</p>
          <h2 className="section-title">Network Gas &amp; Fee Burn</h2>
          <p className="text-sm text-text-secondary mt-1">
            Live mempool pricing, block utilization, EIP-1559 base fee burns, and priority tips. Updated every 10s.
          </p>
        </div>
        <div className="inline-flex items-center gap-1 rounded-xl bg-surface-2 p-1 border border-border self-start sm:self-auto">
          {(['24h', '7d'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => { setRange(r); }}
              className={`text-xs px-3.5 py-1.5 rounded-lg font-medium transition-colors ${
                range === r
                  ? 'bg-accent text-background font-semibold'
                  : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      {err && (
        <div className="callout-error mb-4 text-sm text-error">{err}</div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        <StatCard
          label="Avg Gas Price"
          value={summary ? `${formatGasPrice(summary.avgGasPriceHex)} Shor` : '...'}
          sub={summary ? `~ ${fiat.format(gasCostUsd(summary.avgGasPriceHex, 21000, summary.qrlUsdPrice), { maximumFractionDigits: 8 })} per transfer` : 'median of last 20 transactions'}
          tone="accent"
        />
        <StatCard
          label="Avg Block Time"
          value={summary ? (summary.avgBlockTimeSec == null ? '-' : `${summary.avgBlockTimeSec.toFixed(1)}s`) : '...'}
          sub="last 30 blocks"
        />
        <StatCard
          label="Mempool Size"
          value={summary ? summary.pendingCount.toString() : '...'}
          sub="pending transactions"
        />
        <StatCard
          label="Gas Limit Utilization"
          value={utilization !== null ? `${utilization.toFixed(1)}%` : '...'}
          sub="last block"
          tone="quantum"
          meterPct={utilization}
        />
        <StatCard
          label={`Base Fee Burned (${range})`}
          value={`${feeTotals.burned[0]} ${feeTotals.burned[1]}`}
          sub={`${feeTotals.totalTxs.toLocaleString('en-US')} txns across ${feeTotals.blockCount.toLocaleString('en-US')} blocks`}
          tone="accent"
        />
        <StatCard
          label={`Priority Tips (${range})`}
          value={`${feeTotals.tips[0]} ${feeTotals.tips[1]}`}
          sub="validator execution tips"
          tone="quantum"
        />
        <StatCard
          label="Avg Gas Used"
          value={summary ? formatBigGas(summary.avgGasUsedHex) : '...'}
          sub="per block, last 30"
        />
        <StatCard
          label="Last Block"
          value={summary ? hexToNumber(summary.lastBlockNumberHex).toLocaleString() : '...'}
          sub={summary ? `${formatBigGas(summary.lastGasUsedHex)} / ${formatBigGas(summary.lastGasLimitHex)} gas` : ''}
        />
      </div>

      {/* EIP-1559 Base Fee Burn vs Priority Tips */}
      <div className="card p-4 sm:p-6 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm sm:text-base font-display font-semibold text-text-primary">
              Base Fee Burn vs Priority Tips per Block
            </h3>
            <p className="text-xs text-text-muted mt-0.5">
              EIP-1559 burned fees compared with priority tips paid to block proposers
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono">
            <span className="inline-flex items-center gap-1.5 text-text-secondary">
              <span className="w-2.5 h-2.5 rounded-full bg-accent" aria-hidden="true" />
              Burned
            </span>
            <span className="inline-flex items-center gap-1.5 text-text-secondary">
              <span className="w-2.5 h-2.5 rounded-full bg-quantum" aria-hidden="true" />
              Priority Tips
            </span>
            <Badge variant="neutral">{range}</Badge>
          </div>
        </div>
        <FeeBurnChart rows={history} range={range} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="card p-4 sm:p-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm sm:text-base font-display font-semibold text-text-primary">Gas Used per Block</h3>
            <Badge variant="neutral">{range}</Badge>
          </div>
          <GasUsedChart rows={history} range={range} />
        </div>

        <div className="card p-4 sm:p-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm sm:text-base font-display font-semibold text-text-primary">Mempool Gas Price Distribution</h3>
            {summary && <Badge variant="neutral">{summary.pendingCount} tx</Badge>}
          </div>
          {summary && <HistogramChart buckets={summary.gasPriceHistogram} />}
        </div>
      </div>
    </div>
  );
}
