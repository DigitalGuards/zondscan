import { pageTitle, canonicalUrl } from '../lib/site';
import { isArray, isRecord } from '../lib/guards';
import config from "../../config";
import RichlistClient from "./richlist-client";
import type { Metadata } from 'next';
import { sharedMetadata } from '../lib/seo/metaData';


export const metadata: Metadata = {
  ...sharedMetadata,
  title: pageTitle('Rich List'),
  description:
    'Explore the top wallets by balance on the Quantum Resistant Ledger Proof-of-Stake network. Discover which addresses hold the most value in our rich list.',
  alternates: {
    ...sharedMetadata.alternates,
    canonical: canonicalUrl('/richlist'),
  },
  openGraph: {
    ...sharedMetadata.openGraph,
    title: pageTitle('Rich List'),
    description:
      'Explore the top wallets by balance on the Quantum Resistant Ledger Proof-of-Stake network. Discover which addresses hold the most value in our rich list.',
    url: canonicalUrl('/richlist'),
  },
  twitter: {
    ...sharedMetadata.twitter,
    title: pageTitle('Rich List'),
    description:
      'Explore the top wallets by balance on the Quantum Resistant Ledger Proof-of-Stake network. Discover which addresses hold the most value in our rich list.',
  },
};


// Render on demand (don't prerender at build, which would require backend
// availability during `npm run build`). The fetch revalidate window below
// is what does the heavy lifting under traffic.
export const dynamic = 'force-dynamic';

export default async function RichlistPage(): Promise<JSX.Element> {
  // Richlist changes slowly (balance rankings), 30 s revalidate is plenty
  // fresh and keeps a single backend call serving N concurrent pageloads.
  const response = await fetch(config.handlerUrl + "/richlist", { next: { revalidate: 30 } });
  if (!response.ok) {
    throw new Error('Failed to load richlist data');
  }
  const data: unknown = await response.json();
  const richlist =
    isRecord(data) && isArray(data.richlist)
      ? data.richlist.flatMap((entry) =>
          isRecord(entry) &&
          typeof entry.id === 'string' &&
          (typeof entry.balance === 'string' || typeof entry.balance === 'number')
            ? [
                {
                  id: entry.id,
                  balance: entry.balance,
                  isContract: typeof entry.isContract === 'boolean' ? entry.isContract : undefined,
                  firstSeen: typeof entry.firstSeen === 'number' ? entry.firstSeen : undefined,
                  supplyPercent:
                    typeof entry.supplyPercent === 'number' ? entry.supplyPercent : undefined,
                },
              ]
            : []
        )
      : [];
  return (
    <main aria-labelledby="richlist-heading">
      <h1 id="richlist-heading" className="sr-only">QRL 2.0 Rich List</h1>
      <RichlistClient richlist={richlist} />
    </main>
  );
}
