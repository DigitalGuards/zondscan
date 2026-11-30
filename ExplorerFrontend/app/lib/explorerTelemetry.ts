import { isArray, isRecord } from './guards';
import { formatNumberWithCommas, NATIVE_UNIT } from './helpers';

const SHOR_PER_QUANTA = BigInt(1_000_000_000);
const WEI_PER_SHOR = BigInt(1_000_000_000);
const WEI_PER_QUANTA = BigInt('1000000000000000000');
const UNLIMITED_ALLOWANCE_THRESHOLD = BigInt(1) << BigInt(255);

export interface WithdrawalRecord {
  id?: string;
  withdrawalIndex: number;
  validatorIndex: number;
  address: string;
  amountShor: number;
  amountWei: string;
  blockNumber: string;
  blockNumberInt: number;
  blockHash: string;
  blockTimestamp: number;
}

export interface WithdrawalsResponse {
  withdrawals: WithdrawalRecord[];
  total: number;
  totalShor: number;
  page: number;
  limit: number;
}

export interface BlockWithdrawal {
  index: string;
  validatorIndex: string;
  address: string;
  amount: string;
}

export interface EventLogRecord {
  id?: string;
  address: string;
  topic0?: string;
  topics: string[];
  data: string;
  txHash: string;
  txIndexInt?: number;
  logIndex: string;
  logIndexInt: number;
  blockNumber: string;
  blockNumberInt: number;
  blockHash?: string;
  blockTimestamp: number;
}

export interface EventLogsResponse {
  address: string;
  logs: EventLogRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface TokenApprovalRecord {
  id?: string;
  tokenAddress: string;
  owner: string;
  spender: string;
  approvalKind: string;
  amount?: string;
  tokenId?: string;
  approved: boolean;
  txHash: string;
  logIndexInt: number;
  blockNumber: string;
  blockNumberInt: number;
  blockTimestamp: number;
}

export interface TokenApprovalsResponse {
  owner: string;
  approvals: TokenApprovalRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface SyncCommitteeRecord {
  period: number;
  startEpoch: number;
  endEpoch: number;
  validators: string[];
  updatedAt: number;
}

export interface SyncCommitteesResponse {
  current: SyncCommitteeRecord | null;
  next: SyncCommitteeRecord | null;
  recentParticipationPct: number;
  recentParticipationSample: number;
}

export interface BeaconBlockTelemetry {
  slot: number;
  epoch: number;
  proposerIndex: string;
  timestamp: number;
  graffiti: string;
  graffitiText?: string;
  attestationCount: number;
  depositCount: number;
  executionDepositCount?: string;
  voluntaryExitCount: number;
  syncParticipationCount: number;
  syncCommitteeSize: number;
  proposerRewardTotal?: string;
  proposerRewardAttestations?: string;
  proposerRewardSyncAggregate?: string;
  proposerRewardSlashings?: string;
}

export interface BeaconBlockTelemetryResponse {
  slots: BeaconBlockTelemetry[];
  total: number;
  page: number;
  limit: number;
}

export interface BeaconDepositRecord {
  slot: number;
  epoch: number;
  depositIndex: number;
  pubkey: string;
  withdrawalRecipient: string;
  amountShor: string;
  randaoCommitment?: string;
  timestamp: number;
}

export interface BeaconDepositsResponse {
  deposits: BeaconDepositRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface VoluntaryExitRecord {
  validatorIndex: string;
  exitEpoch: number;
  slot: number;
  blockEpoch: number;
  timestamp: number;
}

export interface VoluntaryExitsResponse {
  exits: VoluntaryExitRecord[];
  total: number;
  page: number;
  limit: number;
}

/**
 * Parse a decimal or 0x-hex integer quantity into BigInt.
 * Returns null for empty, non-integer, or malformed strings.
 */
export function parseBigIntQuantity(
  value: string | number | bigint | undefined | null
): bigint | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return BigInt(value);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return BigInt(trimmed);
  } catch {
    return null;
  }
}

function formatScaledBigInt(value: bigint, decimals: number, maxDisplayDecimals: number): string {
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const scale = BigInt(10) ** BigInt(decimals);
  const whole = abs / scale;
  const remainder = abs % scale;
  const wholeStr = formatNumberWithCommas(whole.toString());

  if (remainder === BigInt(0) || maxDisplayDecimals <= 0) {
    return negative && whole > BigInt(0) ? `-${wholeStr}` : wholeStr;
  }

  const fullFraction = remainder.toString().padStart(decimals, '0');
  const clipped = fullFraction.slice(0, maxDisplayDecimals).replace(/0+$/, '');

  if (clipped.length === 0) {
    // Non-zero sub-threshold amount: keep the first significant digit so tiny fees/rewards don't appear as 0.
    const firstNonZero = fullFraction.search(/[1-9]/);
    if (firstNonZero === -1) return negative ? `-${wholeStr}` : wholeStr;
    const extended = fullFraction.slice(0, Math.min(decimals, firstNonZero + 2)).replace(/0+$/, '');
    return `${negative ? '-' : ''}${wholeStr}.${extended}`;
  }

  return `${negative ? '-' : ''}${wholeStr}.${clipped}`;
}

/** Format a Shor-denominated quantity (10^-9 Quanta) to a Quanta string without unit suffix. */
export function formatShorToQuanta(
  shor: string | number | bigint | undefined | null,
  maxDecimals = 6
): string {
  const parsed = parseBigIntQuantity(shor);
  if (parsed === null) return '0';
  return formatScaledBigInt(parsed, 9, maxDecimals);
}

/** Format a Planck/wei-denominated quantity (10^-18 Quanta) to a Quanta string without unit suffix. */
export function formatWeiToQuanta(
  wei: string | number | bigint | undefined | null,
  maxDecimals = 6
): string {
  const parsed = parseBigIntQuantity(wei);
  if (parsed === null) return '0';
  return formatScaledBigInt(parsed, 18, maxDecimals);
}

/**
 * Format a Planck/wei quantity using an adaptive human unit (Planck, Shor, or Quanta)
 * so both tiny EIP-1559 burns and large aggregate totals stay legible.
 */
export function formatWeiCompact(
  wei: string | number | bigint | undefined | null
): [string, string] {
  const parsed = parseBigIntQuantity(wei);
  if (parsed === null || parsed === BigInt(0)) return ['0', 'Planck'];

  const abs = parsed < BigInt(0) ? -parsed : parsed;
  if (abs < WEI_PER_SHOR) {
    return [formatNumberWithCommas(parsed.toString()), 'Planck'];
  }
  if (abs < WEI_PER_QUANTA / BigInt(1000)) {
    return [formatScaledBigInt(parsed, 9, 4), 'Shor'];
  }
  return [formatScaledBigInt(parsed, 18, 6), NATIVE_UNIT];
}

/**
 * Compute accrued balance delta (live balance - effective balance) in Quanta.
 * Returns null if either input cannot be parsed.
 */
export function computeBalanceDeltaShor(
  balanceShor?: string | null,
  effectiveBalanceShor?: string | null
): { signedQuanta: string; sign: 'positive' | 'negative' | 'zero' } | null {
  const live = parseBigIntQuantity(balanceShor);
  const eff = parseBigIntQuantity(effectiveBalanceShor);
  if (live === null || eff === null) return null;
  const diff = live - eff;
  if (diff === BigInt(0)) {
    return { signedQuanta: `0 ${NATIVE_UNIT}`, sign: 'zero' };
  }
  if (diff > BigInt(0)) {
    return { signedQuanta: `+${formatScaledBigInt(diff, 9, 6)} ${NATIVE_UNIT}`, sign: 'positive' };
  }
  return { signedQuanta: `${formatScaledBigInt(diff, 9, 6)} ${NATIVE_UNIT}`, sign: 'negative' };
}

/** True when a uint256 QRC-20 allowance meets or exceeds 2^255 (commonly MaxUint256). */
export function isUnlimitedApproval(amount?: string | null): boolean {
  const parsed = parseBigIntQuantity(amount);
  if (parsed === null) return false;
  return parsed >= UNLIMITED_ALLOWANCE_THRESHOLD;
}

/** Sum an array of optional decimal/hex BigInt strings safely. */
export function sumBigIntStrings(values: Array<string | number | bigint | undefined | null>): bigint {
  let total = BigInt(0);
  for (const val of values) {
    const parsed = parseBigIntQuantity(val);
    if (parsed !== null) total += parsed;
  }
  return total;
}

/** Convert fine-grained beacon status strings (e.g. active_ongoing) into human labels. */
export function formatBeaconStatusLabel(beaconStatus?: string | null, fallback?: string): string {
  const raw = (beaconStatus || fallback || '').trim().toLowerCase();
  const labels: Record<string, string> = {
    pending_initialized: 'Pending (Initialized)',
    pending_queued: 'Pending (Queued)',
    active_ongoing: 'Active (Ongoing)',
    active_exiting: 'Active (Exiting)',
    active_slashed: 'Active (Slashed)',
    exited_unslashed: 'Exited',
    exited_slashed: 'Exited (Slashed)',
    withdrawal_possible: 'Withdrawal Possible',
    withdrawal_done: 'Withdrawn',
    active: 'Active',
    pending: 'Pending',
    exited: 'Exited',
    slashed: 'Slashed',
  };
  if (labels[raw]) return labels[raw];
  if (!raw) return 'Unknown';
  return raw
    .split('_')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

export function formatApprovalKind(kind: string): {
  label: string;
  variant: 'brand' | 'warning' | 'info';
} {
  switch (kind.toLowerCase()) {
    case 'erc721':
      return { label: 'QRC-721', variant: 'warning' };
    case 'operator':
      return { label: 'Operator', variant: 'info' };
    default:
      return { label: 'QRC-20', variant: 'brand' };
  }
}

export function parseWithdrawalsResponse(data: unknown): WithdrawalsResponse {
  if (!isRecord(data)) {
    return { withdrawals: [], total: 0, totalShor: 0, page: 1, limit: 25 };
  }
  const list = isArray(data.withdrawals)
    ? data.withdrawals.filter(
        (row): row is WithdrawalRecord =>
          isRecord(row) &&
          typeof row.withdrawalIndex === 'number' &&
          typeof row.validatorIndex === 'number' &&
          typeof row.address === 'string' &&
          typeof row.amountShor === 'number'
      )
    : [];
  return {
    withdrawals: list,
    total: typeof data.total === 'number' ? data.total : list.length,
    totalShor: typeof data.totalShor === 'number' ? data.totalShor : 0,
    page: typeof data.page === 'number' ? data.page : 1,
    limit: typeof data.limit === 'number' ? data.limit : 25,
  };
}

export function parseBlockWithdrawals(raw: unknown): BlockWithdrawal[] {
  if (!isArray(raw)) return [];
  return raw.filter(
    (item): item is BlockWithdrawal =>
      isRecord(item) &&
      typeof item.index === 'string' &&
      typeof item.validatorIndex === 'string' &&
      typeof item.address === 'string' &&
      typeof item.amount === 'string'
  );
}

export function parseEventLogsResponse(data: unknown): EventLogsResponse {
  if (!isRecord(data)) {
    return { address: '', logs: [], total: 0, page: 1, limit: 25 };
  }
  const logs = isArray(data.logs)
    ? data.logs.filter(
        (row): row is EventLogRecord =>
          isRecord(row) &&
          typeof row.address === 'string' &&
          typeof row.txHash === 'string' &&
          isArray(row.topics)
      )
    : [];
  return {
    address: typeof data.address === 'string' ? data.address : '',
    logs,
    total: typeof data.total === 'number' ? data.total : logs.length,
    page: typeof data.page === 'number' ? data.page : 1,
    limit: typeof data.limit === 'number' ? data.limit : 25,
  };
}

export function parseTokenApprovalsResponse(data: unknown): TokenApprovalsResponse {
  if (!isRecord(data)) {
    return { owner: '', approvals: [], total: 0, page: 1, limit: 25 };
  }
  const approvals = isArray(data.approvals)
    ? data.approvals.filter(
        (row): row is TokenApprovalRecord =>
          isRecord(row) &&
          typeof row.tokenAddress === 'string' &&
          typeof row.spender === 'string' &&
          typeof row.approvalKind === 'string' &&
          typeof row.approved === 'boolean'
      )
    : [];
  return {
    owner: typeof data.owner === 'string' ? data.owner : '',
    approvals,
    total: typeof data.total === 'number' ? data.total : approvals.length,
    page: typeof data.page === 'number' ? data.page : 1,
    limit: typeof data.limit === 'number' ? data.limit : 25,
  };
}

function isSyncCommitteeRecord(value: unknown): value is SyncCommitteeRecord {
  return (
    isRecord(value) &&
    typeof value.period === 'number' &&
    typeof value.startEpoch === 'number' &&
    typeof value.endEpoch === 'number' &&
    isArray(value.validators)
  );
}

export function parseSyncCommitteesResponse(data: unknown): SyncCommitteesResponse | null {
  if (!isRecord(data)) return null;
  const current = isSyncCommitteeRecord(data.current) ? data.current : null;
  const next = isSyncCommitteeRecord(data.next) ? data.next : null;
  if (!current && !next && typeof data.recentParticipationPct !== 'number') return null;
  return {
    current,
    next,
    recentParticipationPct:
      typeof data.recentParticipationPct === 'number' ? data.recentParticipationPct : 0,
    recentParticipationSample:
      typeof data.recentParticipationSample === 'number' ? data.recentParticipationSample : 0,
  };
}

export function isBeaconBlockTelemetry(value: unknown): value is BeaconBlockTelemetry {
  return (
    isRecord(value) &&
    typeof value.slot === 'number' &&
    typeof value.epoch === 'number' &&
    typeof value.proposerIndex === 'string' &&
    typeof value.timestamp === 'number'
  );
}

export function parseBeaconBlockTelemetryResponse(data: unknown): BeaconBlockTelemetryResponse {
  if (!isRecord(data)) {
    return { slots: [], total: 0, page: 1, limit: 25 };
  }
  const slots = isArray(data.slots) ? data.slots.filter(isBeaconBlockTelemetry) : [];
  return {
    slots,
    total: typeof data.total === 'number' ? data.total : slots.length,
    page: typeof data.page === 'number' ? data.page : 1,
    limit: typeof data.limit === 'number' ? data.limit : 25,
  };
}

export function parseBeaconDepositsResponse(data: unknown): BeaconDepositsResponse {
  if (!isRecord(data)) {
    return { deposits: [], total: 0, page: 1, limit: 25 };
  }
  const deposits = isArray(data.deposits)
    ? data.deposits.filter(
        (row): row is BeaconDepositRecord =>
          isRecord(row) &&
          typeof row.slot === 'number' &&
          typeof row.epoch === 'number' &&
          typeof row.depositIndex === 'number' &&
          typeof row.pubkey === 'string'
      )
    : [];
  return {
    deposits,
    total: typeof data.total === 'number' ? data.total : deposits.length,
    page: typeof data.page === 'number' ? data.page : 1,
    limit: typeof data.limit === 'number' ? data.limit : 25,
  };
}

export function parseVoluntaryExitsResponse(data: unknown): VoluntaryExitsResponse {
  if (!isRecord(data)) {
    return { exits: [], total: 0, page: 1, limit: 25 };
  }
  const exits = isArray(data.exits)
    ? data.exits.filter(
        (row): row is VoluntaryExitRecord =>
          isRecord(row) &&
          typeof row.validatorIndex === 'string' &&
          typeof row.exitEpoch === 'number' &&
          typeof row.slot === 'number'
      )
    : [];
  return {
    exits,
    total: typeof data.total === 'number' ? data.total : exits.length,
    page: typeof data.page === 'number' ? data.page : 1,
    limit: typeof data.limit === 'number' ? data.limit : 25,
  };
}

export function shorToQuantaNumber(shor: string | number | bigint | undefined | null): number {
  const parsed = parseBigIntQuantity(shor);
  if (parsed === null) return 0;
  return Number(parsed) / Number(SHOR_PER_QUANTA);
}
