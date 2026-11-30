import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GasClient from './gas-client';

jest.mock('../components/useDisplayCurrency', () => ({
  useDisplayCurrency: () => ({ format: () => '$0.00' }),
}));
jest.mock('../components/PreferencesProvider', () => ({
  usePreferences: () => ({ preferences: { timeZone: 'utc' } }),
}));

it.each([null, 60])('renders available gas data with block timing %s', (avgBlockTimeSec) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['gas-summary'], {
    avgGasPriceHex: '0x3b9aca00',
    avgGasUsedHex: '0x5208',
    avgGasLimitHex: '0x100000',
    avgBlockTimeSec,
    pendingCount: 7,
    lastBlockNumberHex: '0x2a',
    lastGasUsedHex: '0x5208',
    lastGasLimitHex: '0x100000',
    gasPriceHistogram: [],
  });
  client.setQueryData(['gas-history', '24h'], {
    range: '24h',
    data: [
      {
        blockNumber: 41,
        timestamp: 1796065000,
        gasUsed: '0x5208',
        gasLimit: '0x100000',
        baseFeePerGas: '0x7',
        baseFeeBurnedWei: '147000',
        priorityTipsWei: '21000',
        txCount: 1,
      },
      {
        blockNumber: 42,
        timestamp: 1796065060,
        gasUsed: '0x5208',
        gasLimit: '0x100000',
        baseFeePerGas: '0x7',
        baseFeeBurnedWei: '147000',
        priorityTipsWei: '42000',
        txCount: 2,
      },
    ],
  });
  try {
    const html = renderToStaticMarkup(<QueryClientProvider client={client}><GasClient /></QueryClientProvider>);
    expect(html).toContain('Avg Gas Price');
    expect(html).toContain('1.00 Shor');
    expect(html).toContain('Mempool Size');
    expect(html).toContain('>7<');
    expect(html).toContain('Base Fee Burned (24h)');
    expect(html).toContain('294,000 Planck');
    expect(html).toContain('Priority Tips (24h)');
    expect(html).toContain('63,000 Planck');
    expect(html).toContain('Base Fee Burn vs Priority Tips per Block');
    expect(html).toMatch(avgBlockTimeSec === null ? /Avg Block Time<\/p><p[^>]*>-<\/p>/ : /Avg Block Time<\/p><p[^>]*>60\.0s<\/p>/);
  } finally {
    client.clear();
  }
});
