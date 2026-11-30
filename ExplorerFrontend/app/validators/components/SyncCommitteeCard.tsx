'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { useQuery } from '@tanstack/react-query';
import config from '../../../config';
import Badge from '../../components/Badge';
import {
  parseSyncCommitteesResponse,
  type SyncCommitteesResponse,
} from '../../lib/explorerTelemetry';

const COLLAPSED_PILL_LIMIT = 32;

export default function SyncCommitteeCard(): JSX.Element | null {
  const [periodView, setPeriodView] = useState<'current' | 'next'>('current');
  const [expanded, setExpanded] = useState(false);

  const { data, isLoading } = useQuery<SyncCommitteesResponse | null>({
    queryKey: ['beacon-sync-committee'],
    queryFn: async () => {
      const res = await axios.get<unknown>(`${config.handlerUrl}/beacon/sync-committee`, {
        timeout: 10000,
      });
      return parseSyncCommitteesResponse(res.data);
    },
    refetchInterval: 60000,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  const activeRecord = useMemo(() => {
    if (!data) return null;
    if (periodView === 'next' && data.next) return data.next;
    return data.current ?? data.next;
  }, [data, periodView]);

  const seatSummary = useMemo((): { entries: Array<{ id: string; seats: number }>; totalSeats: number } => {
    if (!activeRecord) return { entries: [], totalSeats: 0 };
    const counts = new Map<string, number>();
    for (const val of activeRecord.validators) {
      counts.set(val, (counts.get(val) ?? 0) + 1);
    }
    const entries = Array.from(counts.entries())
      .map(([id, seats]) => ({ id, seats }))
      .sort((a, b) => Number(a.id) - Number(b.id));
    return { entries, totalSeats: activeRecord.validators.length };
  }, [activeRecord]);

  if (isLoading) {
    return (
      <div className="card p-4 sm:p-5 mb-6">
        <div className="skeleton h-5 w-44 mb-3" />
        <div className="skeleton h-16 w-full" />
      </div>
    );
  }

  if (!data || !activeRecord) return null;

  const participationPct = Math.max(0, Math.min(100, data.recentParticipationPct));
  const visibleEntries = expanded
    ? seatSummary.entries
    : seatSummary.entries.slice(0, COLLAPSED_PILL_LIMIT);

  return (
    <section aria-labelledby="sync-committee-heading" className="card overflow-hidden mb-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-border">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2
            id="sync-committee-heading"
            className="font-display text-base sm:text-lg font-semibold text-text-primary"
          >
            Sync Committee
          </h2>
          <Badge variant="quantum" dot>
            Period #{activeRecord.period.toLocaleString('en-US')}
          </Badge>
          <span className="text-xs font-mono text-text-muted">
            Epochs {activeRecord.startEpoch.toLocaleString('en-US')} -{' '}
            {activeRecord.endEpoch.toLocaleString('en-US')}
          </span>
        </div>

        {data.current && data.next && (
          <div className="inline-flex items-center gap-1 rounded-lg bg-surface-2 p-1 border border-border self-start sm:self-auto">
            {(['current', 'next'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setPeriodView(tab);
                  setExpanded(false);
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  periodView === tab
                    ? 'bg-accent text-background font-semibold'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {tab === 'current' ? 'Current Period' : 'Next Period'}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {/* Participation & Roster Metrics */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="well p-3.5 md:col-span-2">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="kpi-label">Recent Sync Participation</span>
              <span className="text-xs font-mono text-text-muted">
                {data.recentParticipationSample > 0
                  ? `Last ${data.recentParticipationSample} slots`
                  : 'Awaiting telemetry'}
              </span>
            </div>
            <div className="flex items-baseline gap-2 mb-2">
              <span className="font-display text-2xl font-semibold text-quantum tabular-nums">
                {participationPct.toFixed(1)}%
              </span>
              <span className="text-xs text-text-muted">light-client signature quorum</span>
            </div>
            <div className="meter-track">
              <div
                className="h-full rounded-full bg-gradient-to-r from-accent to-quantum transition-all duration-500"
                style={{ width: `${participationPct}%` }}
              />
            </div>
          </div>

          <div className="well p-3.5 flex flex-col justify-between">
            <span className="kpi-label">Committee Roster</span>
            <div className="mt-1">
              <div className="font-display text-2xl font-semibold text-text-primary tabular-nums">
                {seatSummary.totalSeats}{' '}
                <span className="text-xs font-sans font-normal text-text-muted">seats</span>
              </div>
              <p className="text-xs font-mono text-text-muted mt-0.5">
                {seatSummary.entries.length} unique validator
                {seatSummary.entries.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>
        </div>

        {/* Clickable Validator Index Roster */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="kpi-label">Assigned Validators</span>
            {seatSummary.entries.length > COLLAPSED_PILL_LIMIT && (
              <button
                type="button"
                onClick={() => {
                  setExpanded((prev) => !prev);
                }}
                className="text-xs text-accent hover:text-accent-hover hover:underline"
              >
                {expanded
                  ? 'Show fewer'
                  : `Show all ${seatSummary.entries.length} validators`}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {visibleEntries.map(({ id, seats }) => (
              <Link
                key={id}
                href={`/validators/${id}`}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-surface-2 border border-border hover:border-quantum/50 hover:text-quantum font-mono text-xs text-text-secondary transition-colors"
                title={
                  seats > 1
                    ? `Validator #${id} holds ${seats} seats in this sync committee`
                    : `View Validator #${id}`
                }
              >
                <span>#{id}</span>
                {seats > 1 && (
                  <span className="text-[10px] text-quantum/90">x{seats}</span>
                )}
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
