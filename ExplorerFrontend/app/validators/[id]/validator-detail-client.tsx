'use client';

import { useChainTiming } from '../../lib/useChainTiming';
import type { ChainTiming } from '../../lib/chainTiming';
import { isArray, isRecord } from '../../lib/guards';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import Link from 'next/link';
import config from '../../../config';
import {
  epochsToDays,
  formatValidatorBalance,
  NATIVE_UNIT,
  withdrawalCredentialsToAddress,
} from '../../lib/helpers';
import {
  computeBalanceDeltaShor,
  formatBeaconStatusLabel,
  formatShorToQuanta,
  parseWithdrawalsResponse,
  type WithdrawalsResponse,
} from '../../lib/explorerTelemetry';
import Badge from '../../components/Badge';
import CollapsibleHex from '../../components/CollapsibleHex';
import CopyButton from '../../components/CopyButton';
import AddressFingerprint from '../../components/AddressFingerprint';
import AddressText from '../../components/AddressText';
import EmptyState from '../../components/EmptyState';
import TimeDisplay from '../../components/TimeDisplay';
import ValidatorActivity from './validator-activity';
import {
  isSlashingEvent,
  isValidatorSetChange,
  type SlashingEvent,
  type ValidatorSetChange,
} from '../../lib/validatorActivity';

interface ValidatorDetail {
  index: string;
  publicKeyHex: string;
  withdrawalCredentialsHex: string;
  balance?: string;
  effectiveBalance: string;
  slashed: boolean;
  activationEligibilityEpoch: string;
  activationEpoch: string;
  exitEpoch: string;
  withdrawableEpoch: string;
  status: string;
  beaconStatus?: string;
  randaoCommitment?: string;
  inSyncCommittee?: boolean;
  inactivityScore?: number;
  correctlyVotedSource?: boolean;
  correctlyVotedTarget?: boolean;
  correctlyVotedHead?: boolean;
  performanceEpoch?: string;
  age: number;
  currentEpoch: string;
}

interface ValidatorActivityData {
  events: SlashingEvent[];
  changes: ValidatorSetChange[];
}

interface ValidatorDetailClientProps {
  id: string;
}

const FAR_FUTURE_EPOCH = '18446744073709551615';

function isValidatorDetail(data: unknown): data is ValidatorDetail {
  return (
    isRecord(data) &&
    typeof data.slashed === 'boolean' &&
    typeof data.age === 'number' &&
    Number.isFinite(data.age) &&
    [
      'index',
      'publicKeyHex',
      'withdrawalCredentialsHex',
      'effectiveBalance',
      'activationEligibilityEpoch',
      'activationEpoch',
      'exitEpoch',
      'withdrawableEpoch',
      'status',
      'currentEpoch',
    ].every((key) => typeof data[key] === 'string')
  );
}

export function parseValidatorDetail(data: unknown): {
  validator: ValidatorDetail;
  activity: ValidatorActivityData | null;
} {
  if (!isValidatorDetail(data)) throw new Error('Invalid validator response');
  const activity =
    isRecord(data) &&
    isArray(data.slashingEvents) &&
    data.slashingEvents.every(isSlashingEvent) &&
    isArray(data.validatorSetChanges) &&
    data.validatorSetChanges.every(isValidatorSetChange)
      ? { events: data.slashingEvents, changes: data.validatorSetChanges }
      : null;
  return { validator: data, activity };
}

export default function ValidatorDetailClient({ id }: ValidatorDetailClientProps) {
  const router = useRouter();
  const { data: timing } = useChainTiming();
  const [validator, setValidator] = useState<ValidatorDetail | null>(null);
  const [activity, setActivity] = useState<ValidatorActivityData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchValidator() {
      try {
        setLoading(true);
        const response = await axios.get<unknown>(`${config.handlerUrl}/validator/${id}`);
        const parsed = parseValidatorDetail(response.data);
        setValidator(parsed.validator);
        setActivity(parsed.activity);
        setError(null);
      } catch (err: unknown) {
        console.error('Error fetching validator:', err);
        const errorData: unknown = axios.isAxiosError(err) ? err.response?.data : undefined;
        setError(
          isRecord(errorData) && typeof errorData.error === 'string' && errorData.error
            ? errorData.error
            : 'Failed to load validator details'
        );
      } finally {
        setLoading(false);
      }
    }

    void fetchValidator();
  }, [id]);

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 sm:py-6 lg:py-8">
        <div className="animate-pulse space-y-6">
          <div className="h-8 bg-surface-2 rounded w-1/3"></div>
          <div className="bg-surface-2 rounded-xl p-6 space-y-4">
            <div className="h-6 bg-surface-2 rounded w-2/3"></div>
            <div className="h-6 bg-surface-2 rounded w-1/2"></div>
            <div className="h-6 bg-surface-2 rounded w-3/4"></div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 sm:py-6 lg:py-8">
        <div className="bg-red-900/20 border border-red-800 rounded-xl p-6 text-center">
          <h2 className="text-xl font-semibold text-error mb-2">Error</h2>
          <p className="text-text-secondary">{error}</p>
          <button
            onClick={() => { router.back(); }}
            className="mt-4 px-4 py-2 bg-surface-2 border border-border rounded-lg text-text-secondary hover:border-accent"
          >
            Go Back
          </button>
        </div>
      </div>
    );
  }

  if (!validator) {
    return (
      <EmptyState
        title="Validator not found"
        description="This validator could not be found or may not exist."
        actionLabel="Back to validators"
        actionHref="/validators"
      />
    );
  }

  return <ValidatorDetailContent validator={validator} activity={activity} timing={timing} />;
}

const WITHDRAWALS_PAGE_LIMIT = 10;

function ValidatorWithdrawalsSection({ index }: { index: string }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<WithdrawalsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        setLoading(true);
        const res = await axios.get<unknown>(`${config.handlerUrl}/validator/${index}/withdrawals`, {
          params: { page, limit: WITHDRAWALS_PAGE_LIMIT },
        });
        if (!cancelled) {
          setData(parseWithdrawalsResponse(res.data));
        }
      } catch {
        if (!cancelled) setData(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [index, page]);

  const rows = data?.withdrawals ?? [];
  const total = data?.total ?? 0;
  const totalShor = data?.totalShor ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / WITHDRAWALS_PAGE_LIMIT));

  return (
    <section aria-labelledby="validator-withdrawals-heading" className="card overflow-hidden mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="flex items-center gap-2.5">
          <h2
            id="validator-withdrawals-heading"
            className="font-display text-lg font-semibold text-text-primary"
          >
            Withdrawal Payouts
          </h2>
          {total > 0 && (
            <Badge variant="quantum" dot>
              {formatShorToQuanta(totalShor)} {NATIVE_UNIT}
            </Badge>
          )}
        </div>
        {total > 0 && (
          <span className="text-xs font-mono text-text-muted tabular-nums">
            {total.toLocaleString('en-US')} payout{total === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {loading && !data ? (
        <div className="p-4 space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-9 skeleton" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="p-6 text-sm text-text-muted text-center">
          No consensus withdrawals indexed for this validator yet.
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="table-header">Index</th>
                  <th scope="col" className="table-header">Block</th>
                  <th scope="col" className="table-header hidden sm:table-cell">Recipient</th>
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
                        href={`/block/${row.blockNumberInt}`}
                        className="text-accent hover:underline font-mono text-xs tabular-nums"
                      >
                        #{row.blockNumberInt.toLocaleString('en-US')}
                      </Link>
                    </td>
                    <td className="px-4 py-3 hidden sm:table-cell">
                      <Link
                        href={`/address/${row.address}`}
                        className="text-text-secondary hover:text-accent font-mono text-xs"
                        title={row.address}
                      >
                        <AddressText address={row.address} leading={10} trailing={6} />
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-xs text-text-muted whitespace-nowrap">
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
          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-border text-xs">
              <span className="text-text-muted tabular-nums">
                Page {page} of {totalPages.toLocaleString('en-US')}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPage((p) => Math.max(1, p - 1));
                  }}
                  disabled={page <= 1}
                  className="px-3 py-1 rounded-lg bg-surface-2 border border-border text-text-secondary hover:border-accent disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPage((p) => Math.min(totalPages, p + 1));
                  }}
                  disabled={page >= totalPages}
                  className="px-3 py-1 rounded-lg bg-surface-2 border border-border text-text-secondary hover:border-accent disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function ValidatorDetailContent({
  validator,
  activity,
  timing,
}: {
  validator: ValidatorDetail;
  activity: ValidatorActivityData | null;
  timing?: ChainTiming;
}) {
  const getStatusBadge = (status: string, beaconStatus?: string) => {
    const variantMap: Partial<Record<string, 'success' | 'warning' | 'neutral' | 'error'>> = {
      active: 'success',
      pending: 'warning',
      exited: 'neutral',
      slashed: 'error',
    };
    return (
      <Badge variant={variantMap[status] || 'warning'} size="md" dot>
        {formatBeaconStatusLabel(beaconStatus, status)}
      </Badge>
    );
  };

  const formatEpoch = (epoch: string): string => {
    if (epoch === FAR_FUTURE_EPOCH) return 'N/A';
    return parseInt(epoch).toLocaleString();
  };

  const [amount, unit] = formatValidatorBalance(validator.effectiveBalance);
  const liveBalanceValue = validator.balance
    ? formatShorToQuanta(validator.balance, 6)
    : amount;
  const liveBalanceUnit = validator.balance ? NATIVE_UNIT : unit;
  const balanceDelta = computeBalanceDeltaShor(validator.balance, validator.effectiveBalance);
  const hasVoteMetrics =
    typeof validator.correctlyVotedSource === 'boolean' ||
    typeof validator.correctlyVotedTarget === 'boolean' ||
    typeof validator.correctlyVotedHead === 'boolean';

  // Decoded execution-layer withdrawal address; null for non-standard
  // credentials, in which case only the raw hex row below is shown.
  const withdrawalAddress = withdrawalCredentialsToAddress(validator.withdrawalCredentialsHex);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-6 lg:py-8">
      {/* Back Button */}
      <Link
        href="/validators"
        className="inline-flex items-center text-text-secondary hover:text-accent mb-5 text-sm transition-colors"
      >
        <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back to Validators
      </Link>

      {/* Header */}
      <div className="card p-4 sm:p-6 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="section-title">Validator #{validator.index}</h1>
              {getStatusBadge(validator.status, validator.beaconStatus)}
              {validator.inSyncCommittee && (
                <Badge variant="quantum" size="md" dot>
                  In Sync Committee
                </Badge>
              )}
            </div>
            <p className="text-xs sm:text-sm font-mono text-text-muted mt-1.5">
              Current Epoch: {parseInt(validator.currentEpoch).toLocaleString()}
            </p>
            {withdrawalAddress && (
              <div className="flex flex-wrap items-center gap-2 mt-2.5">
                <span className="text-xs uppercase tracking-wider text-text-muted">Withdrawal Address</span>
                <Link
                  href={`/address/${withdrawalAddress}`}
                  className="text-accent hover:underline font-mono text-xs sm:text-sm break-all"
                >
                  <AddressFingerprint address={withdrawalAddress} />
                </Link>
                <CopyButton value={withdrawalAddress} label="Copy withdrawal address" size="sm" />
              </div>
            )}
          </div>
        </div>

        {/* 4-Card Observatory KPI Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5 pt-5 border-t border-border">
          <div className="well p-3.5">
            <h3 className="kpi-label mb-1">Live Balance</h3>
            <p
              className="font-display text-base sm:text-lg font-semibold text-text-primary tabular-nums"
              title={`${liveBalanceValue} ${liveBalanceUnit}`}
            >
              {liveBalanceValue}{' '}
              <span className="text-xs font-sans font-normal text-text-muted">{liveBalanceUnit}</span>
            </p>
            {balanceDelta && (
              <p
                className={`text-xs font-mono mt-0.5 tabular-nums ${
                  balanceDelta.sign === 'positive'
                    ? 'text-success'
                    : balanceDelta.sign === 'negative'
                      ? 'text-error'
                      : 'text-text-muted'
                }`}
              >
                {balanceDelta.signedQuanta} accrued
              </p>
            )}
          </div>
          <div className="well p-3.5">
            <h3 className="kpi-label mb-1">Effective Balance</h3>
            <p className="font-display text-base sm:text-lg font-semibold text-text-primary tabular-nums">
              {amount}{' '}
              <span className="text-xs font-sans font-normal text-text-muted">{unit}</span>
            </p>
            <p className="text-xs text-text-muted mt-0.5">Consensus weight</p>
          </div>
          <div className="well p-3.5">
            <h3 className="kpi-label mb-1">Inactivity Score</h3>
            <p
              className={`font-display text-lg sm:text-xl font-semibold tabular-nums ${
                typeof validator.inactivityScore === 'number'
                  ? validator.inactivityScore === 0
                    ? 'text-success'
                    : validator.inactivityScore < 10
                      ? 'text-warning'
                      : 'text-error'
                  : 'text-text-muted'
              }`}
            >
              {typeof validator.inactivityScore === 'number' ? validator.inactivityScore : '-'}
            </p>
            <p className="text-xs text-text-muted mt-0.5">
              {typeof validator.inactivityScore === 'number'
                ? validator.inactivityScore === 0
                  ? 'Online and healthy'
                  : 'Penalty score active'
                : 'Not reported'}
            </p>
          </div>
          <div className="well p-3.5">
            <h3 className="kpi-label mb-1">Age</h3>
            <p className="font-display text-lg sm:text-xl font-semibold text-text-primary tabular-nums">
              {timing ? `${epochsToDays(validator.age, timing)?.toFixed(1)} days` : '-'}
            </p>
            <p className="text-xs font-mono text-text-muted mt-0.5">
              {validator.age.toLocaleString()} epochs
            </p>
          </div>
        </div>
      </div>

      {/* Attestation Vote Performance */}
      {hasVoteMetrics && (
        <section aria-labelledby="validator-performance-heading" className="card overflow-hidden mb-6">
          <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
            <h2
              id="validator-performance-heading"
              className="font-display text-lg font-semibold text-text-primary"
            >
              Attestation Performance
            </h2>
            {validator.performanceEpoch && (
              <Badge variant="quantum">
                Epoch {parseInt(validator.performanceEpoch, 10).toLocaleString('en-US')}
              </Badge>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4">
            {[
              { label: 'Source Vote', ok: validator.correctlyVotedSource },
              { label: 'Target Vote', ok: validator.correctlyVotedTarget },
              { label: 'Head Vote', ok: validator.correctlyVotedHead },
            ].map((item) => (
              <div
                key={item.label}
                className="well p-3.5 flex items-center justify-between gap-2"
              >
                <span className="text-sm text-text-secondary">{item.label}</span>
                {typeof item.ok === 'boolean' ? (
                  <Badge variant={item.ok ? 'success' : 'error'} dot>
                    {item.ok ? 'Correct' : 'Missed'}
                  </Badge>
                ) : (
                  <span className="text-xs text-text-muted">-</span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Details Section */}
      <div className="card overflow-hidden">
        <div className="p-4 border-b border-border">
          <h2 className="font-display text-lg font-semibold text-text-primary">
            Validator Details
          </h2>
        </div>
        <div className="divide-y divide-border">
          {/* Public Key (2592-byte ML-DSA-87 key, collapsed by default) */}
          <div className="p-4">
            <CollapsibleHex
              label="Public Key"
              hex={validator.publicKeyHex}
              copyLabel="Copy public key"
            />
          </div>

          {/* Withdrawal Credentials (raw 32-byte form of the address above) */}
          <div className="p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-sm text-text-secondary">Withdrawal Credentials</span>
              <div className="flex items-center gap-2">
                <code className="text-xs sm:text-sm text-text-secondary font-mono break-all">
                  {validator.withdrawalCredentialsHex}
                </code>
                <CopyButton
                  value={validator.withdrawalCredentialsHex}
                  label="Copy withdrawal credentials"
                  size="sm"
                />
              </div>
            </div>
          </div>

          {validator.randaoCommitment && (
            <div className="p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-sm text-text-secondary">RANDAO Commitment</span>
                <div className="flex items-center gap-2">
                  <code className="text-xs sm:text-sm text-text-secondary font-mono break-all">
                    {validator.randaoCommitment}
                  </code>
                  <CopyButton
                    value={validator.randaoCommitment}
                    label="Copy RANDAO commitment"
                    size="sm"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Epoch Timeline */}
          <div className="p-4">
            <h3 className="text-sm font-medium text-text-secondary mb-4">Epoch Timeline</h3>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-info"></div>
                  <span className="text-text-secondary">Activation Eligibility</span>
                </div>
                <span className="text-text-secondary font-mono">
                  Epoch {formatEpoch(validator.activationEligibilityEpoch)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-success"></div>
                  <span className="text-text-secondary">Activation</span>
                </div>
                <span className="text-text-secondary font-mono">
                  Epoch {formatEpoch(validator.activationEpoch)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className={`w-2 h-2 rounded-full ${
                      validator.exitEpoch === FAR_FUTURE_EPOCH ? 'bg-surface-3' : 'bg-error'
                    }`}
                  ></div>
                  <span className="text-text-secondary">Exit</span>
                </div>
                <span className="text-text-secondary font-mono">
                  {validator.exitEpoch === FAR_FUTURE_EPOCH
                    ? 'Not scheduled'
                    : `Epoch ${formatEpoch(validator.exitEpoch)}`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className={`w-2 h-2 rounded-full ${
                      validator.withdrawableEpoch === FAR_FUTURE_EPOCH
                        ? 'bg-surface-3'
                        : 'bg-quantum'
                    }`}
                  ></div>
                  <span className="text-text-secondary">Withdrawable</span>
                </div>
                <span className="text-text-secondary font-mono">
                  {validator.withdrawableEpoch === FAR_FUTURE_EPOCH
                    ? 'Not scheduled'
                    : `Epoch ${formatEpoch(validator.withdrawableEpoch)}`}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Validator Withdrawal Payouts */}
      <ValidatorWithdrawalsSection index={validator.index} />

      <ValidatorActivity
        index={validator.index}
        slashed={validator.slashed}
        events={activity?.events}
        changes={activity?.changes}
        timing={timing}
      />
    </div>
  );
}
