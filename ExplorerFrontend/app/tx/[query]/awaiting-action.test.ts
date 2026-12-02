import { AWAIT_GIVE_UP_MS, awaitEnd, isDefiniteAnswer, nextAwaitAction } from './awaiting-action';

it('opens the waiting view as soon as the transaction is pending', () => {
  expect(nextAwaitAction('pending', 0)).toBe('open-pending');
  expect(nextAwaitAction('pending', AWAIT_GIVE_UP_MS * 2)).toBe('open-pending');
});

it('opens the confirmed page when the transaction is mined', () => {
  expect(nextAwaitAction('mined', 8000)).toBe('open-confirmed');
});

it.each(['dropped', 'unavailable'] as const)('keeps waiting on %s until the time is up', (status) => {
  expect(nextAwaitAction(status, 0)).toBe('wait');
  expect(nextAwaitAction(status, AWAIT_GIVE_UP_MS - 1)).toBe('wait');
  expect(nextAwaitAction(status, AWAIT_GIVE_UP_MS)).toBe('give-up');
});

it('ends with "could not check" when no check gave a definite answer', () => {
  expect(awaitEnd(false)).toBe('could-not-check');
  expect(awaitEnd(true)).toBe('not-seen');
});

it('counts pending, mined and dropped as definite answers, unavailable as none', () => {
  expect(isDefiniteAnswer('pending')).toBe(true);
  expect(isDefiniteAnswer('mined')).toBe(true);
  expect(isDefiniteAnswer('dropped')).toBe(true);
  expect(isDefiniteAnswer('unavailable')).toBe(false);
});
