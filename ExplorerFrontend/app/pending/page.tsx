import { permanentRedirect } from 'next/navigation';

/** The list lives at /pending/<page>. The bare address leads to the first page. */
export default function PendingIndexPage(): never {
  permanentRedirect('/pending/1');
}
