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

export function parseTransactionRow(raw: unknown): Transaction | null {
  if (!isRecord(raw)) return null;
  const row: Transaction = {
    InOut: typeof raw.InOut === 'number' ? raw.InOut : 0,
    TxType: isTransactionType(raw.TxType) ? raw.TxType : TransactionType.Transfer,
    TxHash: typeof raw.TxHash === 'string' ? raw.TxHash : '',
    TimeStamp: typeof raw.TimeStamp === 'number' ? raw.TimeStamp : 0,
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
    Type: typeof raw.Type === 'number' ? raw.Type : 0,
    CallType: typeof raw.CallType === 'string' ? raw.CallType : '',
    Hash: typeof raw.Hash === 'string' ? raw.Hash : '',
    From: typeof raw.From === 'string' ? raw.From : '',
    To: typeof raw.To === 'string' ? raw.To : '',
    Input: typeof raw.Input === 'string' ? raw.Input : '',
    Output: typeof raw.Output === 'number' ? raw.Output : 0,
    Value: typeof raw.Value === 'number' ? raw.Value : 0,
    Gas: typeof raw.Gas === 'number' ? raw.Gas : 0,
    GasUsed: typeof raw.GasUsed === 'number' ? raw.GasUsed : 0,
    AddressFunctionIdentifier:
      typeof raw.AddressFunctionIdentifier === 'string' ? raw.AddressFunctionIdentifier : '',
    AmountFunctionIdentifier:
      typeof raw.AmountFunctionIdentifier === 'number' ? raw.AmountFunctionIdentifier : 0,
    BlockTimestamp: typeof raw.BlockTimestamp === 'number' ? raw.BlockTimestamp : 0,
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
