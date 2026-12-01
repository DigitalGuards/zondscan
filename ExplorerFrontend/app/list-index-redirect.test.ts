import { permanentRedirect } from 'next/navigation';
import BlocksIndexPage from './blocks/page';
import EpochsIndexPage from './epochs/page';
import PendingIndexPage from './pending/page';

jest.mock('next/navigation', () => ({
  permanentRedirect: jest.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  }),
}));

it.each([
  ['/blocks/1', BlocksIndexPage],
  ['/epochs/1', EpochsIndexPage],
  ['/pending/1', PendingIndexPage],
])('sends the bare list address to %s', (target, page) => {
  expect(() => page()).toThrow(`NEXT_REDIRECT ${target}`);
  expect(permanentRedirect).toHaveBeenCalledWith(target);
});
