'use client';

import { usePathname } from 'next/navigation';
import { isTxHash } from '@/app/lib/helpers';
import GenericNotFound from '../../not-found';
import AwaitingTransaction from './awaiting-transaction';

/**
 * Not-found content for /tx/<hash> and /pending/tx/<hash>. The response is
 * HTTP 404. A well-formed hash gets a view that checks again by itself, since
 * a fresh transaction can be unknown to the explorer for a few seconds.
 */
export default function TxNotFound(): JSX.Element {
  const hash = usePathname().split('/').filter(Boolean).at(-1) ?? '';
  return isTxHash(hash) ? <AwaitingTransaction hash={hash} /> : <GenericNotFound />;
}
