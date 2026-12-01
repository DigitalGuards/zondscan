import { permanentRedirect } from 'next/navigation';

/** The list lives at /blocks/<page>. The bare address leads to the first page. */
export default function BlocksIndexPage(): never {
  permanentRedirect('/blocks/1');
}
