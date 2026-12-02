import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseAddressAggregate } from '../lib/addressAggregateParser';
import { parseTransactionsResponse } from '../lib/listResponses';
import TimeDisplay from './TimeDisplay';

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, '..', 'lib', '__fixtures__', name), 'utf8'));
}

describe('TimeDisplay with parsed live API payloads', () => {
  it('renders a real ISO datetime for parsed transaction and internal-call timestamps', () => {
    const txsPage = parseTransactionsResponse(readFixture('transactionsPage.live.json'));
    const txHtml = renderToStaticMarkup(<TimeDisplay timestamp={txsPage.txs[0]?.TimeStamp} relative />);
    expect(txHtml).toContain('dateTime="2026-12-02T06:38:00.000Z"');
    expect(txHtml).not.toContain('Unknown');

    const agg = parseAddressAggregate(readFixture('addressAggregate.live.json'));
    const itxHtml = renderToStaticMarkup(
      <TimeDisplay timestamp={agg.internal_transactions_by_address?.[0]?.BlockTimestamp} />
    );
    expect(itxHtml).toContain('dateTime="2026-11-16T12:19:00.000Z"');
    expect(itxHtml).not.toContain('Unknown');
  });

  it('renders Unknown only when a timestamp is missing or zero', () => {
    expect(renderToStaticMarkup(<TimeDisplay timestamp={0} />)).toContain('Unknown');
    expect(renderToStaticMarkup(<TimeDisplay timestamp={null} />)).toContain('Unknown');
  });
});
