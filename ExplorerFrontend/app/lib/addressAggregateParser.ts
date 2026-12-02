import { isArray, isRecord } from './guards';
import type { InternalTransaction, Transaction } from '@/app/types';
import { TransactionType } from '@/app/types';

function isTransactionType(value: unknown): value is TransactionType {
  return (
    value === TransactionType.Coinbase ||
    value === TransactionType.Attest ||
    value === TransactionType.Transfer ||
    value === TransactionType.Stake
  );
}

const HEX_OR_DECIMAL_UINT = /^(?:0x[0-9a-f]+|\d+)$/i;

function parseNumericTimestamp(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!HEX_OR_DECIMAL_UINT.test(trimmed)) return 0;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }
  return 0;
}

function parseTransactionType(value: unknown): TransactionType {
  if (isTransactionType(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (HEX_OR_DECIMAL_UINT.test(trimmed)) {
      const parsed = Number(trimmed);
      if (isTransactionType(parsed)) return parsed;
    }
  }
  return TransactionType.Transfer;
}

function stringOrNumber(value: unknown, fallback: string | number): string | number {
  return typeof value === 'string' || typeof value === 'number' ? value : fallback;
}

export function parseTransactionRow(raw: unknown): Transaction | null {
  if (!isRecord(raw)) return null;
  const row: Transaction = {
    InOut: typeof raw.InOut === 'number' ? raw.InOut : 0,
    TxType: parseTransactionType(raw.TxType),
    TxHash: typeof raw.TxHash === 'string' ? raw.TxHash : '',
    TimeStamp: parseNumericTimestamp(raw.TimeStamp),
    Amount:
      typeof raw.Amount === 'number' || typeof raw.Amount === 'string' ? raw.Amount : 0,
  };
  for (const [key, val] of Object.entries(raw)) {
    if (
      key === 'InOut' ||
      key === 'TxType' ||
      key === 'TxHash' ||
      key === 'TimeStamp' ||
      key === 'Amount'
    ) {
      continue;
    }
    if (typeof val === 'string' || typeof val === 'number') {
      row[key] = val;
    }
  }
  return row;
}

export function parseInternalTransactionRow(raw: unknown): InternalTransaction | null {
  if (!isRecord(raw)) return null;
  const traceAddress = isArray(raw.TraceAddress)
    ? raw.TraceAddress.filter(
        (item): item is string | number => typeof item === 'string' || typeof item === 'number'
      )
    : [];
  const row: InternalTransaction = {
    Type: stringOrNumber(raw.Type, ''),
    CallType: typeof raw.CallType === 'string' ? raw.CallType : '',
    Hash: typeof raw.Hash === 'string' ? raw.Hash : '',
    From: typeof raw.From === 'string' ? raw.From : '',
    To: typeof raw.To === 'string' ? raw.To : '',
    Input: typeof raw.Input === 'string' ? raw.Input : '',
    Output: stringOrNumber(raw.Output, ''),
    Value: typeof raw.Value === 'number' ? raw.Value : 0,
    ...(typeof raw.ValueWei === 'string' && raw.ValueWei.length > 0
      ? { ValueWei: raw.ValueWei }
      : {}),
    Gas: stringOrNumber(raw.Gas, '0x0'),
    GasUsed: stringOrNumber(raw.GasUsed, '0x0'),
    AddressFunctionIdentifier:
      typeof raw.AddressFunctionIdentifier === 'string' ? raw.AddressFunctionIdentifier : '',
    AmountFunctionIdentifier: stringOrNumber(raw.AmountFunctionIdentifier, '0x0'),
    BlockTimestamp: parseNumericTimestamp(raw.BlockTimestamp),
    TraceAddress: traceAddress,
  };
  return row;
}

export interface ParsedAggregatePayload {
  address?: { balance?: number };
  first_seen?: number;
  last_seen?: number;
  transactions_by_address?: Transaction[];
  transactions_count?: number;
  internal_transactions_by_address?: InternalTransaction[];
  internal_transactions_count?: number;
}

export function parseAddressAggregate(raw: unknown): ParsedAggregatePayload {
  if (!isRecord(raw)) return {};
  const result: ParsedAggregatePayload = {};
  if (isRecord(raw.address)) {
    result.address =
      typeof raw.address.balance === 'number' ? { balance: raw.address.balance } : {};
  }
  if (typeof raw.first_seen === 'number') result.first_seen = raw.first_seen;
  if (typeof raw.last_seen === 'number') result.last_seen = raw.last_seen;
  if (isArray(raw.transactions_by_address)) {
    result.transactions_by_address = raw.transactions_by_address
      .map(parseTransactionRow)
      .filter((tx): tx is Transaction => tx !== null);
  }
  if (typeof raw.transactions_count === 'number') {
    result.transactions_count = raw.transactions_count;
  }
  if (isArray(raw.internal_transactions_by_address)) {
    result.internal_transactions_by_address = raw.internal_transactions_by_address
      .map(parseInternalTransactionRow)
      .filter((tx): tx is InternalTransaction => tx !== null);
  }
  if (typeof raw.internal_transactions_count === 'number') {
    result.internal_transactions_count = raw.internal_transactions_count;
  }
  return result;
}
