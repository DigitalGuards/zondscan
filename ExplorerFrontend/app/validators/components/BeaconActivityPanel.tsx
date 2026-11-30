'use client';

import { useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { useQuery } from '@tanstack/react-query';
import config from '../../../config';
import TabPillBar from '../../components/TabPillBar';
import Badge from '../../components/Badge';
import AddressText from '../../components/AddressText';
import CopyButton from '../../components/CopyButton';
import EmptyState from '../../components/EmptyState';
import TimeDisplay from '../../components/TimeDisplay';
import { NATIVE_UNIT } from '../../lib/helpers';
import {
  formatShorToQuanta,
  parseBeaconBlockTelemetryResponse,
  parseBeaconDepositsResponse,
  parseVoluntaryExitsResponse,
  parseWithdrawalsResponse,
  type BeaconBlockTelemetryResponse,
  type BeaconDepositsResponse,
  type VoluntaryExitsResponse,
  type WithdrawalsResponse,
} from '../../lib/explorerTelemetry';

type FeedTab = 'withdrawals' | 'telemetry' | 'deposits' | 'exits';

const PAGE_LIMIT = 12;

function SimplePager({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between px-4 py-3 border-t border-border text-xs">
      <span className="text-text-muted tabular-nums">
        Page {page} of {totalPages.toLocaleString('en-US')} ({total.toLocaleString('en-US')} total)
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            onChange(Math.max(1, page - 1));
          }}
          disabled={page <= 1}
          className="px-3 py-1.5 rounded-lg bg-surface-2 border border-border text-text-secondary hover:border-accent hover:text-text-primary disabled:opacity-40 transition-colors"
        >
          Previous
        </button>
        <button
          type="button"
          onClick={() => {
            onChange(Math.min(totalPages, page + 1));
          }}
          disabled={page >= totalPages}
          className="px-3 py-1.5 rounded-lg bg-surface-2 border border-border text-text-secondary hover:border-accent hover:text-text-primary disabled:opacity-40 transition-colors"
        >
          Next
        </button>
      </div>
    </div>
  );
}

export default function BeaconActivityPanel(): JSX.Element {
  const [activeTab, setActiveTab] = useState<FeedTab>('withdrawals');
  const [pages, setPages] = useState<Record<FeedTab, number>>({
    withdrawals: 1,
    telemetry: 1,
    deposits: 1,
    exits: 1,
  });

  const setTabPage = (tab: FeedTab, next: number) => {
    setPages((prev) => ({ ...prev, [tab]: next }));
  };

  const withdrawalsQuery = useQuery<WithdrawalsResponse>({
    queryKey: ['beacon-feed-withdrawals', pages.withdrawals],
    queryFn: async () => {
      const res = await axios.get<unknown>(`${config.handlerUrl}/withdrawals`, {
        params: { page: pages.withdrawals, limit: PAGE_LIMIT },
      });
      return parseWithdrawalsResponse(res.data);
    },
    enabled: activeTab === 'withdrawals',
    retry: 1,
  });

  const telemetryQuery = useQuery<BeaconBlockTelemetryResponse>({
    queryKey: ['beacon-feed-telemetry', pages.telemetry],
    queryFn: async () => {
      const res = await axios.get<unknown>(`${config.handlerUrl}/beacon/blocks/telemetry`, {
        params: { page: pages.telemetry, limit: PAGE_LIMIT },
      });
      return parseBeaconBlockTelemetryResponse(res.data);
    },
    enabled: activeTab === 'telemetry',
    retry: 1,
  });

  const depositsQuery = useQuery<BeaconDepositsResponse>({
    queryKey: ['beacon-feed-deposits', pages.deposits],
    queryFn: async () => {
      const res = await axios.get<unknown>(`${config.handlerUrl}/beacon/deposits`, {
        params: { page: pages.deposits, limit: PAGE_LIMIT },
      });
      return parseBeaconDepositsResponse(res.data);
    },
    enabled: activeTab === 'deposits',
    retry: 1,
  });

  const exitsQuery = useQuery<VoluntaryExitsResponse>({
    queryKey: ['beacon-feed-exits', pages.exits],
    queryFn: async () => {
      const res = await axios.get<unknown>(`${config.handlerUrl}/beacon/exits`, {
        params: { page: pages.exits, limit: PAGE_LIMIT },
      });
      return parseVoluntaryExitsResponse(res.data);
    },
    enabled: activeTab === 'exits',
    retry: 1,
  });

  const withdrawalRows = withdrawalsQuery.data?.withdrawals ?? [];
  const withdrawalTotal = withdrawalsQuery.data?.total ?? 0;
  const telemetrySlots = telemetryQuery.data?.slots ?? [];
  const telemetryTotal = telemetryQuery.data?.total ?? 0;
  const depositRows = depositsQuery.data?.deposits ?? [];
  const depositTotal = depositsQuery.data?.total ?? 0;
  const exitRows = exitsQuery.data?.exits ?? [];
  const exitTotal = exitsQuery.data?.total ?? 0;

  return (
    <section aria-labelledby="beacon-activity-heading" className="mb-6 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2
            id="beacon-activity-heading"
            className="font-display text-lg font-semibold text-text-primary"
          >
            Consensus &amp; Beacon Activity
          </h2>
          <p className="text-xs text-text-muted mt-0.5">
            Automatic validator withdrawals, slot telemetry, staking deposits, and voluntary exits
          </p>
        </div>
        {withdrawalsQuery.data && withdrawalsQuery.data.totalShor > 0 && activeTab === 'withdrawals' && (
          <Badge variant="quantum" dot>
            {formatShorToQuanta(withdrawalsQuery.data.totalShor)} {NATIVE_UNIT} total swept
          </Badge>
        )}
      </div>

      <TabPillBar<FeedTab>
        ariaLabel="Beacon chain activity feeds"
        activeKey={activeTab}
        onSelect={setActiveTab}
        tabs={[
          {
            key: 'withdrawals',
            label: 'Withdrawals',
            badge: withdrawalsQuery.data ? withdrawalsQuery.data.total.toLocaleString('en-US') : null,
          },
          {
            key: 'telemetry',
            label: 'Slot Telemetry',
            badge: telemetryQuery.data ? telemetryQuery.data.total.toLocaleString('en-US') : null,
          },
          {
            key: 'deposits',
            label: 'Staking Deposits',
            badge: depositsQuery.data ? depositsQuery.data.total.toLocaleString('en-US') : null,
          },
          {
            key: 'exits',
            label: 'Voluntary Exits',
            badge: exitsQuery.data ? exitsQuery.data.total.toLocaleString('en-US') : null,
          },
        ]}
      />

      <div className="card overflow-hidden">
        {/* Withdrawals Tab */}
        {activeTab === 'withdrawals' && (
          <>
            {withdrawalsQuery.isLoading ? (
              <div className="p-4 space-y-2.5">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-10 skeleton" />
                ))}
              </div>
            ) : withdrawalRows.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No beacon withdrawals indexed yet"
                  description="Automatic validator reward sweeps appear here as blocks are processed."
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border">
                        <th scope="col" className="table-header">Index</th>
                        <th scope="col" className="table-header">Validator</th>
                        <th scope="col" className="table-header">Recipient</th>
                        <th scope="col" className="table-header">Block</th>
                        <th scope="col" className="table-header hidden sm:table-cell">Age</th>
                        <th scope="col" className="table-header text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {withdrawalRows.map((row) => (
                        <tr key={row.withdrawalIndex} className="table-row">
                          <td className="px-4 py-3 font-mono text-xs text-text-secondary tabular-nums">
                            #{row.withdrawalIndex.toLocaleString('en-US')}
                          </td>
                          <td className="px-4 py-3">
                            <Link
                              href={`/validators/${row.validatorIndex}`}
                              className="chip hover:border-accent/50 hover:text-accent font-mono text-xs transition-colors"
                            >
                              #{row.validatorIndex}
                            </Link>
                          </td>
                          <td className="px-4 py-3">
                            <Link
                              href={`/address/${row.address}`}
                              className="text-text-secondary hover:text-accent font-mono text-xs transition-colors"
                              title={row.address}
                            >
                              <AddressText address={row.address} leading={10} trailing={6} />
                            </Link>
                          </td>
                          <td className="px-4 py-3">
                            <Link
                              href={`/block/${row.blockNumberInt}`}
                              className="text-accent hover:underline font-mono text-xs tabular-nums"
                            >
                              #{row.blockNumberInt.toLocaleString('en-US')}
                            </Link>
                          </td>
                          <td className="px-4 py-3 text-xs text-text-muted whitespace-nowrap hidden sm:table-cell">
                            <TimeDisplay timestamp={row.blockTimestamp} relative />
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs sm:text-sm text-text-primary tabular-nums whitespace-nowrap">
                            {formatShorToQuanta(row.amountShor)}{' '}
                            <span className="text-text-muted text-xs">{NATIVE_UNIT}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <SimplePager
                  page={pages.withdrawals}
                  total={withdrawalTotal}
                  onChange={(next) => {
                    setTabPage('withdrawals', next);
                  }}
                />
              </>
            )}
          </>
        )}

        {/* Slot Telemetry Tab */}
        {activeTab === 'telemetry' && (
          <>
            {telemetryQuery.isLoading ? (
              <div className="p-4 space-y-2.5">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-10 skeleton" />
                ))}
              </div>
            ) : telemetrySlots.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No beacon slot telemetry indexed yet"
                  description="Slot graffiti, sync participation, and attestation metrics populate continuously."
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border">
                        <th scope="col" className="table-header">Slot / Epoch</th>
                        <th scope="col" className="table-header">Proposer</th>
                        <th scope="col" className="table-header">Sync Quorum</th>
                        <th scope="col" className="table-header hidden sm:table-cell">Attestations</th>
                        <th scope="col" className="table-header">Graffiti</th>
                        <th scope="col" className="table-header hidden md:table-cell text-right">Age</th>
                      </tr>
                    </thead>
                    <tbody>
                      {telemetrySlots.map((slot) => {
                        const pct =
                          slot.syncCommitteeSize > 0
                            ? (slot.syncParticipationCount / slot.syncCommitteeSize) * 100
                            : 0;
                        return (
                          <tr key={slot.slot} className="table-row">
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className="font-mono text-xs text-text-primary tabular-nums">
                                Slot #{slot.slot.toLocaleString('en-US')}
                              </div>
                              <Link
                                href={`/epoch/${slot.epoch}`}
                                className="font-mono text-[11px] text-accent hover:underline"
                              >
                                Epoch {slot.epoch.toLocaleString('en-US')}
                              </Link>
                            </td>
                            <td className="px-4 py-3">
                              <Link
                                href={`/validators/${slot.proposerIndex}`}
                                className="chip hover:border-accent/50 hover:text-accent font-mono text-xs transition-colors"
                              >
                                #{slot.proposerIndex}
                              </Link>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <div className="w-16 meter-track">
                                  <div
                                    className="h-full rounded-full bg-quantum"
                                    style={{ width: `${Math.min(100, pct)}%` }}
                                  />
                                </div>
                                <span className="font-mono text-xs text-quantum tabular-nums">
                                  {slot.syncParticipationCount}/{slot.syncCommitteeSize}
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-text-secondary tabular-nums hidden sm:table-cell">
                              {slot.attestationCount.toLocaleString('en-US')}
                            </td>
                            <td className="px-4 py-3 max-w-[200px]">
                              {slot.graffitiText ? (
                                <span
                                  className="chip font-mono text-[11px] text-text-primary max-w-full truncate"
                                  title={slot.graffitiText}
                                >
                                  {slot.graffitiText}
                                </span>
                              ) : (
                                <span className="text-xs text-text-muted">-</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right text-xs text-text-muted whitespace-nowrap hidden md:table-cell">
                              <TimeDisplay timestamp={slot.timestamp} relative />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <SimplePager
                  page={pages.telemetry}
                  total={telemetryTotal}
                  onChange={(next) => {
                    setTabPage('telemetry', next);
                  }}
                />
              </>
            )}
          </>
        )}

        {/* Staking Deposits Tab */}
        {activeTab === 'deposits' && (
          <>
            {depositsQuery.isLoading ? (
              <div className="p-4 space-y-2.5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-10 skeleton" />
                ))}
              </div>
            ) : depositRows.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No post-genesis staking deposits"
                  description="Beacon chain validator deposits will appear here as new validators stake."
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border">
                        <th scope="col" className="table-header">Slot / Epoch</th>
                        <th scope="col" className="table-header">Validator Pubkey</th>
                        <th scope="col" className="table-header">Recipient</th>
                        <th scope="col" className="table-header text-right">Amount</th>
                        <th scope="col" className="table-header hidden sm:table-cell text-right">Age</th>
                      </tr>
                    </thead>
                    <tbody>
                      {depositRows.map((dep) => (
                        <tr key={`${dep.slot}-${dep.depositIndex}`} className="table-row">
                          <td className="px-4 py-3 whitespace-nowrap font-mono text-xs">
                            <div className="text-text-primary">Slot #{dep.slot.toLocaleString('en-US')}</div>
                            <Link href={`/epoch/${dep.epoch}`} className="text-accent hover:underline text-[11px]">
                              Epoch {dep.epoch.toLocaleString('en-US')}
                            </Link>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-text-secondary">
                            <div className="flex items-center gap-1.5">
                              <span>
                                {dep.pubkey.slice(0, 14)}...{dep.pubkey.slice(-8)}
                              </span>
                              <CopyButton value={dep.pubkey} label="Copy validator pubkey" size="sm" />
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            {dep.withdrawalRecipient ? (
                              <Link
                                href={`/address/${dep.withdrawalRecipient}`}
                                className="text-accent hover:underline font-mono text-xs"
                              >
                                <AddressText address={dep.withdrawalRecipient} leading={10} trailing={6} />
                              </Link>
                            ) : (
                              <span className="text-xs text-text-muted">-</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs sm:text-sm text-text-primary whitespace-nowrap">
                            {formatShorToQuanta(dep.amountShor)}{' '}
                            <span className="text-text-muted text-xs">{NATIVE_UNIT}</span>
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-text-muted hidden sm:table-cell whitespace-nowrap">
                            <TimeDisplay timestamp={dep.timestamp} relative />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <SimplePager
                  page={pages.deposits}
                  total={depositTotal}
                  onChange={(next) => {
                    setTabPage('deposits', next);
                  }}
                />
              </>
            )}
          </>
        )}

        {/* Voluntary Exits Tab */}
        {activeTab === 'exits' && (
          <>
            {exitsQuery.isLoading ? (
              <div className="p-4 space-y-2.5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-10 skeleton" />
                ))}
              </div>
            ) : exitRows.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No voluntary exits recorded"
                  description="Signed validator voluntary exit messages included on the beacon chain appear here."
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border">
                        <th scope="col" className="table-header">Validator</th>
                        <th scope="col" className="table-header">Exit Epoch</th>
                        <th scope="col" className="table-header">Included Slot</th>
                        <th scope="col" className="table-header text-right">Age</th>
                      </tr>
                    </thead>
                    <tbody>
                      {exitRows.map((ex) => (
                        <tr key={`${ex.validatorIndex}-${ex.slot}`} className="table-row">
                          <td className="px-4 py-3">
                            <Link
                              href={`/validators/${ex.validatorIndex}`}
                              className="chip hover:border-accent/50 hover:text-accent font-mono text-xs"
                            >
                              Validator #{ex.validatorIndex}
                            </Link>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-text-primary tabular-nums">
                            Epoch {ex.exitEpoch.toLocaleString('en-US')}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-text-secondary tabular-nums">
                            Slot #{ex.slot.toLocaleString('en-US')}{' '}
                            <span className="text-text-muted">(Epoch {ex.blockEpoch.toLocaleString('en-US')})</span>
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-text-muted whitespace-nowrap">
                            <TimeDisplay timestamp={ex.timestamp} relative />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <SimplePager
                  page={pages.exits}
                  total={exitTotal}
                  onChange={(next) => {
                    setTabPage('exits', next);
                  }}
                />
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
