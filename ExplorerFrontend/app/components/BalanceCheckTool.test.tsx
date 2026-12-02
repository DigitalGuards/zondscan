import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import BalanceCheckTool, { parseBalanceResponse } from './BalanceCheckTool';

describe('BalanceCheckTool response parsing', () => {
  it('accepts numeric balances returned by POST /getBalance', () => {
    expect(parseBalanceResponse({ balance: 65504.582621663154 })).toEqual({
      ok: true,
      formatted: '65504.582621663154 Quanta',
    });
    expect(parseBalanceResponse({ balance: 0 })).toEqual({
      ok: true,
      formatted: '0 Quanta',
    });
    expect(parseBalanceResponse({ balance: 1e-18 })).toEqual({
      ok: true,
      formatted: '0.000000000000000001 Quanta',
    });
  });

  it('accepts numeric string balances and rejects error strings or missing fields', () => {
    expect(parseBalanceResponse({ balance: '12.5' })).toEqual({
      ok: true,
      formatted: '12.5 Quanta',
    });
    expect(parseBalanceResponse({ balance: 'header not found' })).toEqual({
      ok: false,
      error: 'Address not found on the blockchain',
    });
    expect(parseBalanceResponse({ balance: 'Error connecting to node' })).toEqual({
      ok: false,
      error: 'Error connecting to node',
    });
    expect(parseBalanceResponse({ balance: -1 })).toEqual({
      ok: false,
      error: 'Address not found on the blockchain',
    });
    expect(parseBalanceResponse(null)).toEqual({
      ok: false,
      error: 'Address not found on the blockchain',
    });
  });

  it('renders the balance checker form markup', () => {
    const html = renderToStaticMarkup(<BalanceCheckTool />);
    expect(html).toContain('Account Balance Checker');
    expect(html).toContain('Check Balance');
  });
});
