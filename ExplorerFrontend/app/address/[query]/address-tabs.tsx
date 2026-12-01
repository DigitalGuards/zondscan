'use client';

import { isOneOf } from '../../lib/guards';
import { parseAddressAggregate } from '../../lib/addressAggregateParser';

import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery, type DefinedUseQueryResult } from '@tanstack/react-query';
import axios from 'axios';
import type { InternalTransaction, Transaction } from '@/app/types';
import config from '../../../config';
import TabPillBar from '../../components/TabPillBar';
import TransactionsPanel from './panels/transactions-panel';
import InternalPanel from './panels/internal-panel';
import TokenTransfersPanel from './panels/token-transfers-panel';
import TokensPanel from './panels/tokens-panel';
import NftsPanel from './panels/nfts-panel';
import ApprovalsPanel from './panels/approvals-panel';
import WithdrawalsPanel from './panels/withdrawals-panel';
import ContractLogsPanel from './panels/contract-logs-panel';
import { setUrlParams } from '../../lib/use-url-param';

/**
 * Single unified tab bar that replaces the old stacked HoldingsDisplay +
 * TanStackTable sections under the address header. Active tab persists in
 * the URL via `?tab=`. Each panel is mounted lazily on first activation and
 * then kept in the React tree (hidden via the `hidden` attribute), so
 * pagination + filter state survive tab switches without re-fetching.
 *
 * Source-of-truth choices, deliberate:
 *   - activeTab is derived from useSearchParams every render; no local
 *     useState mirror to drift out of sync.
 *   - setUrlParams replace (not push) so tab clicks don't pollute browser
 *     history: Back returns to the previous page, not the previous tab.
 *     The shallow History-API write avoids the RSC refetch router.replace
 *     caused and preserves the panels' page params (?txPage etc.) so Back
 *     can restore them.
 *   - Per-address reset is delegated to the parent: address-view passes
 *     key={addressSegment} so React unmounts + remounts this whole
 *     component on address change. All internal state (mountedTabs,
 *     counts) resets to initial automatically, no effects needed.
 *   - mountedTabs accumulates "tabs we've ever rendered" via a useRef,
 *     mutated during render. Refs don't trigger re-renders, so this
 *     doesn't run afoul of react-hooks/set-state-in-effect the way
 *     mirroring it into useState + an effect would.
 */

const ALL_TAB_KEYS = [
  'transactions',
  'internal',
  'token-transfers',
  'tokens',
  'nfts',
  'approvals',
  'withdrawals',
  'events',
] as const;
type TabKey = (typeof ALL_TAB_KEYS)[number];

const TAB_LABEL: Record<TabKey, string> = {
  transactions: 'Transactions',
  internal: 'Internal Txns',
  'token-transfers': 'Token Transfers',
  tokens: 'Tokens (QRC-20)',
  nfts: 'NFTs',
  approvals: 'Approvals',
  withdrawals: 'Withdrawals',
  events: 'Events',
};

const parseTabKey = (raw: string | null, visibleKeys: readonly TabKey[]): TabKey => {
  if (raw && isOneOf(raw, visibleKeys)) {
    return raw;
  }
  return 'transactions';
};

/** Render an integer gas quantity (decimal or 0x-hex string, or number) as a
 *  0x-hex string. BigInt avoids the precision loss Number() suffers above
 *  2^53, matching this repo's exact-integer handling of on-chain values. The
 *  try/catch keeps a malformed value from throwing inside render (BigInt
 *  rejects non-integer input, where Number would have yielded NaN). */
const toHexQuantity = (value: string | number): string => {
  try {
    return `0x${BigInt(value).toString(16)}`;
  } catch {
    return '0x0';
  }
};

/** Subset of the `/address/aggregate` payload the address page keeps live.
 *  The server page seeds it via props; the client poll refetches the same
 *  fields. */
export interface AddressAggregateResponse {
  address?: { balance?: number };
  first_seen?: number;
  last_seen?: number;
  transactions_by_address?: Transaction[];
  transactions_count?: number;
  internal_transactions_by_address?: InternalTransaction[];
  internal_transactions_count?: number;
}

/**
 * Keeps the address page live by polling the same /address/aggregate
 * endpoint the server rendered, so a transaction mined after the user lands
 * (e.g. one they just sent from the wallet) appears on its own, with no
 * page refresh, together with the balance and activity range it changes.
 *
 * Every part of the page that shows aggregate data reads it through this
 * hook (the tab bar here, the header stats in live-address-stats). They
 * share one cache entry, keyed by the address, so the header and the
 * transaction list always come from the same response: a new transaction
 * can never sit under the balance from before it. Callers pass the same
 * server-built `initialData`, so it does not matter which of them mounts
 * first.
 *
 * The query owns the data: initialData seeds the cache from the server
 * props (first paint shows server data, no flash). Visibility-aware, same
 * TanStack Query discipline as the home/gas/validators pages (backgrounded
 * tabs go quiet). The 15s interval sits just above the backend's 10s
 * aggregate cache so each poll has a chance at fresh data.
 * refetchOnMount:'always' fires one client fetch right after hydration,
 * bypassing the page's 10s ISR to surface a tx that landed between the
 * (possibly cached) server render and the user arriving.
 */
export function useAddressAggregate(
  address: string,
  initialData: AddressAggregateResponse
): DefinedUseQueryResult<AddressAggregateResponse> {
  return useQuery<AddressAggregateResponse>({
    queryKey: ['address-aggregate', address],
    queryFn: async () => {
      const res = await axios.get<unknown>(
        `${config.handlerUrl}/address/aggregate/${address}`,
        { params: { page: 1, limit: 10 } }
      );
      return parseAddressAggregate(res.data);
    },
    initialData,
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
    refetchOnMount: 'always',
    staleTime: 0,
  });
}

interface AddressTabsProps {
  address: string;
  /** The server-rendered aggregate (first page of native and internal
   *  transactions plus their true totals); seeds the shared poll. The same
   *  object LiveAddressStats receives. */
  initialAggregate: AddressAggregateResponse;
  /** True when the address hosts deployed contract bytecode. Shows the Events tab. */
  isContract?: boolean;
  /** Verified ABI passed to the indexed contract event log decoder. */
  contractAbi?: string;
}

export default function AddressTabs({
  address,
  initialAggregate,
  isContract = false,
  contractAbi,
}: AddressTabsProps): JSX.Element {
  const searchParams = useSearchParams();

  // The query owns the data: the values below are derived straight from
  // `data`, no useState mirror. See useAddressAggregate for the polling
  // rules; the header stats read the same cache entry.
  //
  // Per-address reset is free: the parent (address-view) passes
  // key={addressSegment}, remounting this component on address change.
  const { data } = useAddressAggregate(address, initialAggregate);

  const visibleTabKeys = useMemo<readonly TabKey[]>(
    () =>
      isContract
        ? ALL_TAB_KEYS
        : ALL_TAB_KEYS.filter((key) => key !== 'events'),
    [isContract]
  );

  // Normalize gas fields to hex the same way the server page does so the CSV
  // export sees a consistent row shape. Rows that already carry a server-set
  // gasUsedStr/gasPriceStr keep it (the `||` short-circuits); only fresh
  // polled rows missing it get a computed fallback.
  const transactions = useMemo<Transaction[]>(
    () =>
      (data.transactions_by_address ?? []).map((tx) => ({
        ...tx,
        gasUsedStr: tx.gasUsedStr || (tx.gasUsed ? toHexQuantity(tx.gasUsed) : '0x0'),
        gasPriceStr: tx.gasPriceStr || (tx.gasPrice ? toHexQuantity(tx.gasPrice) : '0x0'),
      })),
    [data.transactions_by_address]
  );
  const transactionsCount = data.transactions_count ?? 0;
  const internalt = data.internal_transactions_by_address ?? [];
  const internalTransactionsCount = data.internal_transactions_count;

  const activeTab = parseTabKey(searchParams.get('tab'), visibleTabKeys);

  // Lazy mount: each tab the user has visited stays in the React tree
  // (just hidden) so its panel-local state (filter, pagination, fetched
  // data) survives tab switches without re-mounting / re-fetching. The
  // set is updated synchronously inside the click handler instead of via
  // an effect, so it doesn't trip react-hooks/set-state-in-effect. The
  // parent forces a full remount on address change via key={address}, so
  // we don't need to clear this set ourselves.
  const [mountedTabs, setMountedTabs] = useState<Set<TabKey>>(() => new Set([activeTab]));

  const setTab = useCallback((key: TabKey) => {
    setMountedTabs((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    setUrlParams({ tab: key }, 'replace');
  }, []);

  // If the URL ever flips to a tab the click handler didn't go through
  // (theoretically possible on some external navigation), fall back to
  // mounting the active tab on the fly via this OR-with-activeTab check
  // at each panel guard below.
  const isPanelMounted = (key: TabKey): boolean => mountedTabs.has(key) || key === activeTab;

  // Server-reported counts the panels surface back up to the tab bar so
  // the badges show honest totals (not capped array lengths). No reset
  // effect needed: parent's key={address} forces this component to
  // unmount + remount on address change, taking these states with it.
  const [tokenTransfersTotal, setTokenTransfersTotal] = useState<number | null>(null);
  const [tokensCount, setTokensCount] = useState<number | null>(null);
  const [nftsCount, setNftsCount] = useState<number | null>(null);
  const [approvalsCount, setApprovalsCount] = useState<number | null>(null);
  const [withdrawalsCount, setWithdrawalsCount] = useState<number | null>(null);
  const [eventsCount, setEventsCount] = useState<number | null>(null);

  const badge = (key: TabKey): string | null => {
    switch (key) {
      case 'transactions':
        return transactionsCount.toLocaleString('en-US');
      case 'internal':
        // Honest server-side count when the handler provides it; unbadged
        // against older handlers.
        return typeof internalTransactionsCount === 'number'
          ? internalTransactionsCount.toLocaleString('en-US')
          : null;
      case 'token-transfers':
        return tokenTransfersTotal === null ? null : tokenTransfersTotal.toLocaleString('en-US');
      case 'tokens':
        return tokensCount === null ? null : String(tokensCount);
      case 'nfts':
        return nftsCount === null ? null : String(nftsCount);
      case 'approvals':
        return approvalsCount === null ? null : approvalsCount.toLocaleString('en-US');
      case 'withdrawals':
        return withdrawalsCount === null ? null : withdrawalsCount.toLocaleString('en-US');
      case 'events':
        return eventsCount === null ? null : eventsCount.toLocaleString('en-US');
    }
  };

  return (
    <section aria-labelledby="address-activity-heading" className="space-y-3 md:space-y-4">
      <h2 id="address-activity-heading" className="sr-only">
        Address activity
      </h2>

      <TabPillBar
        ariaLabel="Address activity sections"
        withPanelIds
        activeKey={activeTab}
        onSelect={setTab}
        tabs={visibleTabKeys.map((key) => ({
          key,
          label: TAB_LABEL[key],
          badge: badge(key),
        }))}
      />

      <div className="overflow-hidden rounded-2xl border border-border shadow-card">
        {isPanelMounted('transactions') && (
          <div
            role="tabpanel"
            id="tabpanel-transactions"
            aria-labelledby="tab-transactions"
            hidden={activeTab !== 'transactions'}
          >
            <TransactionsPanel
              address={address}
              transactions={transactions}
              total={transactionsCount}
            />
          </div>
        )}
        {isPanelMounted('internal') && (
          <div
            role="tabpanel"
            id="tabpanel-internal"
            aria-labelledby="tab-internal"
            hidden={activeTab !== 'internal'}
          >
            <InternalPanel
              address={address}
              internalt={internalt}
              total={internalTransactionsCount}
            />
          </div>
        )}
        {isPanelMounted('token-transfers') && (
          <div
            role="tabpanel"
            id="tabpanel-token-transfers"
            aria-labelledby="tab-token-transfers"
            hidden={activeTab !== 'token-transfers'}
          >
            <TokenTransfersPanel address={address} onLoaded={setTokenTransfersTotal} />
          </div>
        )}
        {isPanelMounted('tokens') && (
          <div
            role="tabpanel"
            id="tabpanel-tokens"
            aria-labelledby="tab-tokens"
            hidden={activeTab !== 'tokens'}
          >
            <TokensPanel address={address} onLoaded={setTokensCount} />
          </div>
        )}
        {isPanelMounted('nfts') && (
          <div
            role="tabpanel"
            id="tabpanel-nfts"
            aria-labelledby="tab-nfts"
            hidden={activeTab !== 'nfts'}
          >
            <NftsPanel address={address} onLoaded={setNftsCount} />
          </div>
        )}
        {isPanelMounted('approvals') && (
          <div
            role="tabpanel"
            id="tabpanel-approvals"
            aria-labelledby="tab-approvals"
            hidden={activeTab !== 'approvals'}
          >
            <ApprovalsPanel address={address} onLoaded={setApprovalsCount} />
          </div>
        )}
        {isPanelMounted('withdrawals') && (
          <div
            role="tabpanel"
            id="tabpanel-withdrawals"
            aria-labelledby="tab-withdrawals"
            hidden={activeTab !== 'withdrawals'}
          >
            <WithdrawalsPanel address={address} onLoaded={setWithdrawalsCount} />
          </div>
        )}
        {isContract && isPanelMounted('events') && (
          <div
            role="tabpanel"
            id="tabpanel-events"
            aria-labelledby="tab-events"
            hidden={activeTab !== 'events'}
          >
            <ContractLogsPanel
              address={address}
              abi={contractAbi}
              onLoaded={setEventsCount}
            />
          </div>
        )}
      </div>
    </section>
  );
}
