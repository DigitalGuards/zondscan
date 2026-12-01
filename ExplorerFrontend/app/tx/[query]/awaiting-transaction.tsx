'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import config from '../../../config';
import { fetchPendingTransactionStatus } from '@/app/lib/pendingTransaction';
import {
  AWAIT_GIVE_UP_MS,
  AWAIT_MAX_NAVIGATIONS,
  AWAIT_POLL_MS,
  awaitEnd,
  isDefiniteAnswer,
  nextAwaitAction,
  type AwaitEnd,
} from './awaiting-action';

// A hard navigation resets component state, so the clock, the answer flag and
// the navigation count live in sessionStorage, keyed by hash.
function readStore(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Private mode: the limits then apply per page load.
  }
}

/**
 * True when the index answers for the transaction, which is what the confirmed
 * page reads. The pending endpoint can report "mined" while the index still lags.
 */
async function confirmedIsIndexed(hash: string): Promise<boolean> {
  try {
    const response = await fetch(`${config.handlerUrl}/tx/${hash}`, { cache: 'no-store' });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Shown for a well-formed transaction hash that the explorer does not know yet
 * (inside the 404 boundary of /tx/<hash> and /pending/tx/<hash>). Checks again
 * every few seconds. When the transaction shows up (for the confirmed page: and
 * the index answers for it), it loads that page. The 404 boundary only resets on a new
 * path, so the load is a hard navigation.
 */
export default function AwaitingTransaction({ hash }: { hash: string }): JSX.Element {
  const pathname = usePathname();
  const [end, setEnd] = useState<AwaitEnd | null>(null);

  useEffect(() => {
    const life = { cancelled: false };
    const stopped = (): boolean => life.cancelled;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startKey = `await-start:${hash}`;
    const answerKey = `await-answered:${hash}`;
    const navKey = `await-navs:${hash}`;
    const storedStart = Number(readStore(startKey));
    const startedAt = Number.isFinite(storedStart) && storedStart > 0 ? storedStart : Date.now();
    writeStore(startKey, String(startedAt));

    const finish = (): void => {
      setEnd(awaitEnd(readStore(answerKey) === '1'));
    };
    const later = (): void => {
      timer = setTimeout(() => void check(), AWAIT_POLL_MS);
    };
    const check = async (): Promise<void> => {
      const { status } = await fetchPendingTransactionStatus(hash);
      if (stopped()) return;
      if (isDefiniteAnswer(status)) writeStore(answerKey, '1');
      const elapsed = Date.now() - startedAt;
      const action = nextAwaitAction(status, elapsed);
      if (action === 'open-pending' || action === 'open-confirmed') {
        const target = action === 'open-pending' ? `/pending/tx/${hash}` : `/tx/${hash}`;
        const navs = Number(readStore(navKey)) || 0;
        if (navs < AWAIT_MAX_NAVIGATIONS && (action === 'open-pending' || (await confirmedIsIndexed(hash)))) {
          if (stopped()) return;
          writeStore(navKey, String(navs + 1));
          if (pathname === target) window.location.reload();
          else window.location.replace(target);
          return;
        }
        if (elapsed >= AWAIT_GIVE_UP_MS) finish();
        else later();
      } else if (action === 'give-up') {
        finish();
      } else {
        later();
      }
    };
    later();
    return () => {
      life.cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [hash, pathname]);

  if (end === 'could-not-check') {
    return (
      <div className="container mx-auto px-4">
        <div className="bg-red-900/20 border border-red-500/50 rounded-xl p-6 shadow-lg mt-6">
          <h2 className="text-red-500 font-semibold mb-2">Transaction Status Unavailable</h2>
          <p className="text-text-secondary">
            The explorer could not check this transaction. Please refresh to try again.
          </p>
        </div>
      </div>
    );
  }

  if (end === 'not-seen') {
    return (
      <div className="container mx-auto px-4">
        <div className="bg-red-900/20 border border-red-500/50 rounded-xl p-6 shadow-lg mt-6">
          <h2 className="text-red-500 font-semibold mb-2">Transaction Not Found</h2>
          <p className="text-text-secondary">
            The explorer has not seen this transaction, or it is no longer in the mempool. It may
            have been dropped or replaced. Please check if a transaction with a higher gas price
            was submitted with the same nonce.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4">
      <div className="bg-background/40 border border-border rounded-xl p-6 shadow-lg mt-6" role="status">
        <p className="text-text-secondary">Waiting for the network to pick this transaction up.</p>
      </div>
    </div>
  );
}
