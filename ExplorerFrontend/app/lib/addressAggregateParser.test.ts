import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TransactionType } from '@/app/types';
import {
  parseAddressAggregate,
  parseInternalTransactionRow,
  parseTransactionRow,
} from './addressAggregateParser';
import { hexToNumber } from './helpers';
import { unixSeconds } from './preferences';

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8'));
}

describe('addressAggregateParser live wire shapes', () => {
  it('parses hex timestamps and string fields from a live address aggregate response', () => {
    // Captured from the live /api/address/aggregate response on 2026-12-02.
    const parsed = parseAddressAggregate(readFixture('addressAggregate.live.json'));

    expect(parsed.address?.balance).toBeCloseTo(65504.582621663154);
    expect(parsed.first_seen).toBe(1790592540);
    expect(parsed.last_seen).toBe(1796193480);
    expect(parsed.transactions_count).toBe(10);
    expect(parsed.internal_transactions_count).toBe(4);

    expect(parsed.transactions_by_address).toHaveLength(1);
    const tx = parsed.transactions_by_address?.[0];
    expect(tx?.TimeStamp).toBe(0x6b0fbcc8);
    expect(unixSeconds(tx?.TimeStamp)).toBe(1796193480);
    expect(tx?.TxType).toBe(TransactionType.Transfer);
    expect(tx?.BlockNumber).toBe('93508');
    expect(tx?.PaidFees).toBe('0.000629937005599440');

    expect(parsed.internal_transactions_by_address).toHaveLength(1);
    const itx = parsed.internal_transactions_by_address?.[0];
    expect(itx?.Type).toBe('CALL');
    expect(itx?.CallType).toBe('call');
    expect(itx?.Output).toBe('0x');
    expect(itx?.Gas).toBe('0x15a73');
    expect(itx?.GasUsed).toBe('0x5208');
    expect(hexToNumber(String(itx?.GasUsed))).toBe(21000);
    expect(itx?.AmountFunctionIdentifier).toBe('0x0');
    expect(itx?.BlockTimestamp).toBe(0x6afaf4b4);
    expect(unixSeconds(itx?.BlockTimestamp)).toBe(1794831540);
    expect(itx?.Value).toBe(2.23875);
    expect(itx?.ValueWei).toBe('2238750000000000000');
    expect(itx?.TraceAddress).toEqual([1, 0]);
  });

  it('parses decimal string, hex string, and numeric timestamps and rejects invalid inputs', () => {
    expect(parseTransactionRow({ TimeStamp: '0x6b0fbcc8' })?.TimeStamp).toBe(1796193480);
    expect(parseTransactionRow({ TimeStamp: '1796193480' })?.TimeStamp).toBe(1796193480);
    expect(parseTransactionRow({ TimeStamp: 1796193480 })?.TimeStamp).toBe(1796193480);
    expect(parseTransactionRow({ TimeStamp: '' })?.TimeStamp).toBe(0);
    expect(parseTransactionRow({ TimeStamp: 'not-a-timestamp' })?.TimeStamp).toBe(0);
    expect(parseTransactionRow({ TimeStamp: -1 })?.TimeStamp).toBe(0);
    expect(parseTransactionRow({ TimeStamp: null })?.TimeStamp).toBe(0);

    expect(parseInternalTransactionRow({ BlockTimestamp: '0x6afaf4b4' })?.BlockTimestamp).toBe(
      1794831540
    );
    expect(parseInternalTransactionRow({ BlockTimestamp: '1794831540' })?.BlockTimestamp).toBe(
      1794831540
    );
    expect(parseInternalTransactionRow({ BlockTimestamp: 1794831540 })?.BlockTimestamp).toBe(
      1794831540
    );
    expect(parseInternalTransactionRow({ BlockTimestamp: 'bad' })?.BlockTimestamp).toBe(0);
  });

  it('parses hex and numeric TxType values accurately', () => {
    expect(parseTransactionRow({ TxType: '0x0' })?.TxType).toBe(TransactionType.Coinbase);
    expect(parseTransactionRow({ TxType: '0x1' })?.TxType).toBe(TransactionType.Attest);
    expect(parseTransactionRow({ TxType: '0x2' })?.TxType).toBe(TransactionType.Transfer);
    expect(parseTransactionRow({ TxType: '0x3' })?.TxType).toBe(TransactionType.Stake);
    expect(parseTransactionRow({ TxType: 0 })?.TxType).toBe(TransactionType.Coinbase);
    expect(parseTransactionRow({ TxType: '0x99' })?.TxType).toBe(TransactionType.Transfer);
  });
});
