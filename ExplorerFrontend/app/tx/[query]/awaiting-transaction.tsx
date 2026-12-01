'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { fetchPendingTransactionStatus } from '@/app/lib/pendingTransaction';
import { AWAIT_POLL_MS, nextAwaitAction } from './awaiting-action';

/**
 * Shown for a well-formed transaction hash that the explorer does not know yet.
 * Checks again every few seconds and moves on to the waiting view or the
 * confirmed page when the transaction shows up.
 */
export default function AwaitingTransaction({ hash }: { hash: string }): JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async (): Promise<void> => {
      const { status } = await fetchPendingTransactionStatus(hash);
      if (cancelled) return;
      const action = nextAwaitAction(status, Date.now() - startedAt);
      if (action === 'open-pending') {
        const target = `/pending/tx/${hash}`;
        if (pathname === target) router.refresh();
        else router.replace(target);
      } else if (action === 'open-confirmed') {
        router.refresh();
        timer = setTimeout(() => void check(), AWAIT_POLL_MS);
      } else if (action === 'give-up') {
        setGaveUp(true);
      } else {
        timer = setTimeout(() => void check(), AWAIT_POLL_MS);
      }
    };
    timer = setTimeout(() => void check(), AWAIT_POLL_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [hash, pathname, router]);

  if (gaveUp) {
    return (
      <div className="container mx-auto px-4">
        <div className="bg-red-900/20 border border-red-500/50 rounded-xl p-6 shadow-lg mt-6">
          <h2 className="text-red-500 font-semibold mb-2">Transaction Not Found</h2>
          <p className="text-text-secondary">
            The explorer has not seen this transaction. It may not have been sent, or it was dropped.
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
