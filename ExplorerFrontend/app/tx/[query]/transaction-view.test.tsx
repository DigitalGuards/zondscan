import { renderToStaticMarkup } from 'react-dom/server';
import TransactionView from './transaction-view';
import type { TransactionDetails } from '@/app/types';

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined }),
}));

jest.mock('../../lib/hooks', () => ({
  useIsMobile: () => false,
}));

const confirmedTransaction: TransactionDetails = {
  hash: '0xd5e416fa509d3b157f6f5f160562cd4e4b076114f39bd7b97e1c22c0510c4dc9',
  blockNumber: 194338,
  latestBlock: 196247,
  from: `Q${'a'.repeat(128)}`,
  to: `Q${'b'.repeat(128)}`,
  input: '0x',
  value: '0x0',
  timestamp: 1786663596,
  gasUsed: '0x14b00',
  gasPrice: '0x1',
  receiptStatus: '0x1',
};

describe('TransactionView status', () => {
  it('renders one confirmed badge in the Status row', () => {
    const html = renderToStaticMarkup(<TransactionView transaction={confirmedTransaction} />);

    expect(html.match(/>Confirmed</g)).toHaveLength(1);
    expect(html).toContain('>Status<');
    expect(html).toContain('1910 Confirmations');
    expect(html).toContain('>Transfer<');
    expect(html).toContain('aria-label="Transaction flow"');
  });

  it('retains a persisted revert and exact paid fee during receipt unavailability', () => {
    const html = renderToStaticMarkup(
      <TransactionView
        transaction={{
          ...confirmedTransaction,
          receiptStatus: '0x0',
          PaidFees: '0.000000000000147001',
        }}
      />
    );
    expect(html).toContain('>Reverted<');
    expect(html).not.toContain('>Confirmed<');
    expect(html).toContain('0.000000000000147001');
    expect(html).toContain('>Transfer<');
  });

  it('shows unavailable execution and fee when historical receipt fields are missing', () => {
    const html = renderToStaticMarkup(
      <TransactionView
        transaction={{
          ...confirmedTransaction,
          receiptStatus: undefined,
          gasUsed: undefined,
          PaidFees: undefined,
        }}
      />
    );
    expect(html).toContain('Execution status unavailable');
    expect(html).toContain('Unavailable');
    expect(html).not.toContain('>Confirmed<');
  });

  it('renders revert reason banner, EIP-1559 fee split, caps, descriptor, access list, and exact internal valueWei', () => {
    const html = renderToStaticMarkup(
      <TransactionView
        transaction={{
          ...confirmedTransaction,
          receiptStatus: '0x0',
          revertReason: 'ERC20: transfer amount exceeds balance',
          gasLimit: '0x30000',
          maxFeePerGas: '0x77359400',
          maxPriorityFeePerGas: '0x3b9aca00',
          baseFeeBurnedWei: '12000000000000',
          priorityTipWei: '3000000000000',
          descriptor: '0x010000',
          accessList: [
            {
              address: `Q${'c'.repeat(128)}`,
              storageKeys: [`0x${'1'.repeat(64)}`],
            },
          ],
          internalTransactions: [
            {
              type: 'call',
              callType: 'CALL',
              from: `Q${'a'.repeat(128)}`,
              to: `Q${'b'.repeat(128)}`,
              input: '0x',
              output: '0x',
              value: 0,
              valueWei: '500000000000000000',
              gas: '0x5208',
              gasUsed: '0x5208',
              traceAddress: [0],
            },
          ],
        }}
      />
    );

    expect(html).toContain('Execution Reverted');
    expect(html).toContain('ERC20: transfer amount exceeds balance');
    expect(html).toContain('Base Fee Burned:');
    expect(html).toContain('Priority Tip:');
    expect(html).toContain('Max Fee:');
    expect(html).toContain('Max Priority:');
    expect(html).toContain('0x010000');
    expect(html).toContain('Access List');
    expect(html).toContain('0.5 Quanta');
  });
});
