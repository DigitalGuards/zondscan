import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('server-only', () => ({}));

import type { ExplorerFetch } from './address-page-data';
import { loadAddressPageData, resolveQnsName } from './address-page-data';
import { classifyStoredVerification } from '../../lib/storedVerification';

const CHECKSUMMED_ADDRESS =
  'QaaaAAaaaAAaAaaAaAAAAaAAAaAaAaAAaAaaAaaaaAAAAAAAAaAAAAaAaAAaaAAaaaaAaAAAAaaAaAAaaaaaaAaAAaaaaAaAaaaaAaaaAAAAaAAAAaAaAaaAAAaAaaaAA';

function jsonResponse(status: number, payload: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(payload),
  };
}

function aggregatePayload() {
  return {
    address: { balance: 12.5 },
    rank: 7,
    transactions_by_address: [],
    internal_transactions_by_address: [],
    contract_code: null,
    response: null,
  };
}

describe('QNS address page loading', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, QNS_INTERNAL_TOKEN: '' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each(['set', 'empty', 'unset'])(
    'uses only the configured server token for both QNS routes: %s',
    async (setting) => {
      const token = randomBytes(32).toString('hex');
      if (setting === 'set') {
        process.env.QNS_INTERNAL_TOKEN = token;
      } else if (setting === 'unset') {
        delete process.env.QNS_INTERNAL_TOKEN;
      }
      const calls: Array<{ input: string; init: Parameters<ExplorerFetch>[1] }> = [];
      const fetcher: ExplorerFetch = (input, init) => {
        calls.push({ input, init });
        return Promise.resolve(
          jsonResponse(
            200,
            input.includes('/qns/')
              ? { address: CHECKSUMMED_ADDRESS, name: 'alice.qrl' }
              : aggregatePayload()
          )
        );
      };

      await loadAddressPageData('alice.qrl', '/handler', fetcher);
      await loadAddressPageData(CHECKSUMMED_ADDRESS, '/handler', fetcher);
      await loadAddressPageData(CHECKSUMMED_ADDRESS, '/handler', fetcher);

      const qnsCalls = calls.filter(({ input }) => input.includes('/qns/'));
      expect(qnsCalls).toHaveLength(3);
      for (const { init } of qnsCalls) {
        expect(init?.headers).toEqual(
          setting === 'set' ? { 'X-QNS-Internal-Token': token } : undefined
        );
      }
      expect(qnsCalls[0]?.init?.cache).toBe('no-store');
      expect(qnsCalls[1]?.init?.next).toEqual({ revalidate: 60 });
      expect(qnsCalls[2]?.init?.next).toEqual({ revalidate: 60 });
      expect(qnsCalls[1]?.input).toBe(qnsCalls[2]?.input);
      expect(qnsCalls[1]?.init?.headers).toEqual(qnsCalls[2]?.init?.headers);
      for (const { init } of calls.filter(({ input }) => input.includes('/address/aggregate/'))) {
        expect(init).toEqual({ next: { revalidate: 10 } });
      }
    }
  );

  it.each(['response', 'body'])(
    'bounds a hanging reverse %s to 1500 ms alongside the aggregate',
    async (phase) => {
      jest.useFakeTimers();
      let releaseAggregate!: (value: ReturnType<typeof jsonResponse>) => void;
      const aggregate = new Promise<ReturnType<typeof jsonResponse>>((resolve) => {
        releaseAggregate = resolve;
      });
      let reverseSignal: AbortSignal | null | undefined;
      const fetcher = jest.fn<ExplorerFetch>((input, init) => {
        if (input.includes('/qns/reverse/')) {
          reverseSignal = init?.signal;
          return phase === 'response'
            ? new Promise(() => {})
            : Promise.resolve({ ok: true, status: 200, json: () => new Promise(() => {}) });
        }
        return aggregate;
      });
      let settled = false;
      const loading = loadAddressPageData(CHECKSUMMED_ADDRESS, '/handler', fetcher).then(
        (result) => {
          settled = true;
          return result;
        }
      );

      expect(fetcher.mock.calls.map(([input]) => input)).toEqual([
        `/handler/address/aggregate/${CHECKSUMMED_ADDRESS}`,
        `/handler/qns/reverse/${CHECKSUMMED_ADDRESS}`,
      ]);
      await jest.advanceTimersByTimeAsync(1000);
      releaseAggregate(jsonResponse(200, aggregatePayload()));
      await jest.advanceTimersByTimeAsync(499);
      expect(settled).toBe(false);
      expect(reverseSignal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);

      await expect(loading).resolves.toEqual({
        ok: true,
        address: CHECKSUMMED_ADDRESS,
        qnsName: undefined,
        addressData: aggregatePayload(),
      });
      expect(reverseSignal?.aborted).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    }
  );

  it.each([true, false])(
    'retains the requested address after an aggregate failure with primary name=%s',
    async (hasName) => {
      const fetcher: ExplorerFetch = (input) =>
        Promise.resolve(
          input.includes('/qns/reverse/')
            ? jsonResponse(hasName ? 200 : 404, { address: CHECKSUMMED_ADDRESS, name: 'alice.qrl' })
            : jsonResponse(502, {})
        );

      const result = await loadAddressPageData(CHECKSUMMED_ADDRESS, '/handler', fetcher);

      expect(result).toEqual({
        ok: false,
        kind: 'address-data',
        address: CHECKSUMMED_ADDRESS,
        name: hasName ? 'alice.qrl' : undefined,
        detail: 'Failed to load address data.',
      });
    }
  );

  it('normalizes the name, resolves first, and aggregates only the returned canonical address', async () => {
    const calls: Array<{ input: string; init: Parameters<ExplorerFetch>[1] }> = [];
    const fetcher: ExplorerFetch = (input, init) => {
      calls.push({ input, init });
      if (calls.length === 1) {
        return Promise.resolve(
          jsonResponse(200, {
            name: 'moscowchill.qrl',
            address: CHECKSUMMED_ADDRESS,
          })
        );
      }
      return Promise.resolve(jsonResponse(200, aggregatePayload()));
    };

    const result = await loadAddressPageData('MoscowChill.QRL', '/handler/', fetcher);

    expect(calls.map((call) => call.input)).toEqual([
      '/handler/qns/resolve/moscowchill.qrl',
      `/handler/address/aggregate/${CHECKSUMMED_ADDRESS}`,
    ]);
    expect(calls[0]?.init).toEqual({ cache: 'no-store' });
    expect(calls[1]?.init).toEqual({ next: { revalidate: 10 } });
    expect(result).toMatchObject({
      ok: true,
      qnsName: 'moscowchill.qrl',
      address: CHECKSUMMED_ADDRESS,
    });
  });

  it.each(['café.qrl', 'alice..qrl', 'xn--name.qrl'])(
    'does not issue a request for invalid QNS input %s',
    async (input) => {
      let requests = 0;
      const fetcher: ExplorerFetch = () => {
        requests += 1;
        return Promise.resolve(jsonResponse(500, {}));
      };

      const result = await loadAddressPageData(input, '/handler', fetcher);

      expect(result).toMatchObject({ ok: false, kind: 'qns-invalid' });
      expect(requests).toBe(0);
    }
  );

  it('does not issue a request when the QNS backend URL is unconfigured', async () => {
    let requests = 0;
    const fetcher: ExplorerFetch = () => {
      requests += 1;
      return Promise.resolve(jsonResponse(500, {}));
    };

    const result = await loadAddressPageData('moscowchill.qrl', undefined, fetcher);

    expect(result).toEqual({
      ok: false,
      kind: 'qns-unconfigured',
      name: 'moscowchill.qrl',
      detail: 'QNS resolution is not configured',
    });
    expect(requests).toBe(0);
  });

  it.each([
    [
      400,
      { error: 'invalid QNS name' },
      'qns-invalid',
      'The QNS service rejected this name as invalid.',
    ],
    [
      503,
      { error: 'QNS resolution is not configured' },
      'qns-unconfigured',
      'QNS resolution is not configured',
    ],
    [
      404,
      { error: 'QNS name has no address record', name: 'moscowchill.qrl' },
      'qns-missing',
      'QNS name has no address record',
    ],
    [502, { error: 'QNS resolution failed' }, 'qns-upstream', 'QNS resolution failed upstream.'],
  ] as const)('stops after a %i resolver response', async (status, payload, kind, detail) => {
    const calls: string[] = [];
    const fetcher: ExplorerFetch = (input) => {
      calls.push(input);
      return Promise.resolve(jsonResponse(status, payload));
    };

    const result = await loadAddressPageData('moscowchill.qrl', '/handler', fetcher);

    expect(result).toMatchObject({ ok: false, kind, detail });
    expect(calls).toEqual(['/handler/qns/resolve/moscowchill.qrl']);
  });

  it.each([
    {
      name: 'different.qrl',
      address: CHECKSUMMED_ADDRESS,
    },
    {
      name: 'moscowchill.qrl',
      address: `Q${'a'.repeat(128)}`,
    },
    {
      name: 'moscowchill.qrl',
      address: `Q${'Ab'.repeat(64)}`,
    },
  ])('rejects a malformed successful resolver payload before aggregation', async (payload) => {
    const calls: string[] = [];
    const fetcher: ExplorerFetch = (input) => {
      calls.push(input);
      return Promise.resolve(jsonResponse(200, payload));
    };

    const result = await loadAddressPageData('moscowchill.qrl', '/handler', fetcher);

    expect(result).toMatchObject({ ok: false, kind: 'qns-upstream' });
    expect(calls).toHaveLength(1);
  });

  it('loads a direct address with its verified primary name using the same handler and fetcher', async () => {
    const calls: Array<{ input: string; init: Parameters<ExplorerFetch>[1] }> = [];
    const fetcher: ExplorerFetch = (input, init) => {
      calls.push({ input, init });
      if (input.includes('/qns/reverse/')) {
        return Promise.resolve(
          jsonResponse(200, { address: CHECKSUMMED_ADDRESS, name: 'moscowchill.qrl' })
        );
      }
      return Promise.resolve(jsonResponse(200, aggregatePayload()));
    };

    const result = await loadAddressPageData(`0X${'A'.repeat(128)}`, '/handler/', fetcher);

    expect(result).toEqual({
      ok: true,
      address: CHECKSUMMED_ADDRESS,
      qnsName: 'moscowchill.qrl',
      addressData: aggregatePayload(),
    });
    expect(calls).toEqual([
      {
        input: `/handler/address/aggregate/${CHECKSUMMED_ADDRESS}`,
        init: { next: { revalidate: 10 } },
      },
      {
        input: `/handler/qns/reverse/${CHECKSUMMED_ADDRESS}`,
        init: { next: { revalidate: 60 }, signal: expect.any(AbortSignal) },
      },
    ]);
  });

  it.each([404, 429, 502, 503, 504])(
    'keeps the address page unchanged after reverse status %i',
    async (status) => {
      const fetcher: ExplorerFetch = (input) =>
        Promise.resolve(
          input.includes('/qns/reverse/')
            ? jsonResponse(status, { error: 'QNS lookup unavailable' })
            : jsonResponse(200, aggregatePayload())
        );

      const result = await loadAddressPageData(CHECKSUMMED_ADDRESS, '/handler', fetcher);

      expect(result).toEqual({
        ok: true,
        address: CHECKSUMMED_ADDRESS,
        qnsName: undefined,
        addressData: aggregatePayload(),
      });
    }
  );

  it.each(['transport', 'json'])('silently ignores a reverse %s failure', async (failure) => {
    const fetcher: ExplorerFetch = (input) => {
      if (input.includes('/qns/reverse/')) {
        if (failure === 'transport') return Promise.reject(new Error('offline'));
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.reject(new Error('invalid JSON')),
        });
      }
      return Promise.resolve(jsonResponse(200, aggregatePayload()));
    };

    const result = await loadAddressPageData(CHECKSUMMED_ADDRESS, '/handler', fetcher);

    expect(result).toEqual({
      ok: true,
      address: CHECKSUMMED_ADDRESS,
      qnsName: undefined,
      addressData: aggregatePayload(),
    });
  });

  it.each([
    {},
    { address: CHECKSUMMED_ADDRESS, name: '' },
    { address: CHECKSUMMED_ADDRESS, name: 'alice.eth' },
    { address: CHECKSUMMED_ADDRESS, name: 'café.qrl' },
    { address: CHECKSUMMED_ADDRESS, name: 'ALICE.QRL' },
    { address: `Q${'1'.repeat(128)}`, name: 'alice.qrl' },
    { address: `Q${'a'.repeat(128)}`, name: 'alice.qrl' },
  ])('ignores a malformed successful reverse response: %j', async (payload) => {
    const fetcher: ExplorerFetch = (input) =>
      Promise.resolve(
        input.includes('/qns/reverse/')
          ? jsonResponse(200, payload)
          : jsonResponse(200, aggregatePayload())
      );

    const result = await loadAddressPageData(CHECKSUMMED_ADDRESS, '/handler', fetcher);

    expect(result).toEqual({
      ok: true,
      address: CHECKSUMMED_ADDRESS,
      qnsName: undefined,
      addressData: aggregatePayload(),
    });
  });

  it('preserves explicit null verification fields as an invalid record', async () => {
    const payload = {
      ...aggregatePayload(),
      contract_code: {
        address: CHECKSUMMED_ADDRESS,
        contractCode: '',
        verified: true,
        verificationRecordSchema: null,
        compilerProvenance: null,
        sourceBundleDigest: null,
      },
    };
    const result = await loadAddressPageData(CHECKSUMMED_ADDRESS, '/handler', () =>
      Promise.resolve(jsonResponse(200, payload))
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected address data');
    expect(result.addressData.contract_code).toMatchObject({
      verificationRecordSchema: null,
      compilerProvenance: null,
      sourceBundleDigest: null,
    });
    expect(classifyStoredVerification(result.addressData.contract_code ?? {})).toBe(
      'invalid-recorded'
    );
  });

  it('preserves hex transaction timestamps, internal call fields, and contract totalSupply', async () => {
    const payload = {
      ...aggregatePayload(),
      transactions_by_address: [
        {
          InOut: 0,
          TxType: '0x2',
          TxHash: '0xaa33ad553649637ac54d9c7761c12d62726a729edc8e658f5528f1d7738042b6',
          TimeStamp: '0x6b0fbcc8',
          Amount: '0.000000000000000000',
          BlockNumber: '93508',
        },
      ],
      internal_transactions_by_address: [
        {
          Type: 'CALL',
          CallType: 'call',
          Hash: '0x290777a90cb2a80e4aa51d65972fa9240d645818ee6491d7c3e2acb9c52f1553',
          From: CHECKSUMMED_ADDRESS,
          To: CHECKSUMMED_ADDRESS,
          Input: '0x',
          Output: '0x',
          Value: 2.23875,
          Gas: '0x15a73',
          GasUsed: '0x5208',
          AddressFunctionIdentifier: '',
          AmountFunctionIdentifier: '0x0',
          BlockTimestamp: '0x6afaf4b4',
          TraceAddress: [1, 0],
        },
      ],
      contract_code: {
        address: CHECKSUMMED_ADDRESS,
        contractCode: '',
        isToken: true,
        totalSupply: '1000000000000000000000',
        verified: false,
      },
    };
    const result = await loadAddressPageData(CHECKSUMMED_ADDRESS, '/handler', () =>
      Promise.resolve(jsonResponse(200, payload))
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected address data');
    expect(result.addressData.transactions_by_address[0]?.TimeStamp).toBe(0x6b0fbcc8);
    expect(result.addressData.internal_transactions_by_address[0]).toMatchObject({
      Type: 'CALL',
      Gas: '0x15a73',
      GasUsed: '0x5208',
      Output: '0x',
      BlockTimestamp: 0x6afaf4b4,
    });
    expect(result.addressData.contract_code?.totalSupply).toBe('1000000000000000000000');
  });
});

describe('resolveQnsName error boundaries', () => {
  it('maps timeout and rate-limit responses to temporary upstream errors', async () => {
    const timeout = await resolveQnsName('alice.qrl', '/handler', () =>
      Promise.resolve(jsonResponse(504, { error: 'QNS resolution timed out' }))
    );
    const rateLimited = await resolveQnsName('alice.qrl', '/handler', () =>
      Promise.resolve(jsonResponse(429, { error: 'rate limit exceeded' }))
    );

    expect(timeout).toMatchObject({ kind: 'qns-upstream', detail: 'QNS resolution timed out.' });
    expect(rateLimited).toMatchObject({
      kind: 'qns-upstream',
      detail: 'Too many QNS lookups were requested. Try again shortly.',
    });
  });
});
