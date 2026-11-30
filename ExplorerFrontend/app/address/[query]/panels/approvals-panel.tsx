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
import {
  formatApprovalKind,
  isUnlimitedApproval,
  parseTokenApprovalsResponse,
  type TokenApprovalRecord,
  type TokenApprovalsResponse,
} from '../../../lib/explorerTelemetry';
import { Paginator, truncateMiddle } from './_table-utils';

const APPROVALS_PAGE_SIZE = 20;

interface ApprovalsPanelProps {
  address: string;
  onLoaded?: (total: number) => void;
}

function formatAllowanceCell(row: TokenApprovalRecord): JSX.Element {
  if (row.approvalKind === 'operator') {
    return (
      <span className="text-xs font-mono text-text-secondary">
        {row.approved ? 'All tokens' : 'Revoked operator'}
      </span>
    );
  }
  if (row.approvalKind === 'erc721') {
    return (
      <span className="text-xs font-mono text-text-primary">
        Token #{row.tokenId || '0'}
      </span>
    );
  }
  if (!row.amount || row.amount === '0') {
    return <span className="text-xs font-mono text-text-muted">0</span>;
  }
  if (isUnlimitedApproval(row.amount)) {
    return (
      <Badge variant="warning" dot>
        Unlimited
      </Badge>
    );
  }
  try {
    return (
      <span className="text-xs font-mono text-text-primary break-all" title={row.amount}>
        {BigInt(row.amount).toLocaleString('en-US')}
      </span>
    );
  } catch {
    return <span className="text-xs font-mono text-text-primary break-all">{row.amount}</span>;
  }
}

export default function ApprovalsPanel({ address, onLoaded }: ApprovalsPanelProps): JSX.Element {
  const [page, setPage] = useState(1);
  const [activeOnly, setActiveOnly] = useState(true);
  const [tokenFilterInput, setTokenFilterInput] = useState('');
  const [tokenFilter, setTokenFilter] = useState('');

  const { data, isLoading, isError, refetch } = useQuery<TokenApprovalsResponse>({
    queryKey: ['address-approvals', address, activeOnly, tokenFilter, page],
    queryFn: async () => {
      const params: Record<string, string | number | boolean> = {
        page,
        limit: APPROVALS_PAGE_SIZE,
        activeOnly,
      };
      if (tokenFilter) params.token = tokenFilter;
      const res = await axios.get<unknown>(`${config.handlerUrl}/address/${address}/approvals`, {
        params,
      });
      const parsed = parseTokenApprovalsResponse(res.data);
      if (activeOnly && !tokenFilter) {
        onLoaded?.(parsed.total);
      }
      return parsed;
    },
    retry: 1,
  });

  const rows = data?.approvals ?? [];
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / APPROVALS_PAGE_SIZE));

  const applyTokenFilter = () => {
    setPage(1);
    setTokenFilter(tokenFilterInput.trim());
  };

  const resetFilters = () => {
    setPage(1);
    setTokenFilterInput('');
    setTokenFilter('');
  };

  return (
    <div className="bg-background-secondary/40">
      {/* Controls bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 border-b border-border bg-surface">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setPage(1);
              setActiveOnly(true);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              activeOnly
                ? 'bg-accent text-background border-accent font-semibold'
                : 'bg-surface-2 text-text-secondary border-border hover:text-text-primary'
            }`}
          >
            Active only
          </button>
          <button
            type="button"
            onClick={() => {
              setPage(1);
              setActiveOnly(false);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              !activeOnly
                ? 'bg-accent text-background border-accent font-semibold'
                : 'bg-surface-2 text-text-secondary border-border hover:text-text-primary'
            }`}
          >
            All history
          </button>
          <span className="text-xs text-text-muted ml-1 tabular-nums">
            {total.toLocaleString('en-US')} record{total === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <input
            type="text"
            aria-label="Filter by token contract address"
            placeholder="Filter by token address (Q...)"
            value={tokenFilterInput}
            onChange={(e) => {
              setTokenFilterInput(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyTokenFilter();
            }}
            className="input text-xs py-1.5 px-3 flex-1 md:w-64 font-mono"
          />
          <button type="button" onClick={applyTokenFilter} className="btn-secondary text-xs px-3 py-1.5">
            Filter
          </button>
          {tokenFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs text-text-muted hover:text-accent px-2 py-1.5 transition-colors"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="p-4 space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-12 skeleton" />
          ))}
        </div>
      ) : isError ? (
        <div className="p-6 text-center">
          <p className="text-sm text-error mb-3">Failed to load token approvals.</p>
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
            title={activeOnly ? 'No active token approvals' : 'No token approvals found'}
            description={
              tokenFilter
                ? 'No approvals match this token contract filter.'
                : activeOnly
                  ? 'This address currently has no active QRC-20, QRC-721, or operator spend approvals.'
                  : 'No Approval or ApprovalForAll events have been indexed for this address.'
            }
          />
          {activeOnly && !tokenFilter && (
            <div className="flex justify-center pb-4">
              <button
                type="button"
                onClick={() => {
                  setPage(1);
                  setActiveOnly(false);
                }}
                className="text-xs text-accent hover:text-accent-hover hover:underline"
              >
                Show revoked approvals too
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="table-header">Token</th>
                  <th scope="col" className="table-header">Spender</th>
                  <th scope="col" className="table-header">Allowance</th>
                  <th scope="col" className="table-header">Status</th>
                  <th scope="col" className="table-header">Updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => {
                  const kind = formatApprovalKind(row.approvalKind);
                  return (
                    <tr key={row.id || `${row.txHash}-${row.logIndexInt}-${idx}`} className="table-row">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Badge variant={kind.variant}>{kind.label}</Badge>
                          <Link
                            href={`/address/${row.tokenAddress}`}
                            className="text-accent hover:text-accent-hover font-mono text-xs"
                            title={row.tokenAddress}
                          >
                            <AddressFingerprint address={row.tokenAddress} />
                          </Link>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <Link
                            href={`/address/${row.spender}`}
                            className="text-text-primary hover:text-accent font-mono text-xs"
                            title={row.spender}
                          >
                            <AddressFingerprint address={row.spender} />
                          </Link>
                          <CopyButton value={row.spender} label="Copy spender address" size="sm" />
                        </div>
                      </td>
                      <td className="px-4 py-3">{formatAllowanceCell(row)}</td>
                      <td className="px-4 py-3">
                        <Badge variant={row.approved ? 'success' : 'neutral'} dot>
                          {row.approved ? 'Active' : 'Revoked'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex flex-col text-xs">
                          <div className="flex items-center gap-2">
                            <Link
                              href={`/tx/${row.txHash}`}
                              className="text-accent hover:underline font-mono"
                              title={row.txHash}
                            >
                              {truncateMiddle(row.txHash, 8, 6)}
                            </Link>
                            <Link
                              href={`/block/${row.blockNumberInt}`}
                              className="text-text-muted hover:text-accent font-mono"
                            >
                              #{row.blockNumberInt.toLocaleString('en-US')}
                            </Link>
                          </div>
                          {row.blockTimestamp > 0 && (
                            <span className="text-[11px] text-text-muted">
                              <TimeDisplay timestamp={row.blockTimestamp} relative />
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden divide-y divide-border">
            {rows.map((row, idx) => {
              const kind = formatApprovalKind(row.approvalKind);
              return (
                <div key={row.id || `${row.txHash}-${row.logIndexInt}-${idx}`} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant={kind.variant}>{kind.label}</Badge>
                      <Badge variant={row.approved ? 'success' : 'neutral'} dot>
                        {row.approved ? 'Active' : 'Revoked'}
                      </Badge>
                    </div>
                    {row.blockTimestamp > 0 && (
                      <span className="text-xs text-text-muted">
                        <TimeDisplay timestamp={row.blockTimestamp} relative />
                      </span>
                    )}
                  </div>
                  <div className="text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-text-muted">Token</span>
                      <Link
                        href={`/address/${row.tokenAddress}`}
                        className="text-accent font-mono truncate max-w-[220px]"
                      >
                        <AddressFingerprint address={row.tokenAddress} />
                      </Link>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-text-muted">Spender</span>
                      <Link
                        href={`/address/${row.spender}`}
                        className="text-text-primary font-mono truncate max-w-[220px]"
                      >
                        <AddressFingerprint address={row.spender} />
                      </Link>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-text-muted">Allowance</span>
                      <div>{formatAllowanceCell(row)}</div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-text-muted">Tx / Block</span>
                      <div className="flex items-center gap-2 font-mono">
                        <Link href={`/tx/${row.txHash}`} className="text-accent">
                          {truncateMiddle(row.txHash, 6, 4)}
                        </Link>
                        <Link href={`/block/${row.blockNumberInt}`} className="text-text-muted">
                          #{row.blockNumberInt.toLocaleString('en-US')}
                        </Link>
                      </div>
                    </div>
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
