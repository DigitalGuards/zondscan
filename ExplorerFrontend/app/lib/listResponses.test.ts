import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseBlocksResponse,
  parseContractsResponse,
  parseEpochsData,
  parseTransactionsResponse,
} from './listResponses';

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8'));
}

describe('list response boundaries', () => {
  it('accepts a live transactions page and parses hex timestamps', () => {
    // Captured from the live /api/txs?page=1 response on 2026-12-02.
    const parsed = parseTransactionsResponse(readFixture('transactionsPage.live.json'));
    expect(parsed.total).toBe(4327);
    expect(parsed.txs).toHaveLength(1);
    expect(parsed.txs[0]?.TimeStamp).toBe(0x6b0fbcc8);
    expect(parsed.txs[0]?.BlockNumber).toBe('93508');
  });

  it('accepts hydrated transaction objects and hash strings in a live blocks page', () => {
    // Captured from the live /api/blocks response for block 0x16d44 on 2026-12-02.
    const parsed = parseBlocksResponse(readFixture('blocksPage.live.json'));
    expect(parsed.total).toBe(600);
    expect(parsed.blocks).toHaveLength(1);
    expect(parsed.blocks[0]?.transactions).toEqual([
      '0xaa33ad553649637ac54d9c7761c12d62726a729edc8e658f5528f1d7738042b6',
    ]);

    const hashOnly = parseBlocksResponse({
      blocks: [
        {
          number: '0x1',
          timestamp: '0x6b0fbcc8',
          hash: '0xabc',
          transactions: ['0x111', { hash: '0x222' }, { noHash: true }, 42],
        },
      ],
      total: 1,
    });
    expect(hashOnly.blocks[0]?.transactions).toEqual(['0x111', '0x222']);
  });

  it('accepts the contract response without a database ID', () => {
    const row = { address: 'contract', creatorAddress: 'creator', isToken: false };
    expect(parseContractsResponse({ response: [row], total: 1 })).toEqual({
      response: [row],
      total: 1,
    });
  });

  it.each([
    null,
    { response: [null], total: 1 },
    { response: [], total: '1' },
    {
      response: [{ address: 'contract', creatorAddress: 'creator', isToken: false, decimals: {} }],
      total: 1,
    },
  ])('rejects malformed contract response %p', (value) => {
    expect(() => parseContractsResponse(value)).toThrow('Invalid contracts response');
  });

  it('accepts epoch rows and preserves all values', () => {
    const value = {
      epochs: [
        {
          epoch: '1',
          timestamp: 2,
          status: 'finalized',
          validatorsCount: 3,
          activeCount: 3,
          totalStaked: '1000',
        },
      ],
      total: 1,
      finalizedEpoch: '1',
      justifiedEpoch: '1',
    };
    expect(parseEpochsData(value)).toEqual(value);
  });

  it.each([null, [], { epochs: [null], total: 1, finalizedEpoch: '1', justifiedEpoch: '1' }])(
    'rejects malformed epoch response %p',
    (value) => {
      expect(() => parseEpochsData(value)).toThrow('Invalid epochs response');
    }
  );
});
