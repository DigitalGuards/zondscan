'use client';
import InterfaceText from '../../components/InterfaceText';

import TimeDisplay from '../../components/TimeDisplay';
import AddressText from '../../components/AddressText';
import PreferenceDetails from '../../components/PreferenceDetails';

import axios from 'axios';
import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import config from '../../../config';
import Link from 'next/link';
import {
  formatAmount,
  truncateHash,
  formatPlanckAdaptive,
  formatNumberWithCommas,
  hexToBigInt,
  hexToNumber,
  NATIVE_UNIT,
} from '../../lib/helpers';
import { slotAtTimestamp } from '../../lib/chainTiming';
import { useChainTiming } from '../../lib/useChainTiming';
import { isArray, isRecord } from '../../lib/guards';
import {
  formatShorToQuanta,
  formatWeiCompact,
  isBeaconBlockTelemetry,
  parseBlockWithdrawals,
  sumBigIntStrings,
  type BeaconBlockTelemetry,
} from '../../lib/explorerTelemetry';
import Breadcrumbs from '../../components/Breadcrumbs';
import DetailRow from '../../components/DetailRow';
import CopyButton from '../../components/CopyButton';
import EmptyState from '../../components/EmptyState';
import Badge from '../../components/Badge';

// Same threshold the tx page uses for confirmations: past this depth a
// block is effectively final and we stop polling to bound load.
const TERMINAL_CONFIRMATIONS = 24;

function BackToBlocksLink(): JSX.Element | null {
  const searchParams = useSearchParams();
  const fromBlocks = searchParams.get('from') === 'blocks';
  const returnPage = searchParams.get('page') || '1';

  if (!fromBlocks) return null;

  return (
    <Link
      href={`/blocks/${returnPage}`}
      className="inline-flex items-center text-text-secondary hover:text-accent mb-4 md:mb-6"
    >
      <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
      Back to Blocks
    </Link>
  );
}

type Block = {
  baseFeePerGas: string;
  baseFeeBurnedWei?: string;
  priorityTipsWei?: string;
  gasLimit: string;
  gasUsed: string;
  hash: string;
  number: string;
  parentHash: string;
  receiptsRoot: string;
  stateRoot: string;
  timestamp: string;
  transactions: Array<{
    hash: string;
    from: string;
    to: string;
    value: string;
    status?: string;
    revertReason?: string;
  }>;
  transactionsRoot: string;
  extraData: string;
  logsBloom: string;
  miner: string;
  size: string;
  prevRandao: string;
  withdrawals: unknown[];
  withdrawalsRoot: string;
};

type TxActivitySummary = { tokenTransfers: number; internalCalls: number };

function readString(record: Record<string, unknown>, key: string, fallback = ''): string {
  const val = record[key];
  return typeof val === 'string' && val.length > 0 ? val : fallback;
}

function parseBlockTransactions(value: unknown): Block['transactions'] {
  if (!isArray(value)) return [];
  const rows: Block['transactions'] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    rows.push({
      hash: readString(item, 'hash'),
      from: readString(item, 'from'),
      to: readString(item, 'to'),
      value: readString(item, 'value', '0x0'),
      status: typeof item.status === 'string' ? item.status : undefined,
      revertReason: typeof item.revertReason === 'string' ? item.revertReason : undefined,
    });
  }
  return rows;
}

function parseTxActivityMap(value: unknown): Record<string, TxActivitySummary | undefined> {
  if (!isRecord(value)) return {};
  const result: Record<string, TxActivitySummary | undefined> = {};
  for (const [txHash, entry] of Object.entries(value)) {
    if (!isRecord(entry)) continue;
    const tokenTransfers = typeof entry.tokenTransfers === 'number' ? entry.tokenTransfers : 0;
    const internalCalls = typeof entry.internalCalls === 'number' ? entry.internalCalls : 0;
    result[txHash] = { tokenTransfers, internalCalls };
  }
  return result;
}

interface BlockDetailClientProps {
  blockNumber: string;
}

export default function BlockDetailClient({ blockNumber }: BlockDetailClientProps): JSX.Element {
  // Reject obviously-bad inputs before hitting the API: negative numbers,
  // non-integers, NaN, and absurdly long hex strings would all just earn
  // a 400 from the backend. Catching them here keeps the URL bar honest
  // and skips the network round-trip + console noise.
  const isValidBlockId = ((): boolean => {
    if (!blockNumber) return false;
    if (blockNumber.startsWith('0x')) return /^0x[0-9a-fA-F]{1,16}$/.test(blockNumber);
    const n = parseInt(blockNumber, 10);
    return Number.isFinite(n) && n >= 0 && String(n) === blockNumber;
  })();

  const [blockData, setBlockData] = useState<Block | null>(null);
  // Per-tx activity counts surfaced alongside the block payload by the
  // backend; an empty/absent map means no row had token-transfer or
  // internal-call activity and the columns render dashes.
  const [txActivity, setTxActivity] = useState<
    Record<string, TxActivitySummary | undefined>
  >({});
  // Initialise loading/notFound from the validity check so the invalid-id
  // path doesn't need to write state inside a useEffect (set-state-in-effect
  // rule). React's "adjusting state on prop change" pattern below resyncs
  // when the user navigates between blocks.
  const [loading, setLoading] = useState<boolean>(isValidBlockId);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState<boolean>(!isValidBlockId);
  const [prevBlock, setPrevBlock] = useState<string>(blockNumber);
  if (prevBlock !== blockNumber) {
    setPrevBlock(blockNumber);
    setBlockData(null);
    setError(null);
    setLoading(isValidBlockId);
    setNotFound(!isValidBlockId);
  }

  const blockNum = parseInt(blockNumber);
  const { data: chainTiming } = useChainTiming();

  // Live confirmations (= currentLatest - thisBlock). Polled via the
  // shared /latestblock endpoint (5s server cache). Stops at
  // TERMINAL_CONFIRMATIONS to bound load on long-lived tabs.
  const latestBlockQuery = useQuery<{ blockNumber: number }>({
    queryKey: ['latestblock'],
    queryFn: async () => {
      const r = await axios.get<unknown>(`${config.handlerUrl}/latestblock`);
      const blockNumVal =
        isRecord(r.data) && typeof r.data.blockNumber === 'number' ? r.data.blockNumber : 0;
      return { blockNumber: blockNumVal };
    },
    enabled: Number.isFinite(blockNum) && blockNum >= 0,
    refetchInterval: (q) => {
      const latest = q.state.data?.blockNumber ?? 0;
      const depth = latest > 0 ? Math.max(0, latest - blockNum) : 0;
      return depth >= 0 && depth < TERMINAL_CONFIRMATIONS ? 5000 : false;
    },
    refetchIntervalInBackground: false,
  });
  const liveConfirmations = (() => {
    const latest = latestBlockQuery.data?.blockNumber;
    if (!Number.isFinite(blockNum) || !latest) return null;
    return Math.max(0, latest - blockNum);
  })();

  const blockTimestampSec = blockData
    ? typeof blockData.timestamp === 'string' && blockData.timestamp.startsWith('0x')
      ? parseInt(blockData.timestamp, 16)
      : parseInt(blockData.timestamp, 10)
    : Number.NaN;
  const beaconSlot = Number.isSafeInteger(blockTimestampSec)
    ? slotAtTimestamp(blockTimestampSec, chainTiming ?? null)
    : null;

  const slotTelemetryQuery = useQuery<BeaconBlockTelemetry | null>({
    queryKey: ['beacon-slot-telemetry', beaconSlot],
    queryFn: async () => {
      if (beaconSlot === null) return null;
      try {
        const res = await axios.get<unknown>(`${config.handlerUrl}/beacon/slot/${beaconSlot}/telemetry`);
        return isBeaconBlockTelemetry(res.data) ? res.data : null;
      } catch {
        return null;
      }
    },
    enabled: beaconSlot !== null,
    retry: false,
  });
  const slotTelemetry = slotTelemetryQuery.data ?? null;

  useEffect(() => {
    if (!isValidBlockId) return;
    const fetchBlock = async (): Promise<void> => {
      try {
        setLoading(true);
        const response = await axios.get<unknown>(`${config.handlerUrl}/block/${blockNumber}`);
        const rawData = isRecord(response.data) ? response.data : null;
        const rawBlockWrap = rawData && isRecord(rawData.block) ? rawData.block : null;
        const blockRecord = rawBlockWrap && isRecord(rawBlockWrap.result) ? rawBlockWrap.result : null;
        if (!blockRecord) throw new Error('Invalid block data received');

        setBlockData({
          baseFeePerGas: readString(blockRecord, 'baseFeePerGas', '0x0'),
          baseFeeBurnedWei:
            typeof blockRecord.baseFeeBurnedWei === 'string'
              ? blockRecord.baseFeeBurnedWei
              : undefined,
          priorityTipsWei:
            typeof blockRecord.priorityTipsWei === 'string'
              ? blockRecord.priorityTipsWei
              : undefined,
          gasLimit: readString(blockRecord, 'gasLimit', '0x0'),
          gasUsed: readString(blockRecord, 'gasUsed', '0x0'),
          hash: readString(blockRecord, 'hash'),
          number: readString(blockRecord, 'number', '0x0'),
          parentHash: readString(blockRecord, 'parentHash'),
          receiptsRoot: readString(blockRecord, 'receiptsRoot'),
          stateRoot: readString(blockRecord, 'stateRoot'),
          timestamp: readString(blockRecord, 'timestamp', '0x0'),
          transactions: parseBlockTransactions(blockRecord.transactions),
          transactionsRoot: readString(blockRecord, 'transactionsRoot'),
          extraData: readString(blockRecord, 'extraData'),
          logsBloom: readString(blockRecord, 'logsBloom'),
          miner: readString(blockRecord, 'miner'),
          size: readString(blockRecord, 'size', '0x0'),
          prevRandao: readString(blockRecord, 'prevRandao'),
          withdrawals: isArray(blockRecord.withdrawals) ? blockRecord.withdrawals : [],
          withdrawalsRoot: readString(blockRecord, 'withdrawalsRoot'),
        });
        // txActivity is keyed by parent tx hash, payload {tokenTransfers,
        // internalCalls}. Treat absent as empty so the consumer doesn't
        // need to null-check on every cell.
        setTxActivity(parseTxActivityMap(rawData?.txActivity));
        setError(null);
        setNotFound(false);
      } catch (err) {
        // A 404 just means the block hasn't been synced yet (or doesn't
        // exist). Treat that as an informational state, not a console
        // error, Next.js dev mode promotes console.error to a red
        // overlay which makes a benign "future block" feel like a bug.
        if (
          axios.isAxiosError(err) &&
          (err.response?.status === 404 || err.response?.status === 400)
        ) {
          // 404 → block hasn't been synced; 400 → unparseable block id
          // (we'd usually have caught it in `isValidBlockId` above, but
          // the backend's parser may reject some edge cases we don't).
          setNotFound(true);
          setError(null);
        } else {
          console.error('Error fetching block:', err);
          setError('Failed to load block details');
          setNotFound(false);
        }
      } finally {
        setLoading(false);
      }
    };

    if (blockNumber) void fetchBlock();
  }, [blockNumber, isValidBlockId]);

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[400px]">
        <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-accent"></div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="py-4 sm:py-6 lg:py-8">
        <div className="card p-6">
          <p className="font-semibold text-accent mb-1">
            Block #{Number.isFinite(blockNum) ? blockNum.toLocaleString() : blockNumber} not found
          </p>
          <p className="text-sm text-text-secondary">
            This block hasn&apos;t been produced (or synced) yet. Check back in a few seconds, or{' '}
            <Link href="/blocks/1" className="text-accent hover:underline">
              browse recent blocks
            </Link>
            .
          </p>
        </div>
      </div>
    );
  }

  if (error || !blockData) {
    return (
      <div className="py-4 sm:py-6 lg:py-8">
        <div className="bg-red-900/50 border border-red-500 text-red-200 px-4 py-3 rounded-xl">
          <p className="font-bold">Error:</p>
          <p className="text-sm">{error || 'Block not found'}</p>
        </div>
      </div>
    );
  }

  const tsNum =
    typeof blockData.timestamp === 'string' && blockData.timestamp.startsWith('0x')
      ? parseInt(blockData.timestamp, 16)
      : parseInt(blockData.timestamp);

  const gasUsedBig = hexToBigInt(blockData.gasUsed);
  const gasLimitBig = hexToBigInt(blockData.gasLimit);
  const gasUtilPct =
    gasLimitBig > BigInt(0)
      ? Math.min(100, Number((gasUsedBig * BigInt(1000)) / gasLimitBig) / 10)
      : 0;
  const blockWithdrawals = parseBlockWithdrawals(blockData.withdrawals);
  const totalWithdrawalsShor = sumBigIntStrings(blockWithdrawals.map((w) => w.amount));
  const [baseFeeVal, baseFeeUnit] = formatPlanckAdaptive(blockData.baseFeePerGas);
  const [burnedVal, burnedUnit] = formatWeiCompact(blockData.baseFeeBurnedWei);
  const [tipsVal, tipsUnit] = formatWeiCompact(blockData.priorityTipsWei);
  const syncPct =
    slotTelemetry && slotTelemetry.syncCommitteeSize > 0
      ? Math.min(
          100,
          (slotTelemetry.syncParticipationCount / slotTelemetry.syncCommitteeSize) * 100
        )
      : null;

  return (
    <main className="py-4 sm:py-6 lg:py-8" aria-labelledby="block-heading">
      <Breadcrumbs
        items={[
          { label: 'Blocks', translateLabel: true, href: '/blocks/1' },
          { label: `Block #${blockNumber}` },
        ]}
      />

      <Suspense>
        <BackToBlocksLink />
      </Suspense>

      {/* Block Details Card */}
      <section aria-labelledby="block-heading" className="card overflow-hidden mb-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6 border-b border-border">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-accent/10 border border-accent/20 text-accent">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.5}
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"
                />
              </svg>
            </div>
            <h1 id="block-heading" className="section-title">
              Block #{formatNumberWithCommas(hexToNumber(blockData.number).toString())}
            </h1>
            {blockNum === 0 && <Badge variant="brand">Genesis</Badge>}
            {liveConfirmations !== null && (
              <Badge
                variant={
                  liveConfirmations === 0
                    ? 'quantum'
                    : liveConfirmations >= TERMINAL_CONFIRMATIONS
                      ? 'success'
                      : 'neutral'
                }
                dot
              >
                {liveConfirmations === 0
                  ? 'Latest'
                  : `${liveConfirmations.toLocaleString()} confirmation${liveConfirmations === 1 ? '' : 's'}`}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            {blockNum > 0 && (
              <Link
                href={`/block/${blockNum - 1}`}
                aria-label="Previous block"
                className="px-3 py-1.5 rounded-lg bg-surface-2 border border-border text-text-secondary text-sm hover:border-accent hover:text-text-primary transition-colors"
              >
                &larr;
              </Link>
            )}
            <Link
              href={`/block/${blockNum + 1}`}
              aria-label="Next block"
              className="px-3 py-1.5 rounded-lg bg-surface-2 border border-border text-text-secondary text-sm hover:border-accent hover:text-text-primary transition-colors"
            >
              &rarr;
            </Link>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 px-4 sm:px-6 pt-4 sm:pt-5">
          <div className="well p-3">
            <div className="kpi-label mb-1">Transactions</div>
            <div className="font-display text-lg font-semibold text-text-primary tabular-nums">
              {blockData.transactions.length.toLocaleString('en-US')}
            </div>
            <p className="text-[11px] font-mono text-text-muted mt-0.5">
              Size {formatNumberWithCommas(hexToNumber(blockData.size).toString())} B
            </p>
          </div>
          <div className="well p-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="kpi-label">Gas Used</span>
              <span className="font-mono text-[11px] text-quantum tabular-nums">
                {gasUtilPct.toFixed(1)}%
              </span>
            </div>
            <div className="font-mono text-sm font-semibold text-text-primary tabular-nums truncate">
              {formatNumberWithCommas(hexToNumber(blockData.gasUsed).toString())}
            </div>
            <div className="meter-track mt-1.5">
              <div
                className="h-full rounded-full bg-gradient-to-r from-accent to-quantum"
                style={{ width: `${gasUtilPct > 0 ? Math.max(2, gasUtilPct) : 0}%` }}
              />
            </div>
          </div>
          <div className="well p-3">
            <div className="kpi-label mb-1">Fee Burn / Tips</div>
            <div className="font-mono text-sm font-semibold text-accent tabular-nums truncate">
              {burnedVal} <span className="text-[11px] text-text-muted font-normal">{burnedUnit} burned</span>
            </div>
            <p className="text-[11px] font-mono text-quantum mt-0.5 truncate">
              {tipsVal} {tipsUnit} tips
            </p>
          </div>
          <div className="well p-3">
            <div className="kpi-label mb-1">Withdrawals</div>
            <div className="font-display text-lg font-semibold text-quantum tabular-nums">
              {blockWithdrawals.length.toLocaleString('en-US')}
            </div>
            <p className="text-[11px] font-mono text-text-muted mt-0.5 truncate">
              {blockWithdrawals.length > 0
                ? `${formatShorToQuanta(totalWithdrawalsShor)} ${NATIVE_UNIT}`
                : 'None in block'}
            </p>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6">
          <DetailRow label="Block Hash" mono>
            <div className="flex items-start gap-2">
              <span>{blockData.hash}</span>
              <CopyButton value={blockData.hash} label="Copy hash" size="sm" />
            </div>
          </DetailRow>
          <DetailRow label="Parent Hash" mono>
            {blockNum > 0 ? (
              <Link
                href={`/block/${blockNum - 1}`}
                className="text-text-secondary hover:text-accent transition-colors break-all"
              >
                {blockData.parentHash}
              </Link>
            ) : (
              <span className="break-all">{blockData.parentHash}</span>
            )}
          </DetailRow>
          <DetailRow label="Timestamp">
            <TimeDisplay timestamp={tsNum} relative />
            <span className="text-text-muted ml-2">
              (<TimeDisplay timestamp={blockData.timestamp} />)
            </span>
          </DetailRow>
          {blockData.miner && (
            <DetailRow label="Fee Recipient" mono>
              <Link
                href={`/address/${blockData.miner}`}
                className="text-accent hover:text-accent-hover transition-colors break-all"
              >
                {blockData.miner}
              </Link>
            </DetailRow>
          )}
          <DetailRow label="Transactions">{blockData.transactions.length}</DetailRow>
          <DetailRow label="Gas Used">
            <span className="font-mono">
              {formatNumberWithCommas(hexToNumber(blockData.gasUsed).toString())}
            </span>
            <span className="text-text-muted ml-2 text-xs font-mono">
              ({gasUtilPct.toFixed(1)}% of {formatNumberWithCommas(hexToNumber(blockData.gasLimit).toString())})
            </span>
          </DetailRow>
          <DetailRow label="Gas Limit">
            <span className="font-mono">
              {formatNumberWithCommas(hexToNumber(blockData.gasLimit).toString())}
            </span>
          </DetailRow>
          <DetailRow label="Base Fee">
            <span className="font-mono">
              {baseFeeVal} {baseFeeUnit}
            </span>
          </DetailRow>
          {(blockData.baseFeeBurnedWei || blockData.priorityTipsWei) && (
            <DetailRow label="EIP-1559 Fees">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <span className="chip">
                  <span className="text-text-muted">Burned:</span>
                  <span className="text-accent">{burnedVal} {burnedUnit}</span>
                </span>
                <span className="chip">
                  <span className="text-text-muted">Priority Tips:</span>
                  <span className="text-quantum">{tipsVal} {tipsUnit}</span>
                </span>
              </div>
            </DetailRow>
          )}
          <PreferenceDetails
            key={blockData.hash}
            className="group mt-3 rounded-lg border border-border p-3"
          >
            <summary className="cursor-pointer text-sm font-medium text-text-secondary hover:text-accent">
              <InterfaceText text="Additional block details" />
            </summary>
            {blockData.prevRandao && (
              <DetailRow label="Prev Randao" mono>
                {blockData.prevRandao}
              </DetailRow>
            )}
            <DetailRow label="State Root" mono>
              {blockData.stateRoot}
            </DetailRow>
            <DetailRow label="Receipts Root" mono>
              {blockData.receiptsRoot}
            </DetailRow>
            {blockData.withdrawalsRoot && (
              <DetailRow label="Withdrawals Root" mono>
                {blockData.withdrawalsRoot}
              </DetailRow>
            )}
            {blockData.extraData && blockData.extraData !== '0x' && (
              <DetailRow label="Extra Data" mono>
                {blockData.extraData}
              </DetailRow>
            )}
          </PreferenceDetails>
        </div>
      </section>

      {/* Beacon Consensus Telemetry Card */}
      {slotTelemetry && (
        <section aria-labelledby="beacon-telemetry-heading" className="card overflow-hidden mb-6">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-4 border-b border-border">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2
                id="beacon-telemetry-heading"
                className="text-[15px] font-display font-semibold text-text-primary"
              >
                Beacon Consensus Telemetry
              </h2>
              <Badge variant="quantum" dot>
                Slot #{slotTelemetry.slot.toLocaleString('en-US')}
              </Badge>
              <Link href={`/epoch/${slotTelemetry.epoch}`}>
                <Badge variant="neutral">Epoch {slotTelemetry.epoch.toLocaleString('en-US')}</Badge>
              </Link>
            </div>
            <Link
              href={`/validators/${slotTelemetry.proposerIndex}`}
              className="chip hover:border-accent/50 hover:text-accent font-mono text-xs transition-colors"
            >
              Proposer #{slotTelemetry.proposerIndex}
            </Link>
          </div>
          <div className="p-4 sm:p-6 space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="well p-3">
                <div className="kpi-label mb-1">Sync Participation</div>
                <div className="font-mono text-sm font-semibold text-quantum tabular-nums">
                  {slotTelemetry.syncParticipationCount} / {slotTelemetry.syncCommitteeSize}
                  {syncPct !== null && (
                    <span className="text-xs text-text-muted font-normal ml-1.5">
                      ({syncPct.toFixed(1)}%)
                    </span>
                  )}
                </div>
                {syncPct !== null && (
                  <div className="meter-track mt-1.5">
                    <div
                      className="h-full rounded-full bg-quantum"
                      style={{ width: `${syncPct}%` }}
                    />
                  </div>
                )}
              </div>
              <div className="well p-3">
                <div className="kpi-label mb-1">Attestations</div>
                <div className="font-display text-lg font-semibold text-text-primary tabular-nums">
                  {slotTelemetry.attestationCount.toLocaleString('en-US')}
                </div>
              </div>
              <div className="well p-3">
                <div className="kpi-label mb-1">Deposits / Exits</div>
                <div className="font-mono text-sm font-semibold text-text-primary tabular-nums">
                  {slotTelemetry.depositCount} deposits / {slotTelemetry.voluntaryExitCount} exits
                </div>
              </div>
              <div className="well p-3">
                <div className="kpi-label mb-1">Block Graffiti</div>
                <div
                  className="font-mono text-xs text-text-primary truncate"
                  title={slotTelemetry.graffiti}
                >
                  {slotTelemetry.graffitiText || (
                    <span className="text-text-muted">Empty</span>
                  )}
                </div>
              </div>
            </div>

            {slotTelemetry.proposerRewardTotal && (
              <div className="well p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="text-text-muted uppercase tracking-wider text-[11px]">
                  Proposer Consensus Rewards
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-quantum font-semibold">
                    Total: {formatShorToQuanta(slotTelemetry.proposerRewardTotal)} {NATIVE_UNIT}
                  </span>
                  {slotTelemetry.proposerRewardAttestations && (
                    <span className="text-text-secondary">
                      Attestations: {formatShorToQuanta(slotTelemetry.proposerRewardAttestations)}
                    </span>
                  )}
                  {slotTelemetry.proposerRewardSyncAggregate && (
                    <span className="text-text-secondary">
                      Sync: {formatShorToQuanta(slotTelemetry.proposerRewardSyncAggregate)}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Block Withdrawals Card */}
      {blockWithdrawals.length > 0 && (
        <section aria-labelledby="block-withdrawals-heading" className="card overflow-hidden mb-6">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-4 border-b border-border">
            <div className="flex items-center gap-2">
              <h2
                id="block-withdrawals-heading"
                className="text-[15px] font-display font-semibold text-text-primary"
              >
                Beacon Withdrawals ({blockWithdrawals.length})
              </h2>
              <Badge variant="quantum" dot>
                {formatShorToQuanta(totalWithdrawalsShor)} {NATIVE_UNIT}
              </Badge>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/50">
                  <th className="table-header">Index</th>
                  <th className="table-header">Validator</th>
                  <th className="table-header">Recipient</th>
                  <th className="table-header text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {blockWithdrawals.map((w) => {
                  const idxNum = hexToNumber(w.index);
                  const valIdx = hexToNumber(w.validatorIndex);
                  return (
                    <tr key={w.index} className="table-row">
                      <td className="px-4 sm:px-6 py-3 font-mono text-xs text-text-secondary tabular-nums">
                        #{idxNum.toLocaleString('en-US')}
                      </td>
                      <td className="px-4 sm:px-6 py-3">
                        <Link
                          href={`/validators/${valIdx}`}
                          className="chip hover:border-accent/50 hover:text-accent font-mono text-xs transition-colors"
                        >
                          Validator #{valIdx}
                        </Link>
                      </td>
                      <td className="px-4 sm:px-6 py-3">
                        <Link
                          href={`/address/${w.address}`}
                          className="text-text-secondary hover:text-accent font-mono text-xs transition-colors"
                          title={w.address}
                        >
                          <AddressText address={w.address} />
                        </Link>
                      </td>
                      <td className="px-4 sm:px-6 py-3 text-right font-mono text-xs sm:text-sm text-text-primary tabular-nums whitespace-nowrap">
                        {formatShorToQuanta(w.amount)}{' '}
                        <span className="text-text-muted text-xs">{NATIVE_UNIT}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Transactions Table */}
      <section aria-labelledby="block-txs-heading" className="card overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-border">
          <h2
            id="block-txs-heading"
            className="text-[15px] font-display font-semibold text-text-primary"
          >
            Transactions ({blockData.transactions.length})
          </h2>
        </div>

        {blockData.transactions.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/50">
                  <th className="text-left px-4 sm:px-6 py-3 text-[11px] font-normal text-text-muted uppercase tracking-wider">
                    <InterfaceText text="Hash" />
                  </th>
                  <th className="text-left px-4 sm:px-6 py-3 text-[11px] font-normal text-text-muted uppercase tracking-wider hidden sm:table-cell">
                    <InterfaceText text="From" />
                  </th>
                  <th className="text-left px-4 sm:px-6 py-3 text-[11px] font-normal text-text-muted uppercase tracking-wider hidden sm:table-cell">
                    <InterfaceText text="To" />
                  </th>
                  <th className="text-left px-4 sm:px-6 py-3 text-[11px] font-normal text-text-muted uppercase tracking-wider">
                    <InterfaceText text="Value" />
                  </th>
                  <th className="text-left px-4 sm:px-6 py-3 text-[11px] font-normal text-text-muted uppercase tracking-wider hidden md:table-cell">
                    <InterfaceText text="Activity" />
                  </th>
                </tr>
              </thead>
              <tbody>
                {blockData.transactions.map((tx) => {
                  const [amount, unit] = formatAmount(tx.value);
                  const activity = txActivity[tx.hash];
                  const txReverted = tx.status === '0x0' || Boolean(tx.revertReason);
                  return (
                    <tr
                      key={tx.hash}
                      className="border-b border-border/30 last:border-b-0 hover:bg-surface-3 transition-colors"
                    >
                      <td className="px-4 sm:px-6 py-3">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/tx/${tx.hash}`}
                            className="text-accent hover:text-accent-hover hover:underline font-mono text-xs"
                            title={tx.hash}
                          >
                            {truncateHash(tx.hash, 10, 6)}
                          </Link>
                          {txReverted && (
                            <span title={tx.revertReason || 'Transaction reverted'}>
                              <Badge variant="error">Reverted</Badge>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 sm:px-6 py-3 hidden sm:table-cell">
                        <Link
                          href={`/address/${tx.from}`}
                          className="text-text-secondary hover:text-accent font-mono text-xs transition-colors"
                          title={tx.from}
                        >
                          <AddressText address={tx.from} />
                        </Link>
                      </td>
                      <td className="px-4 sm:px-6 py-3 hidden sm:table-cell">
                        <Link
                          href={`/address/${tx.to}`}
                          className="text-text-secondary hover:text-accent font-mono text-xs transition-colors"
                          title={tx.to}
                        >
                          <AddressText address={tx.to} />
                        </Link>
                      </td>
                      <td className="px-4 sm:px-6 py-3 text-text-secondary tabular-nums whitespace-nowrap">
                        {amount}
                        <span className="text-text-muted text-xs ml-1">{unit}</span>
                      </td>
                      <td className="px-4 sm:px-6 py-3 hidden md:table-cell whitespace-nowrap">
                        {activity ? (
                          <span className="text-xs font-mono text-text-secondary flex items-center gap-2">
                            {activity.tokenTransfers > 0 && (
                              <span className="text-accent" title="Token / NFT transfers emitted">
                                {activity.tokenTransfers} token
                                {activity.tokenTransfers === 1 ? '' : 's'}
                              </span>
                            )}
                            {activity.internalCalls > 0 && (
                              <span className="text-text-secondary" title="Internal contract calls">
                                {activity.internalCalls} call
                                {activity.internalCalls === 1 ? '' : 's'}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-text-muted text-xs">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No transactions in this block"
            description="This block was produced without any transactions."
          />
        )}
      </section>
    </main>
  );
}
