import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import axios from 'axios';
import { isRecord } from './guards';
import { fetchPendingTransactionStatus, pendingStatusPollInterval } from './pendingTransaction';

jest.mock('axios');
const hash = `0x${'a'.repeat(64)}`;
const httpError = (status: number, data = {}) => ({ response: { status, data } });

let get: jest.SpiedFunction<typeof axios.get>;

beforeEach(() => {
  jest.resetAllMocks();
  get = jest.spyOn(axios, 'get');
  jest
    .mocked(axios.isAxiosError)
    .mockImplementation((error) => isRecord(error) && Boolean(error.response));
});

it('honors an explicit mined tombstone without a second upstream request', async () => {
  get.mockRejectedValueOnce(httpError(404, { status: 'mined' }));
  expect(await fetchPendingTransactionStatus(hash)).toEqual({ status: 'mined' });
  expect(get).toHaveBeenCalledTimes(1);
});

it.each([500, 503, 504, 429])('keeps a failed detail lookup retryable (%s)', async (status) => {
  get.mockRejectedValueOnce(httpError(404)).mockRejectedValueOnce(httpError(status));
  const result = await fetchPendingTransactionStatus(hash);
  expect(result.status).toBe('unavailable');
  expect(pendingStatusPollInterval(result.status)).toBe(5000);
  get
    .mockRejectedValueOnce(httpError(404))
    .mockResolvedValueOnce({ data: { response: { TxHash: hash } } });
  expect(await fetchPendingTransactionStatus(hash)).toEqual({ status: 'mined' });
});

it('requires both endpoints to report absence before displaying dropped', async () => {
  get.mockRejectedValueOnce(httpError(404)).mockRejectedValueOnce(httpError(404));
  const result = await fetchPendingTransactionStatus(hash);
  expect(result.status).toBe('dropped');
  expect(pendingStatusPollInterval(result.status)).toBe(false);
});

it('keeps network failures and malformed responses unavailable', async () => {
  get.mockRejectedValueOnce(new Error('offline'));
  expect(await fetchPendingTransactionStatus(hash)).toEqual({ status: 'unavailable' });
  get.mockResolvedValueOnce({ data: {} });
  expect(await fetchPendingTransactionStatus(hash)).toEqual({ status: 'unavailable' });
});

it('preserves pending data and recipient metadata for server and client callers', async () => {
  const transaction = { hash, status: 'pending', accessList: [] };
  const targetContract = { name: 'Example' };
  get.mockResolvedValueOnce({ data: { transaction, targetContract } });
  expect(await fetchPendingTransactionStatus(hash)).toEqual({
    status: 'pending',
    transaction,
    targetContract,
  });
  expect(pendingStatusPollInterval('pending')).toBe(5000);
});

it('accepts a real waiting transaction with null accessList, blockNumber, blockHash and transactionIndex', async () => {
  // Captured from the live /api/pending-transactions answer on 2026-12-01.
  const live: unknown = JSON.parse(
    readFileSync(join(__dirname, '__fixtures__/pendingTransaction.live.json'), 'utf8')
  );
  expect(live).toMatchObject({
    transaction: { accessList: null, blockNumber: null, blockHash: null, transactionIndex: null },
  });
  get.mockResolvedValueOnce({ data: live });
  const result = await fetchPendingTransactionStatus(hash);
  expect(result.status).toBe('pending');
  expect(result.transaction?.accessList).toEqual([]);
  expect(result.transaction?.blockNumber).toBeUndefined();
  expect(result.transaction?.lastSeen).toBe(1796119014);
});

it('still rejects values the backend never sends', async () => {
  const base = { hash, status: 'pending' };
  for (const bad of [{ accessList: 'x' }, { blockNumber: 5 }, { blockHash: '0x1' }, { lastSeen: '1' }]) {
    get.mockResolvedValueOnce({ data: { transaction: { ...base, ...bad } } });
    expect((await fetchPendingTransactionStatus(hash)).status).toBe('unavailable');
  }
});
