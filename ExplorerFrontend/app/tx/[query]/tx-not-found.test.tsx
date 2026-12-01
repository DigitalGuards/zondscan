import { renderToStaticMarkup } from 'react-dom/server';
import { usePathname } from 'next/navigation';
import TxNotFound from './tx-not-found';

jest.mock('next/navigation', () => ({
  usePathname: jest.fn(),
  useRouter: () => ({ replace: jest.fn(), refresh: jest.fn() }),
}));

const hash = `0x${'a'.repeat(64)}`;

it.each([`/tx/${hash}`, `/pending/tx/${hash}`])('waits for a well-formed hash at %s', (path) => {
  jest.mocked(usePathname).mockReturnValue(path);
  expect(renderToStaticMarkup(<TxNotFound />)).toContain(
    'Waiting for the network to pick this transaction up'
  );
});

it('shows the normal not-found content for anything else', () => {
  jest.mocked(usePathname).mockReturnValue('/tx/0x1234');
  const html = renderToStaticMarkup(<TxNotFound />);
  expect(html).toContain('Page not found');
  expect(html).not.toContain('Waiting for the network');
});
