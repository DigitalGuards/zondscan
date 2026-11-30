'use client';

import { useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { useQuery } from '@tanstack/react-query';
import config from '../../../../config';
import Badge from '../../../components/Badge';
import EmptyState from '../../../components/EmptyState';
import TimeDisplay from '../../../components/TimeDisplay';
import { NATIVE_UNIT } from '../../../lib/helpers';
import {
  formatShorToQuanta,
  parseWithdrawalsResponse,
  type WithdrawalsResponse,
} from '../../../lib/explorerTelemetry';
import { Paginator } from './_table-utils';

const WITHDRAWALS_PAGE_SIZE = 20;

interface WithdrawalsPanelProps {
  address: string;
  onLoaded?: (total: number) => void;
}

export default function WithdrawalsPanel({ address, onLoaded }: WithdrawalsPanelProps): JSX.Element {
  const [page, setPage] = useState(1);

  const { data, isLoading, isError, refetch } = useQuery<WithdrawalsResponse>({
    queryKey: ['address-withdrawals', address, page],
    queryFn: async () => {
      const res = await axios.get<unknown>(`${config.handlerUrl}/address/${address}/withdrawals`, {
        params: { page, limit: WITHDRAWALS_PAGE_SIZE },
      });
      const parsed = parseWithdrawalsResponse(res.data);
      onLoaded?.(parsed.total);
      return parsed;
    },
    retry: 1,
  });

  const rows = data?.withdrawals ?? [];
  const total = data?.total ?? 0;
  const totalShor = data?.totalShor ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / WITHDRAWALS_PAGE_SIZE));

  return (
    <div className="bg-background-secondary/40">
      {/* Summary banner */}
      {!isLoading && !isError && total > 0 && (
        <div className="p-4 border-b border-border bg-surface">
          <div className="callout-quantum flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Badge variant="quantum" dot>Beacon Payouts</Badge>
              <span className="text-xs sm:text-sm text-text-secondary">
                {total.toLocaleString('en-US')} automatic consensus withdrawal{total === 1 ? '' : 's'}
              </span>
            </div>
            <div className="font-mono text-sm font-semibold text-quantum tabular-nums">
              {formatShorToQuanta(totalShor)} {NATIVE_UNIT}
            </div>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="p-4 space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-12 skeleton" />
          ))}
        </div>
      ) : isError ? (
        <div className="p-6 text-center">
          <p className="text-sm text-error mb-3">Failed to load beacon withdrawals.</p>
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
      ) : rows.length === 0 ? (
        <div className="p-6">
          <EmptyState
            title="No beacon withdrawals"
            description="No consensus-layer validator withdrawals have been swept to this address yet."
          />
        </div>
      ) : (
        <>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="table-header">Index</th>
                  <th scope="col" className="table-header">Validator</th>
                  <th scope="col" className="table-header">Block</th>
                  <th scope="col" className="table-header">Age</th>
                  <th scope="col" className="table-header text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.withdrawalIndex} className="table-row">
                    <td className="px-4 py-3 font-mono text-xs text-text-secondary tabular-nums">
                      #{row.withdrawalIndex.toLocaleString('en-US')}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/validators/${row.validatorIndex}`}
                        className="chip hover:border-accent/50 hover:text-accent font-mono text-xs transition-colors"
                      >
                        Validator #{row.validatorIndex}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/block/${row.blockNumberInt}`}
                        className="text-accent hover:text-accent-hover hover:underline font-mono text-xs tabular-nums"
                      >
                        #{row.blockNumberInt.toLocaleString('en-US')}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-xs text-text-secondary whitespace-nowrap">
                      <TimeDisplay timestamp={row.blockTimestamp} relative />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="font-mono text-sm font-medium text-text-primary tabular-nums">
                        {formatShorToQuanta(row.amountShor)}{' '}
                        <span className="text-text-muted text-xs">{NATIVE_UNIT}</span>
                      </div>
                      <div className="font-mono text-[11px] text-text-muted tabular-nums">
                        {row.amountShor.toLocaleString('en-US')} Shor
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-border">
            {rows.map((row) => (
              <div key={row.withdrawalIndex} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Link
                    href={`/validators/${row.validatorIndex}`}
                    className="chip font-mono text-xs text-accent"
                  >
                    Validator #{row.validatorIndex}
                  </Link>
                  <span className="font-mono text-sm font-semibold text-text-primary tabular-nums">
                    {formatShorToQuanta(row.amountShor)} {NATIVE_UNIT}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-text-muted">
                  <span className="font-mono">Index #{row.withdrawalIndex.toLocaleString('en-US')}</span>
                  <div className="flex items-center gap-2">
                    <Link href={`/block/${row.blockNumberInt}`} className="text-accent font-mono">
                      Block #{row.blockNumberInt.toLocaleString('en-US')}
                    </Link>
                    <span>
                      <TimeDisplay timestamp={row.blockTimestamp} relative />
                    </span>
                  </div>
                </div>
              </div>
            ))}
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
