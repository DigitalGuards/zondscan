import { isArray, isOneOf, isRecord, InvalidInputError } from './guards';
import type {
  Block,
  BlockActivity,
  BlocksResponse,
  PendingTransaction,
  TransactionsResponse,
} from '@/app/types';
import { parseTransactionRow } from './addressAggregateParser';

export interface ListedContract {
  _id?: string;
  creatorAddress: string;
  address: string;
  name?: string;
  symbol?: string;
  decimals?: number;
  totalSupply?: string;
  creationBlockNumber?: string;
  isToken: boolean;
  tokenStandard?: string;
  metadataName?: string;
  metadataImage?: string;
}

function isListedContract(value: unknown): value is ListedContract {
  return (
    isRecord(value) &&
    (value._id === undefined || typeof value._id === 'string') &&
    typeof value.creatorAddress === 'string' &&
    typeof value.address === 'string' &&
    typeof value.isToken === 'boolean' &&
    [
      'name',
      'symbol',
      'totalSupply',
      'creationBlockNumber',
      'tokenStandard',
      'metadataName',
      'metadataImage',
    ].every((key) => value[key] === undefined || typeof value[key] === 'string') &&
    (value.decimals === undefined || typeof value.decimals === 'number')
  );
}

export interface ContractsResponse {
  response: ListedContract[];
  total: number;
}

export function parseContractsResponse(value: unknown): ContractsResponse {
  if (
    !isRecord(value) ||
    !isArray(value.response) ||
    !value.response.every(isListedContract) ||
    typeof value.total !== 'number' ||
    !Number.isSafeInteger(value.total) ||
    value.total < 0
  ) {
    throw new InvalidInputError('Invalid contracts response');
  }
  return { response: value.response, total: value.total };
}

export interface EpochItem {
  epoch: string;
  timestamp: number;
  status: string;
  validatorsCount: number | null;
  activeCount: number | null;
  totalStaked: string | null;
}

export interface EpochsData {
  epochs: EpochItem[];
  total: number;
  finalizedEpoch: string;
  justifiedEpoch: string;
}

function isEpochItem(value: unknown): value is EpochItem {
  return (
    isRecord(value) &&
    typeof value.epoch === 'string' &&
    typeof value.timestamp === 'number' &&
    typeof value.status === 'string' &&
    (value.validatorsCount === null || typeof value.validatorsCount === 'number') &&
    (value.activeCount === null || typeof value.activeCount === 'number') &&
    (value.totalStaked === null || typeof value.totalStaked === 'string')
  );
}

export function parseEpochsData(value: unknown): EpochsData {
  if (
    !isRecord(value) ||
    !isArray(value.epochs) ||
    !value.epochs.every(isEpochItem) ||
    typeof value.total !== 'number' ||
    !Number.isSafeInteger(value.total) ||
    value.total < 0 ||
    typeof value.finalizedEpoch !== 'string' ||
    typeof value.justifiedEpoch !== 'string'
  ) {
    throw new InvalidInputError('Invalid epochs response');
  }
  return {
    epochs: value.epochs,
    total: value.total,
    finalizedEpoch: value.finalizedEpoch,
    justifiedEpoch: value.justifiedEpoch,
  };
}

function parseBlockItem(raw: unknown): Block | null {
  if (!isRecord(raw)) return null;
  const num =
    typeof raw.number === 'number' || typeof raw.number === 'string' ? raw.number : 0;
  const ts =
    typeof raw.timestamp === 'number' || typeof raw.timestamp === 'string' ? raw.timestamp : 0;
  const transactions = isArray(raw.transactions)
    ? raw.transactions.flatMap((t) => {
        if (typeof t === 'string') return [t];
        if (isRecord(t) && typeof t.hash === 'string') return [t.hash];
        return [];
      })
    : [];
  return {
    number: num,
    timestamp: ts,
    hash: typeof raw.hash === 'string' ? raw.hash : '',
    parentHash: typeof raw.parentHash === 'string' ? raw.parentHash : '',
    gasLimit: typeof raw.gasLimit === 'string' ? raw.gasLimit : '0x0',
    gasUsed: typeof raw.gasUsed === 'string' ? raw.gasUsed : '0x0',
    miner: typeof raw.miner === 'string' ? raw.miner : '',
    extraData: typeof raw.extraData === 'string' ? raw.extraData : '',
    transactions,
    prevRandao: typeof raw.prevRandao === 'string' ? raw.prevRandao : '',
  };
}

export function parseBlocksResponse(raw: unknown): BlocksResponse {
  if (!isRecord(raw)) {
    throw new InvalidInputError('Invalid blocks response');
  }
  const blocks = isArray(raw.blocks)
    ? raw.blocks.map(parseBlockItem).filter((b): b is Block => b !== null)
    : [];
  const total = typeof raw.total === 'number' ? raw.total : blocks.length;
  let blockActivity: Record<string, BlockActivity> | undefined;
  if (isRecord(raw.blockActivity)) {
    blockActivity = {};
    for (const [k, v] of Object.entries(raw.blockActivity)) {
      if (!isRecord(v)) continue;
      blockActivity[k] = {
        tokenTransfers: typeof v.tokenTransfers === 'number' ? v.tokenTransfers : 0,
        internalCalls: typeof v.internalCalls === 'number' ? v.internalCalls : 0,
      };
    }
  }
  return { blocks, total, ...(blockActivity ? { blockActivity } : {}) };
}

export interface PendingTransactionsPage {
  transactions: PendingTransaction[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const PENDING_STATUSES = ['pending', 'mined', 'dropped'] as const;

function parsePendingTransactionItem(raw: unknown): PendingTransaction | null {
  if (!isRecord(raw)) return null;
  return {
    accessList: isArray(raw.accessList) ? raw.accessList : [],
    blockHash: null,
    blockNumber: typeof raw.blockNumber === 'string' ? raw.blockNumber : undefined,
    chainId: typeof raw.chainId === 'string' ? raw.chainId : '',
    from: typeof raw.from === 'string' ? raw.from : '',
    gas: typeof raw.gas === 'string' ? raw.gas : '0x0',
    gasPrice: typeof raw.gasPrice === 'string' ? raw.gasPrice : '0x0',
    hash: typeof raw.hash === 'string' ? raw.hash : '',
    input: typeof raw.input === 'string' ? raw.input : '0x',
    maxFeePerGas: typeof raw.maxFeePerGas === 'string' ? raw.maxFeePerGas : undefined,
    maxPriorityFeePerGas:
      typeof raw.maxPriorityFeePerGas === 'string' ? raw.maxPriorityFeePerGas : undefined,
    nonce: typeof raw.nonce === 'string' ? raw.nonce : '0x0',
    publicKey: typeof raw.publicKey === 'string' ? raw.publicKey : '',
    to: typeof raw.to === 'string' ? raw.to : undefined,
    transactionIndex: null,
    type: typeof raw.type === 'string' ? raw.type : '0x0',
    value: typeof raw.value === 'string' ? raw.value : '0x0',
    status: isOneOf(raw.status, PENDING_STATUSES) ? raw.status : 'pending',
    lastSeen: typeof raw.lastSeen === 'number' ? raw.lastSeen : 0,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
  };
}

export function parsePendingTransactionsPage(
  raw: unknown,
  fallbackPage = 1,
  fallbackLimit = 10
): PendingTransactionsPage {
  if (!isRecord(raw)) {
    return {
      transactions: [],
      total: 0,
      page: fallbackPage,
      limit: fallbackLimit,
      totalPages: 1,
    };
  }
  const transactions = isArray(raw.transactions)
    ? raw.transactions
        .map(parsePendingTransactionItem)
        .filter((tx): tx is PendingTransaction => tx !== null)
    : [];
  const total = typeof raw.total === 'number' ? raw.total : transactions.length;
  const page = typeof raw.page === 'number' ? raw.page : fallbackPage;
  const limit = typeof raw.limit === 'number' ? raw.limit : fallbackLimit;
  const totalPages =
    typeof raw.totalPages === 'number'
      ? raw.totalPages
      : Math.max(1, Math.ceil(total / Math.max(1, limit)));
  return { transactions, total, page, limit, totalPages };
}

export function parseTransactionsResponse(raw: unknown): TransactionsResponse {
  if (!isRecord(raw)) return { txs: [], total: 0 };
  const txs = isArray(raw.txs)
    ? raw.txs
        .map(parseTransactionRow)
        .filter((row): row is NonNullable<typeof row> => row !== null)
    : [];
  const total = typeof raw.total === 'number' ? raw.total : txs.length;
  return { txs, total };
}
