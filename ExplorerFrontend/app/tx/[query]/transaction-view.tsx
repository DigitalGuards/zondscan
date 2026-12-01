'use client';
import InterfaceText from '../../components/InterfaceText';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import axios from 'axios';
import { useQuery } from '@tanstack/react-query';
import { type TransactionDetails, getConfirmations, getTransactionStatus } from '@/app/types';
import { isRecord } from '../../lib/guards';
import {
  formatAmount,
  formatBigGas,
  formatPlanckAdaptive,
  formatTokenAmount,
  decodeEventLog,
  decodeTokenTransferInput,
  decodeContractCall,
  hexToBigInt,
  NATIVE_UNIT,
} from '../../lib/helpers';
import {
  formatWeiCompact,
  formatWeiToQuanta,
  parseBigIntQuantity,
} from '../../lib/explorerTelemetry';
import { useIsMobile } from '../../lib/hooks';
import config from '../../../config';
import CopyButton from '../../components/CopyButton';
import Breadcrumbs from '../../components/Breadcrumbs';
import DetailRow from '../../components/DetailRow';
import Badge from '../../components/Badge';
import AddressFingerprint from '../../components/AddressFingerprint';
import ContractMetadataProvenanceNotice, {
  trustedContractMetadataABI,
} from '../../components/ContractMetadataProvenanceNotice';
import TimeDisplay from '../../components/TimeDisplay';
import PreferenceDetails from '../../components/PreferenceDetails';
import { usePreferences } from '../../components/PreferencesProvider';
import { isZeroTokenTransfer } from '../../lib/preferences';
import { useDisplayCurrency } from '../../components/useDisplayCurrency';
import { formatTransactionAmount } from '../../lib/transactionAmount';
import { getTransactionKind } from '../../lib/transactionKind';
import TransactionFlow from '../../components/TransactionFlow';

// Once a tx has this many confirmations we stop polling /latestblock for
// it; further refinement is just visual noise (most chain UIs treat
// >12-25 as effectively final). Keeps the polling cost bounded for
// long-lived tabs.
const TERMINAL_CONFIRMATIONS = 24;

function BackToTransactionsLink(): JSX.Element | null {
  const searchParams = useSearchParams();
  const fromTransactions = searchParams.get('from') === 'transactions';
  const returnPage = searchParams.get('page') || '1';

  if (!fromTransactions) return null;

  return (
    <Link
      href={`/transactions/${returnPage}`}
      className="inline-flex items-center text-text-secondary hover:text-accent mb-4 md:mb-6"
    >
      <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
      Back to Transactions
    </Link>
  );
}


const isZeroAddress = (addr: string): boolean =>
  addr === 'Q0' || addr === 'Q' + '0'.repeat(128);

// QRC badge label for a token standard. Keeps the contract-created header
// and per-row transfer header in lock-step, both branch on the same
// syncer-supplied tokenStandard value (mirrors backendAPI ContractInfo +
// TokenTransfer). Anything we don't recognise falls back to QRC-20 so the
// UI stays usable on legacy un-tagged rows.
function qrcBadgeText(standard?: string): string {
  if (standard === 'ERC-721') return 'QRC-721';
  if (standard === 'ERC-1155') return 'QRC-1155';
  return 'QRC-20';
}

// ERC-1155 amounts are integer counts (no decimals on chain) but still
// benefit from thousands separators on multi-digit values. Falls back to
// the raw string if BigInt rejects it.
function formatErc1155Amount(amount: string): string {
  try {
    return BigInt(amount).toLocaleString('en-US');
  } catch {
    return amount;
  }
}

interface TransactionViewProps {
  transaction: TransactionDetails;
}

export default function TransactionView({ transaction }: TransactionViewProps): JSX.Element {
  const isMobile = useIsMobile();
  const fiat = useDisplayCurrency();
  const { preferences, updatePreferences } = usePreferences();
  const tokenTransfers = (transaction.tokenTransfers || []).filter(transfer =>
    !preferences.hideZeroTokenTransfers || !isZeroTokenTransfer(transfer));
  const hiddenTransfers = (transaction.tokenTransfers?.length || 0) - tokenTransfers.length;

  // Poll /latestblock so the confirmation count ticks up live; stops
  // once we cross the terminal-confirmations threshold to bound load
  // on long-lived tabs. /latestblock is cached server-side for 5s
  // (iter 15 audit), so concurrent visitors fan into one DB hit per
  // bucket.
  const ssrConfirmations = getConfirmations(transaction.blockNumber, transaction.latestBlock);
  const latestBlockQuery = useQuery<{ blockNumber: number; qrlUsdPrice?: number }>({
    queryKey: ['latestblock'],
    queryFn: async () => {
      const r = await axios.get<unknown>(`${config.handlerUrl}/latestblock`);
      const payload = isRecord(r.data) ? r.data : null;
      return {
        blockNumber: payload && typeof payload.blockNumber === 'number' ? payload.blockNumber : 0,
        qrlUsdPrice:
          payload && typeof payload.qrlUsdPrice === 'number' ? payload.qrlUsdPrice : undefined,
      };
    },
    enabled: ssrConfirmations !== null && ssrConfirmations < TERMINAL_CONFIRMATIONS,
    refetchInterval: (q) => {
      const latest = q.state.data?.blockNumber ?? transaction.latestBlock;
      const live = getConfirmations(transaction.blockNumber, latest);
      return live !== null && live < TERMINAL_CONFIRMATIONS ? 5000 : false;
    },
    refetchIntervalInBackground: false,
  });

  const effectiveLatest = Math.max(
    transaction.latestBlock ?? 0,
    latestBlockQuery.data?.blockNumber ?? 0,
  );
  const confirmations = getConfirmations(
    transaction.blockNumber,
    effectiveLatest > 0 ? effectiveLatest : transaction.latestBlock,
  );
  const status = getTransactionStatus(confirmations);
  const confirmationText = confirmations === null
    ? 'Pending'
    : `${confirmations} Confirmation${confirmations === 1 ? '' : 's'}`;

  const [formattedValue, unit] = formatAmount(transaction.value);

  const paidFees = formatTransactionAmount(transaction.PaidFees)?.quanta ?? 'Unavailable';
  // Receipt-level revert flag takes priority over confirmation count: a
  // tx that mined but reverted is "Confirmed" by the confirmations
  // metric yet failed by the EVM's measure. Surface the real state.
  const isReverted = transaction.receiptStatus === '0x0';
  const isExecutionUnknown = transaction.receiptStatus !== '0x0' && transaction.receiptStatus !== '0x1';
  const effectiveStatus = isReverted
    ? { text: 'Reverted', color: 'bg-red-500' }
    : isExecutionUnknown ? { text: 'Execution status unavailable', color: 'bg-yellow-500' } : status;
  const badgeVariant = isReverted ? 'error' as const
    : effectiveStatus.color === 'bg-green-500' ? 'success' as const
    : effectiveStatus.color === 'bg-blue-500' ? 'info' as const
    : 'warning' as const;

  const gasUsedBig = transaction.gasUsed ? hexToBigInt(transaction.gasUsed) : BigInt(0);
  const gasLimitBig = transaction.gasLimit ? hexToBigInt(transaction.gasLimit) : BigInt(0);
  const gasUtilPct =
    gasLimitBig > BigInt(0)
      ? Math.min(100, Number((gasUsedBig * BigInt(1000)) / gasLimitBig) / 10)
      : null;

  const baseFeeBurnedBig = parseBigIntQuantity(transaction.baseFeeBurnedWei);
  const priorityTipBig = parseBigIntQuantity(transaction.priorityTipWei);
  const hasFeeBreakdown =
    (baseFeeBurnedBig !== null && baseFeeBurnedBig > BigInt(0)) ||
    (priorityTipBig !== null && priorityTipBig > BigInt(0));
  const burnedPct = (() => {
    if (!hasFeeBreakdown) return 0;
    const burned = baseFeeBurnedBig ?? BigInt(0);
    const tip = priorityTipBig ?? BigInt(0);
    const total = burned + tip;
    if (total <= BigInt(0)) return 0;
    return Number((burned * BigInt(1000)) / total) / 10;
  })();

  return (
    <main className="detail-content" aria-labelledby="tx-detail-heading">
      <Breadcrumbs items={[
        { label: 'Transactions', translateLabel: true, href: '/transactions/1' },
        { label: `${transaction.hash.slice(0, 10)}...${transaction.hash.slice(-6)}` },
      ]} />

      <Suspense>
        <BackToTransactionsLink />
      </Suspense>

      {/* Prominent Revert Reason Banner */}
      {isReverted && transaction.revertReason && (
        <div role="alert" className="callout-error mb-5 flex items-start gap-3">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-5 h-5 text-error shrink-0 mt-0.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
            />
          </svg>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-error mb-1">
              Execution Reverted
            </p>
            <p className="font-mono text-sm text-text-primary break-words">
              {transaction.revertReason}
            </p>
          </div>
        </div>
      )}

      {/* Main Details Card */}
      <section
        aria-labelledby="tx-detail-heading"
        className="card overflow-hidden mb-6"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6 border-b border-border">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-accent/10 border border-accent/20 text-accent">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
              </svg>
            </div>
            <h1 id="tx-detail-heading" className="section-title"><InterfaceText text="Transaction Details" /></h1>
            <Badge variant="neutral">
              <InterfaceText text={getTransactionKind(transaction)} />
            </Badge>
          </div>
          {typeof transaction.nonce === 'number' && (
            <span className="chip font-mono text-xs">Nonce #{transaction.nonce.toLocaleString('en-US')}</span>
          )}
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 px-4 sm:px-6 pt-4 sm:pt-5">
          <div className="well p-3">
            <div className="kpi-label mb-1">Value</div>
            <div className="font-display text-base sm:text-lg font-semibold text-accent tabular-nums truncate">
              {formattedValue}{' '}
              <span className="text-xs font-sans font-normal text-text-muted">{unit}</span>
            </div>
          </div>
          <div className="well p-3">
            <div className="kpi-label mb-1">Fee Paid</div>
            <div className="font-display text-base sm:text-lg font-semibold text-text-primary tabular-nums truncate">
              {paidFees}
              {paidFees !== 'Unavailable' && (
                <span className="text-xs font-sans font-normal text-text-muted ml-1">{NATIVE_UNIT}</span>
              )}
            </div>
          </div>
          <div className="well p-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="kpi-label">Gas Used</span>
              {gasUtilPct !== null && (
                <span className="font-mono text-[11px] text-quantum tabular-nums">
                  {gasUtilPct.toFixed(1)}%
                </span>
              )}
            </div>
            <div className="font-mono text-sm font-semibold text-text-primary tabular-nums truncate">
              {transaction.gasUsed ? formatBigGas(transaction.gasUsed) : '-'}
              {transaction.gasLimit && (
                <span className="text-text-muted font-normal text-xs">
                  {' '}/ {formatBigGas(transaction.gasLimit)}
                </span>
              )}
            </div>
            {gasUtilPct !== null && (
              <div className="meter-track mt-1.5">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-accent to-quantum"
                  style={{ width: `${Math.max(2, gasUtilPct)}%` }}
                />
              </div>
            )}
          </div>
          <div className="well p-3">
            <div className="kpi-label mb-1">Effective Gas Price</div>
            <div className="font-mono text-sm font-semibold text-text-primary tabular-nums truncate">
              {transaction.gasPrice
                ? (() => {
                    const [val, gUnit] = formatPlanckAdaptive(transaction.gasPrice);
                    return `${val} ${gUnit}`;
                  })()
                : '-'}
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6">
          <TransactionFlow transaction={transaction} />
          <DetailRow label="Transaction Hash" mono>
            <div className="flex items-start gap-2">
              <span>{isMobile ? `${transaction.hash.slice(0, 10)}...${transaction.hash.slice(-8)}` : transaction.hash}</span>
              <CopyButton value={transaction.hash} label="Copy hash" size="sm" />
            </div>
          </DetailRow>
          <DetailRow label="Status">
            <Badge variant={badgeVariant} dot>{effectiveStatus.text}</Badge>
            <span className="text-text-muted text-xs ml-2">{confirmationText}</span>
            {isReverted && (
              <p className="text-xs text-text-muted mt-2 max-w-prose">
                The EVM rolled this transaction back; any state changes it
                tried to make were not applied. Gas was still consumed by
                the partial execution (see Transaction Fee below).
              </p>
            )}
          </DetailRow>
          <DetailRow label="Block">
            {transaction.blockNumber ? (
              <Link
                href={`/block/${transaction.blockNumber}`}
                className="text-accent hover:text-accent-hover transition-colors font-mono"
              >
                #{transaction.blockNumber}
              </Link>
            ) : (
              <span className="text-text-secondary"><InterfaceText text="Pending" /></span>
            )}
          </DetailRow>
          <DetailRow label="Timestamp"><TimeDisplay timestamp={transaction.timestamp} /></DetailRow>
          <DetailRow label="Value">
            <span className="font-semibold text-accent">{formattedValue}</span>
            <span className="text-text-muted ml-1">{unit}</span>
          </DetailRow>
          <DetailRow label="Transaction Fee">
            <div>
              <span>{paidFees}</span>
              {paidFees !== 'Unavailable' && <span className="text-text-muted ml-1">{NATIVE_UNIT}</span>}
              {(() => {
                const usd = latestBlockQuery.data?.qrlUsdPrice;
                const qrlFee = parseFloat(paidFees);
                if (!usd || usd <= 0 || !Number.isFinite(qrlFee) || qrlFee <= 0) return null;
                return (
                  <span
                    className="text-text-muted text-xs ml-2"
                    data-fee-currency={fiat.currency}
                    title={`QRL market reference: ${fiat.format(usd, { maximumFractionDigits: 4 })}/QRL. Testnet Quanta has no market value.`}
                  >
                    ≈ {fiat.format(qrlFee * usd, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                  </span>
                );
              })()}
              {hasFeeBreakdown && (
                <div className="mt-2.5 well p-3 max-w-xl space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-mono">
                      <span className="w-2 h-2 rounded-full bg-accent" aria-hidden="true" />
                      <span className="text-text-muted">Base Fee Burned:</span>
                      <span className="text-text-primary font-medium">
                        {(() => {
                          const [v, u] = formatWeiCompact(transaction.baseFeeBurnedWei);
                          return `${v} ${u}`;
                        })()}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono">
                      <span className="w-2 h-2 rounded-full bg-quantum" aria-hidden="true" />
                      <span className="text-text-muted">Priority Tip:</span>
                      <span className="text-text-primary font-medium">
                        {(() => {
                          const [v, u] = formatWeiCompact(transaction.priorityTipWei);
                          return `${v} ${u}`;
                        })()}
                      </span>
                    </span>
                  </div>
                  <div className="meter-track flex">
                    <div
                      className="h-full bg-accent"
                      style={{ width: `${burnedPct}%` }}
                      title={`Base fee burned: ${burnedPct.toFixed(1)}%`}
                    />
                    <div
                      className="h-full bg-quantum"
                      style={{ width: `${Math.max(0, 100 - burnedPct)}%` }}
                      title={`Priority tip: ${(100 - burnedPct).toFixed(1)}%`}
                    />
                  </div>
                </div>
              )}
            </div>
          </DetailRow>
          {(transaction.maxFeePerGas || transaction.maxPriorityFeePerGas) && (
            <DetailRow label="Gas Fee Caps">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                {transaction.maxFeePerGas && (
                  <span className="chip">
                    <span className="text-text-muted">Max Fee:</span>
                    <span className="text-text-primary">
                      {formatPlanckAdaptive(transaction.maxFeePerGas).join(' ')}
                    </span>
                  </span>
                )}
                {transaction.maxPriorityFeePerGas && (
                  <span className="chip">
                    <span className="text-text-muted">Max Priority:</span>
                    <span className="text-text-primary">
                      {formatPlanckAdaptive(transaction.maxPriorityFeePerGas).join(' ')}
                    </span>
                  </span>
                )}
              </div>
            </DetailRow>
          )}
          {transaction.descriptor && (
            <DetailRow label="Signature Descriptor" mono>
              <span className="chip font-mono text-xs text-text-primary">{transaction.descriptor}</span>
            </DetailRow>
          )}
        </div>
      </section>

      {/* EIP-2930 Access List Section */}
      {transaction.accessList && transaction.accessList.length > 0 && (
        <section aria-labelledby="access-list-heading" className="card overflow-hidden mb-6">
          <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 id="access-list-heading" className="text-[15px] font-display font-semibold text-text-primary">
                Access List
              </h2>
              <Badge variant="info">{transaction.accessList.length} address{transaction.accessList.length === 1 ? '' : 'es'}</Badge>
            </div>
          </div>
          <PreferenceDetails key={`${transaction.hash}-access-list`} className="group">
            <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden flex items-center gap-2 px-4 sm:px-6 py-3 hover:bg-surface-2 transition-colors text-sm text-text-secondary">
              <svg
                className="w-4 h-4 text-text-secondary group-hover:text-accent group-open:rotate-90 transition-transform duration-150"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
                aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>
              <span>Inspect warmed addresses and storage keys</span>
            </summary>
            <div className="px-4 sm:px-6 py-4 border-t border-border space-y-3">
              {transaction.accessList.map((entry, idx) => (
                <div key={`${entry.address}-${idx}`} className="well p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <Link
                      href={`/address/${entry.address}`}
                      className="text-accent hover:text-accent-hover font-mono text-xs break-all"
                    >
                      <AddressFingerprint address={entry.address} />
                    </Link>
                    <Badge variant="neutral">
                      {entry.storageKeys.length} slot{entry.storageKeys.length === 1 ? '' : 's'}
                    </Badge>
                  </div>
                  {entry.storageKeys.length > 0 && (
                    <div className="space-y-1 pl-2 border-l border-border">
                      {entry.storageKeys.map((slotKey, si) => (
                        <div key={si} className="font-mono text-[11px] text-text-secondary break-all">
                          [{si}] {slotKey}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </PreferenceDetails>
        </section>
      )}

      {/* Contract Creation Section */}
      {transaction.contractCreated && (() => {
        const cc = transaction.contractCreated;
        const ccStandard = cc.tokenStandard;
        // ERC-1155 contracts often leave name()/symbol() unimplemented, the
        // standard requires neither. Fall back to a placeholder rather than
        // hiding the row, since the badge already tells the user it's a
        // token contract.
        const tokenLabel = cc.name
          ? `${cc.name}${cc.symbol && cc.symbol !== cc.name ? ` (${cc.symbol})` : ''}`
          : cc.symbol
            ? `(${cc.symbol})`
            : 'Unnamed Collection';
        return (
        <section aria-labelledby="contract-created-heading" className="card overflow-hidden mb-6">
          <div className="px-4 sm:px-6 py-4 border-b border-border">
            <div className="flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5 text-success" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <h2 id="contract-created-heading" className="text-[15px] font-semibold text-success">Contract Created</h2>
              {cc.isToken && (
                <Badge variant={ccStandard === 'ERC-721' || ccStandard === 'ERC-1155' ? 'warning' : 'brand'}>
                  {qrcBadgeText(ccStandard)}<InterfaceText text="Token" /></Badge>
              )}
            </div>
          </div>
          <div className="p-4 sm:p-6">
            <DetailRow label="Contract Address" mono>
              <Link
                href={`/address/${cc.address}`}
                className="text-accent hover:text-accent-hover transition-colors break-all"
              >
                <AddressFingerprint address={cc.address} />
              </Link>
            </DetailRow>
            {cc.isToken && (
              <DetailRow label="Token">
                <span className="font-medium text-text-primary">{tokenLabel}</span>
              </DetailRow>
            )}
          </div>
        </section>
        );
      })()}

      {/* Token Transfer Section(s). A single tx can emit several Transfer
          events (DEX swaps, ERC-1155 TransferBatch fan-out), each persisted
          as its own row, so we render one card per row. */}
      {hiddenTransfers > 0 && <p className="mb-4 text-sm text-text-muted">
        {hiddenTransfers} zero-quantity token transfer{hiddenTransfers === 1 ? '' : 's'} hidden.
        {' '}<button type="button" className="text-accent hover:underline" onClick={() => updatePreferences({ hideZeroTokenTransfers: false })}><InterfaceText text="Show zero transfers" /></button>
      </p>}
      {tokenTransfers.length > 0 &&
        tokenTransfers.map((tt, idx) => {
          const standard = tt.tokenStandard;
          const headerLabel =
            standard === 'ERC-721' ? 'NFT Transfer'
            : standard === 'ERC-1155' ? 'Multi-Token Transfer'
            : 'Token Transfer';
          const isNFT = standard === 'ERC-721' || standard === 'ERC-1155';
          const rowKey = tt.logIndex || `${tt.contractAddress}-${idx}`;
          const tokenLabel = tt.tokenName || tt.tokenSymbol;
          return (
        <section
          key={rowKey}
          aria-labelledby={`token-transfer-${rowKey}-heading`}
          className="card overflow-hidden mb-6"
        >
          <div className="px-4 sm:px-6 py-4 border-b border-border">
            <div className="flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5 text-accent" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
              </svg>
              <h2 id={`token-transfer-${rowKey}-heading`} className="text-[15px] font-display font-semibold text-text-primary">{headerLabel}</h2>
              <Badge variant={isNFT ? 'warning' : 'brand'}>{qrcBadgeText(standard)}</Badge>
            </div>
          </div>
          <div className="p-4 sm:p-6">
            <DetailRow label={standard === 'ERC-721' ? 'Collection' : standard === 'ERC-1155' ? 'Collection' : 'Token'}>
              <Link
                href={`/address/${tt.contractAddress}`}
                className="text-accent hover:text-accent-hover font-medium transition-colors"
              >
                {tokenLabel ? (
                  <>
                    {tokenLabel}
                    {tt.tokenName && tt.tokenSymbol && tt.tokenSymbol !== tt.tokenName
                      ? ` (${tt.tokenSymbol})`
                      : ''}
                  </>
                ) : (
                  <AddressFingerprint address={tt.contractAddress} />
                )}
              </Link>
            </DetailRow>
            {tt.tokenID && (
              <DetailRow label="Token ID" mono>
                <span className="font-semibold text-text-primary">#{tt.tokenID}</span>
              </DetailRow>
            )}
            {standard !== 'ERC-721' && (
              <DetailRow label="Amount">
                <span className="font-semibold text-text-primary">
                  {standard === 'ERC-1155'
                    ? formatErc1155Amount(tt.amount)
                    : formatTokenAmount(tt.amount, tt.tokenDecimals)}
                </span>
                {tt.tokenSymbol && (
                  <span className="text-accent ml-2 text-sm">{tt.tokenSymbol}</span>
                )}
              </DetailRow>
            )}
            <DetailRow label="From" mono>
              {isZeroAddress(tt.from) ? (
                <div className="flex items-center gap-2">
                  <Badge variant="success">Mint</Badge>
                  <span className="text-sm text-text-secondary">
                    via{' '}
                    <Link
                      href={`/address/${tt.contractAddress}`}
                      className="text-accent hover:text-accent-hover transition-colors"
                    >
                      {tt.tokenName || 'Contract'}
                    </Link>
                  </span>
                </div>
              ) : (
                <Link
                  href={`/address/${tt.from}`}
                  className="text-text-primary hover:text-accent transition-colors break-all"
                >
                  <AddressFingerprint address={tt.from} />
                </Link>
              )}
            </DetailRow>
            <DetailRow label="To" mono>
              {isZeroAddress(tt.to) ? (
                <Badge variant="error">Burn</Badge>
              ) : (
                <Link
                  href={`/address/${tt.to}`}
                  className="text-text-primary hover:text-accent transition-colors break-all"
                >
                  <AddressFingerprint address={tt.to} />
                </Link>
              )}
            </DetailRow>
          </div>
        </section>
          );
        })}

      {/* Event Logs Panel. Decodes the five well-known token signatures
          (Transfer / TransferSingle / TransferBatch / Approval /
          ApprovalForAll) inline; everything else falls back to topics +
          data so users can copy them into a decoder. */}
      {transaction.logs && transaction.logs.length > 0 && (
        <section aria-labelledby="event-logs-heading" className="card overflow-hidden mb-6">
          <div className="px-4 sm:px-6 py-4 border-b border-border">
            <div className="flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5 text-accent" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
              </svg>
              <h2 id="event-logs-heading" className="text-[15px] font-display font-semibold text-text-primary">Event Logs</h2>
              <Badge variant="neutral">{transaction.logs.length}</Badge>
            </div>
          </div>
          <div className="p-4 sm:p-6 space-y-4">
            {transaction.logs.map((logEntry) => {
              // Pass the per-log ABI (when the emitting contract is verified)
              // so the decoder can fall through from the five known
              // signatures to a full ABI-driven decode.
              const decoded = decodeEventLog(
                logEntry.topics,
                logEntry.data,
                trustedContractMetadataABI(logEntry.contract)
              );
              const idxLabel = (() => { try { return parseInt(logEntry.logIndex || '0x0', 16).toString(); } catch { return logEntry.logIndex; } })();
              const decodedViaAbi = !!decoded && !decoded.standard;
              return (
                <div key={`${logEntry.address}-${logEntry.logIndex}`} className="rounded-lg bg-background/60 border border-border p-3 sm:p-4">
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <Badge variant="neutral">#{idxLabel}</Badge>
                    {decoded ? (
                      <>
                        <Badge variant={decoded.standard === 'ERC-721' || decoded.standard === 'ERC-1155' ? 'warning' : decoded.standard ? 'brand' : 'info'}>
                          {decoded.name}
                        </Badge>
                        {decoded.standard && (
                          <span className="text-xs text-text-muted font-mono">{decoded.standard}</span>
                        )}
                        {decodedViaAbi && logEntry.contract?.contractName && (
                          <span className="text-xs text-text-muted font-mono">via {logEntry.contract.contractName}</span>
                        )}
                      </>
                    ) : (
                      <Badge variant="neutral">Raw</Badge>
                    )}
                    <Link
                      href={`/address/${logEntry.address}`}
                      className="text-accent hover:text-accent-hover transition-colors break-all text-xs font-mono"
                    >
                      <AddressFingerprint address={logEntry.address} />
                    </Link>
                  </div>
                  <ContractMetadataProvenanceNotice contract={logEntry.contract} />
                  {decoded ? (
                    <>
                      <p className="text-xs text-text-muted font-mono mb-2">{decoded.signature}</p>
                      <div className="space-y-1">
                        {decoded.args.map((arg) => (
                          <div key={arg.label} className="text-xs flex flex-wrap items-start gap-2">
                            <span className="text-text-secondary font-mono min-w-[80px]">{arg.label}:</span>
                            {arg.type === 'address' && arg.value ? (
                              <Link
                                href={`/address/${arg.value}`}
                                className="text-text-primary hover:text-accent transition-colors break-all font-mono"
                              >
                                <AddressFingerprint address={arg.value} />
                              </Link>
                            ) : arg.type === 'bool' ? (
                              <Badge variant={arg.value === 'true' ? 'success' : 'error'}>{arg.value}</Badge>
                            ) : arg.type === 'uint256' ? (
                              <span className="text-text-primary font-mono break-all">
                                {(() => { try { return BigInt(arg.value || '0').toLocaleString('en-US'); } catch { return arg.value || ''; } })()}
                              </span>
                            ) : arg.type === 'uint256[]' ? (
                              <span className="text-text-primary font-mono break-all">
                                {arg.values && arg.values.length > 0
                                  ? arg.values.map((v) => {
                                      try { return BigInt(v).toLocaleString('en-US'); } catch { return v; }
                                    }).join(', ')
                                  : '[]'}
                              </span>
                            ) : arg.type === 'string' ? (
                              <span className="text-text-primary break-all">{arg.value}</span>
                            ) : (
                              // 'raw' or unknown; surface the slot so it's at
                              // least copy-pasteable into another decoder.
                              <span className="text-text-primary font-mono break-all">{arg.value}</span>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="text-xs space-y-1">
                      <div>
                        <span className="text-text-secondary font-mono">topics:</span>
                        <div className="ml-2 mt-1 space-y-0.5">
                          {logEntry.topics.map((t, ti) => (
                            <div key={ti} className="text-text-primary font-mono break-all">[{ti}] {t}</div>
                          ))}
                        </div>
                      </div>
                      {logEntry.data && logEntry.data !== '0x' && (
                        <div>
                          <span className="text-text-secondary font-mono">data:</span>
                          <p className="ml-2 mt-1 text-text-primary font-mono break-all">{logEntry.data}</p>
                        </div>
                      )}
                      {/* The decoder fell through to raw because the emitting
                          contract isn't verified (or has no contractCode row
                          at all). Surface a CTA so users hit a path of
                          action instead of a wall of hex. */}
                      {(!logEntry.contract || !logEntry.contract.verified) && (
                        <p className="mt-2 text-[11px] text-text-muted">
                          <Link
                            href={`/verify-contract?address=${logEntry.address}`}
                            className="text-accent hover:text-accent-hover hover:underline"
                          >
                            Verify this contract
                          </Link>
                          {' '}to see decoded event names and labelled arguments here.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Internal Transactions panel. The syncer records each EVM
          sub-frame (CALL / DELEGATECALL / STATICCALL) the tx triggered
          under `internalTransactionByAddress` keyed by parent tx hash.
          Most simple txs have none; complex contract calls fan out. */}
      {transaction.internalTransactions && transaction.internalTransactions.length > 0 && (
        <section aria-labelledby="internal-tx-heading" className="card overflow-hidden mb-6">
          <div className="px-4 sm:px-6 py-4 border-b border-border">
            <div className="flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5 text-accent" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 17.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
              </svg>
              <h2 id="internal-tx-heading" className="text-[15px] font-display font-semibold text-text-primary"><InterfaceText text="Internal Transactions" /></h2>
              <Badge variant="neutral">{transaction.internalTransactions.length}</Badge>
            </div>
          </div>
          <div className="p-4 sm:p-6 space-y-3">
            {transaction.internalTransactions.map((itx, i) => {
              const depth = itx.traceAddress.length;
              const path = itx.traceAddress.length > 0
                ? itx.traceAddress.join(',')
                : 'root';
              return (
                <div
                  key={`${path}-${i}`}
                  className="rounded-lg bg-background/60 border border-border p-3 sm:p-4"
                  style={{ marginLeft: depth > 0 ? `${Math.min(depth, 4) * 12}px` : 0 }}
                >
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <Badge variant="neutral">{path}</Badge>
                    {itx.callType && (
                      <Badge variant={itx.callType === 'DELEGATECALL' || itx.callType === 'STATICCALL' ? 'info' : 'brand'}>
                        {itx.callType}
                      </Badge>
                    )}
                    {(() => {
                      const weiVal = parseBigIntQuantity(itx.valueWei);
                      if (weiVal !== null && weiVal > BigInt(0)) {
                        return (
                          <Badge variant="warning">
                            {formatWeiToQuanta(weiVal, 6)} {NATIVE_UNIT}
                          </Badge>
                        );
                      }
                      if (itx.value > 0) {
                        return <Badge variant="warning">{itx.value} {NATIVE_UNIT}</Badge>;
                      }
                      return null;
                    })()}
                  </div>
                  <div className="space-y-1 text-xs">
                    {itx.from && (
                      <div className="flex flex-wrap items-start gap-2">
                        <span className="text-text-secondary font-mono min-w-[60px]">from:</span>
                        <Link href={`/address/${itx.from}`} className="text-text-primary hover:text-accent transition-colors break-all font-mono">
                          <AddressFingerprint address={itx.from} />
                        </Link>
                      </div>
                    )}
                    {itx.to && (
                      <div className="flex flex-wrap items-start gap-2">
                        <span className="text-text-secondary font-mono min-w-[60px]">to:</span>
                        <Link href={`/address/${itx.to}`} className="text-accent hover:text-accent-hover transition-colors break-all font-mono">
                          <AddressFingerprint address={itx.to} />
                        </Link>
                      </div>
                    )}
                    {itx.input && itx.input !== '0x' && itx.input !== '0x0' && (
                      <div className="flex flex-wrap items-start gap-2">
                        <span className="text-text-secondary font-mono min-w-[60px]">input:</span>
                        <span className="text-text-secondary font-mono break-all">
                          {itx.input.length > 18 ? `${itx.input.slice(0, 18)}…` : itx.input}
                        </span>
                      </div>
                    )}
                    {itx.gasUsed && itx.gasUsed !== '0x0' && (
                      <div className="flex flex-wrap items-start gap-2">
                        <span className="text-text-secondary font-mono min-w-[60px]">gasUsed:</span>
                        <span className="text-text-secondary font-mono">
                          {(() => { try { return BigInt(itx.gasUsed).toLocaleString('en-US'); } catch { return itx.gasUsed; } })()}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Input Data Card. Decode in three tiers:
          1. Known ERC token selectors via decodeTokenTransferInput (renders
             with the standard-tagged badge from the original UI).
          2. Target contract ABI via decodeContractCall (verified contracts
             only); renders method name + labelled args, same scheme as
             the Event Logs panel for ABI-decoded events.
          3. Raw calldata fallback so users can copy it into any decoder. */}
      {transaction.input && transaction.input !== '0x' && (() => {
        const decodedInput = decodeTokenTransferInput(transaction.input);
        const targetABI = trustedContractMetadataABI(transaction.targetContract);
        const decodedCall = !decodedInput
          ? decodeContractCall(transaction.input, targetABI)
          : null;
        return (
          <section aria-labelledby="input-data-heading" className="card overflow-hidden mb-6">
            <div className="px-4 sm:px-6 py-4 border-b border-border">
              <div className="flex items-center gap-2">
                <h2 id="input-data-heading" className="text-[15px] font-display font-semibold text-text-primary"><InterfaceText text="Input Data" /></h2>
                {decodedInput && (
                  <Badge variant={decodedInput.standard === 'ERC-20' ? 'brand' : 'warning'}>
                    {decodedInput.methodName}
                  </Badge>
                )}
                {decodedCall && (
                  <>
                    <Badge variant="info">{decodedCall.name}</Badge>
                    {transaction.targetContract?.contractName && (
                      <span className="text-xs text-text-muted font-mono">via {transaction.targetContract.contractName}</span>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="px-4 sm:px-6 pt-3">
              <ContractMetadataProvenanceNotice contract={transaction.targetContract} />
            </div>
            {/* Whole body of the card is a native <details> disclosure
                so the only visible row when collapsed is the toggle
                row directly under the header - no empty padded body
                creating dead space, no stray divider hanging above
                the toggle. Decoded args, raw hex, and the verify
                nudge all live inside the expanded region. Order
                preserved: decoded view (if any) renders first, raw
                hex below, matching the "default to decoded when
                verified" intent. */}
            <PreferenceDetails key={transaction.hash} className="group">
              <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden flex items-center gap-2 px-4 sm:px-6 py-3 hover:bg-surface-2 transition-colors">
                {/* Heroicons-style chevron-right; rotates 90° to point
                    down when the disclosure is open. currentColor so
                    the surrounding text-text-secondary / group-hover accent
                    apply. */}
                <svg
                  className="w-4 h-4 text-text-secondary group-hover:text-accent group-open:rotate-90 transition-transform duration-150"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2}
                  stroke="currentColor"
                  aria-hidden="true"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                </svg>
                <span className="text-sm text-text-secondary group-hover:text-text-primary">More Details</span>
                <span className="text-xs text-text-muted">
                  ({transaction.input.length.toLocaleString('en-US')} chars)
                </span>
              </summary>
              <div className="px-4 sm:px-6 py-4 border-t border-border">
                {decodedInput && (
                  <p className="text-xs text-text-muted font-mono mb-2">
                    {decodedInput.standard} · {decodedInput.methodName}
                  </p>
                )}
                {decodedCall && (
                  <>
                    <p className="text-xs text-text-muted font-mono mb-2">{decodedCall.signature}</p>
                    <div className="space-y-1 mb-3">
                      {decodedCall.args.map((arg) => (
                        <div key={arg.label} className="text-xs flex flex-wrap items-start gap-2">
                          <span className="text-text-secondary font-mono min-w-[80px]">{arg.label}:</span>
                          {arg.type === 'address' && arg.value ? (
                            <Link
                              href={`/address/${arg.value}`}
                              className="text-text-primary hover:text-accent transition-colors break-all font-mono"
                            >
                              <AddressFingerprint address={arg.value} />
                            </Link>
                          ) : arg.type === 'bool' ? (
                            <Badge variant={arg.value === 'true' ? 'success' : 'error'}>{arg.value}</Badge>
                          ) : arg.type === 'uint256' ? (
                            <span className="text-text-primary font-mono break-all">
                              {(() => { try { return BigInt(arg.value || '0').toLocaleString('en-US'); } catch { return arg.value || ''; } })()}
                            </span>
                          ) : arg.type === 'uint256[]' ? (
                            <span className="text-text-primary font-mono break-all">
                              {arg.values && arg.values.length > 0
                                ? arg.values.map((v) => { try { return BigInt(v).toLocaleString('en-US'); } catch { return v; } }).join(', ')
                                : '[]'}
                            </span>
                          ) : arg.type === 'string' ? (
                            <span className="text-text-primary break-all">{arg.value}</span>
                          ) : (
                            <span className="text-text-primary font-mono break-all">{arg.value}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                )}
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] text-text-muted uppercase tracking-wide">
                    Raw input data (hex)
                  </span>
                  <CopyButton value={transaction.input} label="Copy raw input" size="sm" />
                </div>
                <p className="font-mono text-text-secondary break-all text-xs leading-relaxed">
                  {transaction.input}
                </p>
                {/* Neither the well-known-token-selector decoder nor
                    the ABI decoder produced a hit. If the target has
                    a contractCode row but isn't verified, nudge users
                    toward verification so future hits to this tx
                    show a labelled method instead of raw hex. */}
                {!decodedInput && !decodedCall && transaction.to && transaction.targetContract && !transaction.targetContract.verified && (
                  <p className="mt-3 text-[11px] text-text-muted">
                    <Link
                      href={`/verify-contract?address=${transaction.to}`}
                      className="text-accent hover:text-accent-hover hover:underline"
                    >
                      Verify this contract
                    </Link>
                    {' '}to see the method name + labelled arguments instead of raw calldata.
                  </p>
                )}
              </div>
            </PreferenceDetails>
          </section>
        );
      })()}
    </main>
  );
}
