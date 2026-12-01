import { SITE_NAME, pageTitle, CANONICAL_ORIGIN } from '../../lib/site';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import TransactionView from './transaction-view';
import QnsNodeView from './qns-node-view';
import AwaitingTransaction from './awaiting-transaction';
import { resolveUnknownHash } from './hash-fallback';
import type {
  AccessListEntry,
  ContractMeta,
  InternalTx,
  TokenTransferInfo,
  TransactionDetails,
  TxLog,
} from '@/app/types';
import { isArray, isRecord } from '@/app/lib/guards';
import { sharedMetadata } from '@/app/lib/seo/metaData';
import { isTxHash } from '@/app/lib/helpers';
import config from '../../../config';

interface PageProps {
  params: Promise<{ query: string }>;
}

// Per-tx metadata so shared /tx/<hash> links surface a meaningful title +
// description in OG / Twitter previews. We deliberately don't fetch the
// tx body here (adds latency to crawlers + harms the page TTFB); a
// truncated hash + a stable description is enough for link previews.
// Mirrors the shape already used on /block/:n and /address/:addr.
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const resolvedParams = await params;
  const txHash = resolvedParams.query;
  const shortHash = txHash.length > 16
    ? `${txHash.slice(0, 10)}...${txHash.slice(-6)}`
    : txHash;
  const canonicalUrl = `${CANONICAL_ORIGIN}/tx/${txHash}`;
  const title = pageTitle(`Transaction ${shortHash}`);
  const description = `View detailed information for QRL 2.0 transaction ${shortHash}. See from / to, value, gas, decoded events, and contract calls.`;

  return {
    ...sharedMetadata,
    title,
    description,
    alternates: {
      ...sharedMetadata.alternates,
      canonical: canonicalUrl,
    },
    openGraph: {
      ...sharedMetadata.openGraph,
      title,
      description,
      url: canonicalUrl,
      siteName: SITE_NAME,
      type: 'website',
    },
    twitter: {
      ...sharedMetadata.twitter,
      title,
      description,
    },
  };
}

function stringField(record: Record<string, unknown>, key: string): string {
  const val = record[key];
  return typeof val === 'string' ? val : '';
}

function nonEmptyString(record: Record<string, unknown>, key: string): string | undefined {
  const val = record[key];
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

function isEmptyTransaction(txRecord: Record<string, unknown>): boolean {
  const value = nonEmptyString(txRecord, 'Value');
  const blockNumber = nonEmptyString(txRecord, 'BlockNumber');
  return !nonEmptyString(txRecord, 'TxHash') &&
         !nonEmptyString(txRecord, 'From') &&
         !nonEmptyString(txRecord, 'To') &&
         (!value || value === '0x0') &&
         (!blockNumber || blockNumber === '0x0');
}

function parseAccessList(value: unknown): AccessListEntry[] | undefined {
  if (!isArray(value)) return undefined;
  const entries: AccessListEntry[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.address !== 'string') continue;
    const keys = isArray(item.storageKeys)
      ? item.storageKeys.filter((k): k is string => typeof k === 'string')
      : [];
    entries.push({ address: item.address, storageKeys: keys });
  }
  return entries.length > 0 ? entries : undefined;
}

function parseContractMeta(value: unknown): ContractMeta | undefined {
  if (!isRecord(value)) return undefined;
  return {
    name: typeof value.name === 'string' ? value.name : undefined,
    symbol: typeof value.symbol === 'string' ? value.symbol : undefined,
    tokenStandard: typeof value.tokenStandard === 'string' ? value.tokenStandard : undefined,
    verified: typeof value.verified === 'boolean' ? value.verified : undefined,
    contractName: typeof value.contractName === 'string' ? value.contractName : undefined,
    abi: typeof value.abi === 'string' ? value.abi : undefined,
    provenanceStatus:
      typeof value.provenanceStatus === 'string' ? value.provenanceStatus : undefined,
  };
}

function parseContractCreated(value: unknown): TransactionDetails['contractCreated'] {
  if (!isRecord(value) || typeof value.address !== 'string') return undefined;
  return {
    address: value.address,
    isToken: typeof value.isToken === 'boolean' ? value.isToken : false,
    name: stringField(value, 'name'),
    symbol: stringField(value, 'symbol'),
    decimals: typeof value.decimals === 'number' ? value.decimals : 0,
    tokenStandard: typeof value.tokenStandard === 'string' ? value.tokenStandard : undefined,
  };
}

function parseTokenTransfers(value: unknown): TokenTransferInfo[] | undefined {
  if (!isArray(value)) return undefined;
  const rows: TokenTransferInfo[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    rows.push({
      contractAddress: stringField(item, 'contractAddress'),
      from: stringField(item, 'from'),
      to: stringField(item, 'to'),
      amount: stringField(item, 'amount'),
      tokenName: stringField(item, 'tokenName'),
      tokenSymbol: stringField(item, 'tokenSymbol'),
      tokenDecimals: typeof item.tokenDecimals === 'number' ? item.tokenDecimals : 0,
      tokenStandard: typeof item.tokenStandard === 'string' ? item.tokenStandard : undefined,
      tokenID: typeof item.tokenID === 'string' ? item.tokenID : undefined,
      logIndex: typeof item.logIndex === 'string' ? item.logIndex : undefined,
    });
  }
  return rows;
}

function parseTxLogs(value: unknown): TxLog[] | undefined {
  if (!isArray(value)) return undefined;
  const rows: TxLog[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const topics = isArray(item.topics)
      ? item.topics.filter((t): t is string => typeof t === 'string')
      : [];
    rows.push({
      address: stringField(item, 'address'),
      topics,
      data: stringField(item, 'data'),
      logIndex: stringField(item, 'logIndex'),
      removed: typeof item.removed === 'boolean' ? item.removed : undefined,
      contract: parseContractMeta(item.contract),
    });
  }
  return rows;
}

function parseInternalTxs(value: unknown): InternalTx[] | undefined {
  if (!isArray(value)) return undefined;
  const rows: InternalTx[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const traceAddress = isArray(item.traceAddress)
      ? item.traceAddress.filter((n): n is number => typeof n === 'number')
      : [];
    rows.push({
      type: stringField(item, 'type'),
      callType: stringField(item, 'callType'),
      from: stringField(item, 'from'),
      to: stringField(item, 'to'),
      input: stringField(item, 'input'),
      output: stringField(item, 'output'),
      value: typeof item.value === 'number' ? item.value : 0,
      valueWei: typeof item.valueWei === 'string' ? item.valueWei : undefined,
      gas: stringField(item, 'gas'),
      gasUsed: stringField(item, 'gasUsed'),
      traceAddress,
    });
  }
  return rows;
}

class TransactionNotFoundError extends Error {}

async function getTransaction(txHash: string): Promise<TransactionDetails> {
  // Validate transaction hash format
  if (!isTxHash(txHash)) {
    throw new Error('Invalid transaction hash format');
  }

  // The backend bundles `latestBlock` (from sync_state, dynamic) with the
  // tx record (immutable once mined) in the same payload. Caching the whole
  // response froze `latestBlock` for 60 s, so a freshly-mined tx viewed
  // mid-cache-window showed a stale confirmation count (e.g. "1 Confirmation")
  // and a refresh after expiry would jump dozens higher. Always fetch fresh.
  const response = await fetch(`${config.handlerUrl}/tx/${txHash}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new TransactionNotFoundError('Transaction not found');
    }
    throw new Error('Failed to fetch transaction details');
  }

  const data: unknown = await response.json();

  // Check if we have a valid transaction response
  if (!isRecord(data) || !isRecord(data.response) || isEmptyTransaction(data.response)) {
    throw new Error('Transaction not found');
  }

  const txRecord = data.response;

  // Helper function to handle hex values
  const ensureHexString = (value: string | null | undefined): string => {
    if (!value) return '0x0';
    return value.startsWith('0x') ? value : `0x${value}`;
  };

  const blockNumberHex = nonEmptyString(txRecord, 'BlockNumber');
  const blockTimestampHex = nonEmptyString(txRecord, 'BlockTimestamp');
  const nonceHex = nonEmptyString(txRecord, 'Nonce');

  const transaction: TransactionDetails = {
    hash: stringField(txRecord, 'TxHash'),
    blockNumber: blockNumberHex ? parseInt(blockNumberHex, 16) : 0,
    from: stringField(txRecord, 'From'),
    to: stringField(txRecord, 'To'),
    value: ensureHexString(nonEmptyString(txRecord, 'Value')),
    timestamp: blockTimestampHex ? parseInt(blockTimestampHex, 16) : 0,
    gasUsed: nonEmptyString(txRecord, 'GasUsed'),
    gasLimit: nonEmptyString(txRecord, 'GasLimit'),
    gasPrice: nonEmptyString(txRecord, 'EffectiveGasPrice') ?? nonEmptyString(txRecord, 'GasPrice'),
    maxFeePerGas: nonEmptyString(txRecord, 'MaxFeePerGas'),
    maxPriorityFeePerGas: nonEmptyString(txRecord, 'MaxPriorityFeePerGas'),
    accessList: parseAccessList(txRecord.AccessList),
    baseFeeBurnedWei: nonEmptyString(txRecord, 'BaseFeeBurnedWei'),
    priorityTipWei: nonEmptyString(txRecord, 'PriorityTipWei'),
    revertReason: nonEmptyString(txRecord, 'RevertReason'),
    descriptor: nonEmptyString(txRecord, 'Descriptor'),
    nonce: nonceHex ? parseInt(nonceHex, 16) : 0,
    latestBlock: typeof data.latestBlock === 'number' ? data.latestBlock : undefined,
    PaidFees: typeof txRecord.PaidFees === 'string' ? txRecord.PaidFees : undefined,
    contractCreated: parseContractCreated(data.contractCreated),
    tokenTransfers: parseTokenTransfers(data.tokenTransfers),
    // Indexed calldata survives RPC outages; the backend can enrich legacy gaps.
    input: typeof data.input === 'string' ? data.input : nonEmptyString(txRecord, 'Input'),
    logs: parseTxLogs(data.logs),
    targetContract: parseContractMeta(data.targetContract),
    internalTransactions: parseInternalTxs(data.internalTransactions),
    receiptStatus: typeof data.receiptStatus === 'string' ? data.receiptStatus : undefined,
  };

  return transaction;
}

async function isPendingTransaction(txHash: string): Promise<boolean> {
  try {
    const pendingResponse = await fetch(`${config.handlerUrl}/pending-transaction/${txHash}`);
    if (!pendingResponse.ok || pendingResponse.status !== 200) return false;
    const pendingData: unknown = await pendingResponse.json();
    return (
      isRecord(pendingData) &&
      isRecord(pendingData.transaction) &&
      pendingData.transaction.status === 'pending'
    );
  } catch (error) {
    console.error('Error checking pending transaction:', error);
    return false;
  }
}

export default async function TransactionPage({ params }: PageProps): Promise<JSX.Element> {
  const resolvedParams = await params;
  const txHash = resolvedParams.query;

  if (!isTxHash(txHash)) {
    return (
      <div className="container mx-auto px-4">
        <div className="bg-red-900/20 border border-red-500/50 rounded-xl p-6 shadow-lg mt-6">
          <h2 className="text-red-500 font-semibold mb-2">Invalid Transaction Hash</h2>
          <p className="text-text-secondary">
            The provided transaction hash is not in the correct format.
            Transaction hashes should start with &apos;0x&apos; followed by 64 hexadecimal characters.
          </p>
        </div>
      </div>
    );
  }

  // redirect() throws a NEXT_REDIRECT sentinel that the framework must
  // receive uncaught, keep this call outside any try/catch.
  if (await isPendingTransaction(txHash)) {
    redirect(`/pending/tx/${txHash}`);
  }

  // Constructing JSX inside the try/catch lets render-time errors escape
  // the catch block (React doesn't render synchronously), so the rule
  // react-hooks/error-boundaries flags it. Resolve the transaction first,
  // then return the JSX outside the try.
  let transaction: TransactionDetails | undefined;
  let missing = false;
  let failed = false;
  try {
    transaction = await getTransaction(txHash);
  } catch (error) {
    if (error instanceof TransactionNotFoundError) {
      missing = true;
    } else {
      console.error('Error in TransactionPage:', error);
      failed = true;
    }
  }

  if (failed) {
    return (
      <div className="container mx-auto px-4">
        <div className="bg-red-900/20 border border-red-500/50 rounded-xl p-6 shadow-lg mt-6">
          <h2 className="text-red-500 font-semibold mb-2">Transaction Details Unavailable</h2>
          <p className="text-text-secondary">
            The explorer could not retrieve this transaction. Please refresh to try again.
          </p>
        </div>
      </div>
    );
  }

  if (missing || !transaction) {
    // Block hashes and QNS name hashes share the 0x + 64 hex shape. The
    // transaction 404 is definitive, so any failed follow-up check ends at
    // the not-found page unless a follow-up check could not run.
    // redirect() stays outside try/catch.
    const fallback = await resolveUnknownHash(txHash, config.handlerUrl);
    if (fallback.kind === 'block') redirect(`/block/${fallback.number}`);
    if (fallback.kind === 'qns') return <QnsNodeView record={fallback.record} />;
    if (fallback.kind === 'unavailable') {
      return (
        <div className="container mx-auto px-4">
          <div className="bg-red-900/20 border border-red-500/50 rounded-xl p-6 shadow-lg mt-6">
            <h2 className="text-red-500 font-semibold mb-2">No transaction with this hash</h2>
            <p className="text-text-secondary">
              The explorer could not check it against blocks and QNS names right now. Please refresh to try again.
            </p>
          </div>
        </div>
      );
    }
    // A hash that is in no collection may belong to a transaction the syncer
    // has not read from the node's pool yet. Wait for it before saying not found.
    return <AwaitingTransaction hash={txHash} />;
  }
  return <TransactionView transaction={transaction} />;
}
