import { redirect } from 'next/navigation';

/** The list lives at /epochs/<page>. The bare address leads to the first page. */
export default function EpochsIndexPage(): never {
  redirect('/epochs/1');
}
