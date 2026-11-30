'use client';

import { useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { useQuery } from '@tanstack/react-query';
import config from '../../../../config';
import Badge from '../../../components/Badge';
import CopyButton from '../../../components/CopyButton';
import AddressFingerprint from '../../../components/AddressFingerprint';
import EmptyState from '../../../components/EmptyState';
import TimeDisplay from '../../../components/TimeDisplay';
import { decodeEventLog } from '../../../lib/helpers';
import {
  parseEventLogsResponse,
  type EventLogsResponse,
} from '../../../lib/explorerTelemetry';
import { Paginator, truncateMiddle } from './_table-utils';

const LOGS_PAGE_SIZE = 20;

interface ContractLogsPanelProps {
  address: string;
  abi?: string;
  onLoaded?: (total: number) => void;
}

export default function ContractLogsPanel({
  address,
  abi,
  onLoaded,
}: ContractLogsPanelProps): JSX.Element {
  const [page, setPage] = useState(1);
  const [topic0Input, setTopic0Input] = useState('');
  const [fromBlockInput, setFromBlockInput] = useState('');
  const [toBlockInput, setToBlockInput] = useState('');
  const [applied, setApplied] = useState({ topic0: '', fromBlock: '', toBlock: '' });

  const { data, isLoading, isError, refetch } = useQuery<EventLogsResponse>({
    queryKey: [
      'contract-logs',
      address,
      applied.topic0,
      applied.fromBlock,
      applied.toBlock,
      page,
    ],
    queryFn: async () => {
      const params: Record<string, string | number> = {
        page,
        limit: LOGS_PAGE_SIZE,
      };
      if (applied.topic0) params.topic0 = applied.topic0;
      if (applied.fromBlock) params.fromBlock = applied.fromBlock;
      if (applied.toBlock) params.toBlock = applied.toBlock;
      const res = await axios.get<unknown>(`${config.handlerUrl}/contract/${address}/logs`, {
        params,
      });
      const parsed = parseEventLogsResponse(res.data);
      if (!applied.topic0 && !applied.fromBlock && !applied.toBlock) {
        onLoaded?.(parsed.total);
      }
      return parsed;
    },
    retry: 1,
  });

  const logs = data?.logs ?? [];
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / LOGS_PAGE_SIZE));
  const hasFilter = Boolean(applied.topic0 || applied.fromBlock || applied.toBlock);

  const applyFilters = () => {
    setPage(1);
    setApplied({
      topic0: topic0Input.trim(),
      fromBlock: fromBlockInput.replace(/[^0-9]/g, '').trim(),
      toBlock: toBlockInput.replace(/[^0-9]/g, '').trim(),
    });
  };

  const clearFilters = () => {
    setPage(1);
    setTopic0Input('');
    setFromBlockInput('');
    setToBlockInput('');
    setApplied({ topic0: '', fromBlock: '', toBlock: '' });
  };

  return (
    <div className="bg-background-secondary/40">
      {/* Filter bar */}
      <div className="p-4 border-b border-border bg-surface space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center gap-2">
          <input
            type="text"
            aria-label="Filter by topic0 signature hash"
            placeholder="Filter by topic0 (0x...)"
            value={topic0Input}
            onChange={(e) => {
              setTopic0Input(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyFilters();
            }}
            className="input text-xs py-1.5 px-3 flex-1 font-mono"
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              inputMode="numeric"
              aria-label="From block number"
              placeholder="From block"
              value={fromBlockInput}
              onChange={(e) => {
                setFromBlockInput(e.target.value.replace(/[^0-9]/g, ''));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyFilters();
              }}
              className="input text-xs py-1.5 px-3 w-32 font-mono"
            />
            <input
              type="text"
              inputMode="numeric"
              aria-label="To block number"
              placeholder="To block"
              value={toBlockInput}
              onChange={(e) => {
                setToBlockInput(e.target.value.replace(/[^0-9]/g, ''));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyFilters();
              }}
              className="input text-xs py-1.5 px-3 w-32 font-mono"
            />
            <button type="button" onClick={applyFilters} className="btn-primary text-xs px-3 py-1.5">
              Apply
            </button>
            {hasFilter && (
              <button
                type="button"
                onClick={clearFilters}
                className="text-xs text-text-muted hover:text-accent px-2 py-1.5 transition-colors"
              >
                Clear
              </button>
            )}
          </div>
        </div>
        <div className="flex items-center justify-between text-xs text-text-muted">
          <span className="tabular-nums">
            {total.toLocaleString('en-US')} indexed event log{total === 1 ? '' : 's'}
          </span>
          {hasFilter && <span>Filtered view active</span>}
        </div>
      </div>

      {isLoading ? (
        <div className="p-4 space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 skeleton" />
          ))}
        </div>
      ) : isError ? (
        <div className="p-6 text-center">
          <p className="text-sm text-error mb-3">Failed to load contract event logs.</p>
          <button
            type="button"
            onClick={() => {
              void refetch();
            }}
            className="btn-secondary text-xs"
          >
            Retry
          </button>
        </div>
      ) : logs.length === 0 ? (
        <div className="p-6">
          <EmptyState
            title="No event logs found"
            description={
              hasFilter
                ? 'No contract events matched your topic0 or block range filters.'
                : 'This contract has not emitted any indexed event logs yet.'
            }
          />
        </div>
      ) : (
        <>
          <div className="p-4 space-y-3">
            {logs.map((row) => {
              const decoded = decodeEventLog(row.topics, row.data, abi);
              return (
                <div
                  key={row.id || `${row.txHash}-${row.logIndexInt}`}
                  className="well p-3.5 sm:p-4 space-y-2.5"
                >
                  {/* Top metadata strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="neutral">Log #{row.logIndexInt}</Badge>
                      {decoded ? (
                        <Badge
                          variant={
                            decoded.standard === 'ERC-721' || decoded.standard === 'ERC-1155'
                              ? 'warning'
                              : decoded.standard
                                ? 'brand'
                                : 'info'
                          }
                        >
                          {decoded.name}
                        </Badge>
                      ) : (
                        <Badge variant="neutral">Raw Event</Badge>
                      )}
                      <Link
                        href={`/block/${row.blockNumberInt}`}
                        className="chip hover:border-accent/50 hover:text-accent font-mono text-xs transition-colors"
                      >
                        Block #{row.blockNumberInt.toLocaleString('en-US')}
                      </Link>
                      <Link
                        href={`/tx/${row.txHash}`}
                        className="text-accent hover:text-accent-hover hover:underline font-mono text-xs"
                        title={row.txHash}
                      >
                        {truncateMiddle(row.txHash, 10, 6)}
                      </Link>
                    </div>
                    {row.blockTimestamp > 0 && (
                      <span className="text-xs text-text-muted">
                        <TimeDisplay timestamp={row.blockTimestamp} relative />
                      </span>
                    )}
                  </div>

                  {/* Decoded event args */}
                  {decoded && (
                    <div className="rounded-lg bg-surface border border-border/70 p-3 space-y-1.5">
                      <p className="text-[11px] font-mono text-text-muted break-all">
                        {decoded.signature}
                      </p>
                      <div className="space-y-1">
                        {decoded.args.map((arg) => (
                          <div
                            key={arg.label}
                            className="text-xs flex flex-wrap items-start gap-2"
                          >
                            <span className="text-text-secondary font-mono min-w-[84px]">
                              {arg.label}:
                            </span>
                            {arg.type === 'address' && arg.value ? (
                              <Link
                                href={`/address/${arg.value}`}
                                className="text-text-primary hover:text-accent font-mono break-all"
                              >
                                <AddressFingerprint address={arg.value} />
                              </Link>
                            ) : arg.type === 'bool' ? (
                              <Badge variant={arg.value === 'true' ? 'success' : 'error'}>
                                {arg.value}
                              </Badge>
                            ) : arg.type === 'uint256' ? (
                              <span className="text-text-primary font-mono break-all">
                                {(() => {
                                  try {
                                    return BigInt(arg.value || '0').toLocaleString('en-US');
                                  } catch {
                                    return arg.value || '';
                                  }
                                })()}
                              </span>
                            ) : (
                              <span className="text-text-primary font-mono break-all">
                                {arg.value}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Topics & data */}
                  <div className="space-y-1.5 text-xs">
                    {row.topics.length > 0 && (
                      <div className="space-y-1">
                        {row.topics.map((topic, ti) => (
                          <div
                            key={ti}
                            className="flex items-start gap-2 font-mono text-[11px] text-text-secondary"
                          >
                            <span className="px-1.5 py-0.5 rounded bg-surface-2 text-text-muted shrink-0">
                              [{ti}]
                            </span>
                            <span className="break-all flex-1">{topic}</span>
                            {ti === 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTopic0Input(topic);
                                  setPage(1);
                                  setApplied((prev) => ({ ...prev, topic0: topic }));
                                }}
                                className="text-[11px] text-accent hover:underline shrink-0"
                                title="Filter by this topic0"
                              >
                                Filter
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {row.data && row.data !== '0x' && (
                      <div className="flex items-start justify-between gap-2 pt-1 border-t border-border/60">
                        <div className="font-mono text-[11px] text-text-muted break-all">
                          <span className="text-text-secondary mr-1.5">data:</span>
                          {row.data}
                        </div>
                        <CopyButton value={row.data} label="Copy log data" size="sm" />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {pageCount > 1 && (
            <Paginator
              pageIndex={page - 1}
              pageCount={pageCount}
              canPrev={page > 1}
              canNext={page < pageCount}
              goFirst={() => {
                setPage(1);
              }}
              goPrev={() => {
                setPage((p) => Math.max(1, p - 1));
              }}
              goNext={() => {
                setPage((p) => Math.min(pageCount, p + 1));
              }}
              goLast={() => {
                setPage(pageCount);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
