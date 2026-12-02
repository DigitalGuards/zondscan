import 'server-only';
import { cache } from 'react';
import { isRecord, isArray, isStringRecord } from '../../lib/guards';
import type { AddressData, CompilerProvenance, ContractData } from '@/app/types';
import {
  parseInternalTransactionRow,
  parseTransactionRow,
} from '../../lib/addressAggregateParser';
import { decodeToHex, formatAddress } from '../../lib/helpers';
import { canonicalizeQrlAddress } from '../../lib/qrlAddress';
import { hasQnsSuffix, normalizeQnsName } from '../../lib/qns';
import { qnsRequestHeaders } from '../../lib/qnsRequest';

interface ExplorerFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

type ExplorerRequestInit = RequestInit & {
  next?: { revalidate?: number };
};

export type ExplorerFetch = (
  input: string,
  init?: ExplorerRequestInit
) => Promise<ExplorerFetchResponse>;

export type QnsResolutionErrorKind =
  'qns-invalid' | 'qns-unconfigured' | 'qns-missing' | 'qns-upstream';

export type QnsResolutionResult =
  | { ok: true; name: string; address: string }
  | {
      ok: false;
      kind: QnsResolutionErrorKind;
      name?: string;
      detail: string;
    };

export type AddressPageLoadResult =
  | {
      ok: true;
      address: string;
      qnsName?: string;
      addressData: AddressData;
    }
  | {
      ok: false;
      kind: QnsResolutionErrorKind | 'invalid-query' | 'address-data';
      address?: string;
      name?: string;
      detail: string;
    };

const QNS_NOT_CONFIGURED = 'QNS resolution is not configured';
const QNS_CHAIN_MISMATCH = 'QNS deployment does not match the connected chain';
const QNS_REGISTRY_UNAVAILABLE = 'QNS registry is unavailable on the connected chain';
const QNS_NO_RESOLVER = 'QNS name has no resolver';
const QNS_NO_ADDRESS = 'QNS name has no address record';

function defaultFetch(input: string, init?: ExplorerRequestInit): Promise<ExplorerFetchResponse> {
  return fetch(input, init);
}

function handlerBase(handlerUrl: string | undefined): string | null {
  const base = handlerUrl?.trim().replace(/\/+$/, '');
  return base || null;
}

async function readJson(response: ExplorerFetchResponse): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function payloadError(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  return typeof payload.error === 'string' ? payload.error : null;
}

/**
 * Resolve one already-routable QNS input through the configured backend.
 * Success is accepted only when both returned fields match the public route
 * contract exactly.
 */
export async function resolveQnsName(
  input: string,
  handlerUrl: string | undefined,
  fetcher: ExplorerFetch = defaultFetch
): Promise<QnsResolutionResult> {
  const name = normalizeQnsName(input);
  if (!name) {
    return {
      ok: false,
      kind: 'qns-invalid',
      detail: 'Invalid QNS name. Use the conservative ASCII .qrl name format.',
    };
  }

  const base = handlerBase(handlerUrl);
  if (!base) {
    return {
      ok: false,
      kind: 'qns-unconfigured',
      name,
      detail: QNS_NOT_CONFIGURED,
    };
  }

  let response: ExplorerFetchResponse;
  try {
    response = await fetcher(`${base}/qns/resolve/${encodeURIComponent(name)}`, {
      cache: 'no-store',
      ...qnsRequestHeaders(),
    });
  } catch {
    return {
      ok: false,
      kind: 'qns-upstream',
      name,
      detail: 'QNS resolution failed before the explorer received a response.',
    };
  }

  const payload = await readJson(response);
  if (response.ok && response.status === 200) {
    if (
      !isRecord(payload) ||
      typeof payload.name !== 'string' ||
      typeof payload.address !== 'string'
    ) {
      return {
        ok: false,
        kind: 'qns-upstream',
        name,
        detail: 'QNS resolution returned a malformed response.',
      };
    }

    const returnedName = normalizeQnsName(payload.name);
    const canonicalAddress = canonicalizeQrlAddress(payload.address);
    if (
      returnedName !== name ||
      payload.name !== name ||
      canonicalAddress === null ||
      payload.address !== canonicalAddress
    ) {
      return {
        ok: false,
        kind: 'qns-upstream',
        name,
        detail: 'QNS resolution returned an invalid name or address.',
      };
    }

    return { ok: true, name, address: canonicalAddress };
  }

  const error = payloadError(payload);
  if (response.status === 400) {
    return {
      ok: false,
      kind: 'qns-invalid',
      name,
      detail: 'The QNS service rejected this name as invalid.',
    };
  }
  if (response.status === 404) {
    return {
      ok: false,
      kind: 'qns-missing',
      name,
      detail:
        error === QNS_NO_RESOLVER || error === QNS_NO_ADDRESS
          ? error
          : 'QNS name has no resolver or address record',
    };
  }
  if (response.status === 503) {
    return {
      ok: false,
      kind: 'qns-unconfigured',
      name,
      detail:
        error === QNS_NOT_CONFIGURED ||
        error === QNS_CHAIN_MISMATCH ||
        error === QNS_REGISTRY_UNAVAILABLE
          ? error
          : 'QNS resolution is unavailable on this explorer deployment',
    };
  }

  let detail = 'QNS resolution failed upstream.';
  if (response.status === 429) {
    detail = 'Too many QNS lookups were requested. Try again shortly.';
  } else if (response.status === 504) {
    detail = 'QNS resolution timed out.';
  }
  return { ok: false, kind: 'qns-upstream', name, detail };
}

export function reverseQnsAddress(
  address: string,
  handlerUrl: string | undefined,
  fetcher: ExplorerFetch = defaultFetch
): Promise<string | undefined> {
  return fetchReverseQnsAddress(address, handlerUrl, fetcher);
}

// Normalize default arguments before React memoization so metadata and the page
// share this lookup within a request.
const fetchReverseQnsAddress = cache(
  async (
    address: string,
    handlerUrl: string | undefined,
    fetcher: ExplorerFetch
  ): Promise<string | undefined> => {
    const base = handlerBase(handlerUrl);
    if (!base) return undefined;

    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<undefined>((resolve) => {
      timeout = setTimeout(() => {
        resolve(undefined);
        controller.abort();
      }, 1500);
    });

    try {
      // Bound the entire lookup, including JSON reads and cache waits.
      return await Promise.race([
        deadline,
        (async () => {
          const response = await fetcher(`${base}/qns/reverse/${encodeURIComponent(address)}`, {
            next: { revalidate: 60 },
            signal: controller.signal,
            ...qnsRequestHeaders(),
          });
          if (!response.ok || response.status !== 200) return undefined;

          const payload = await readJson(response);
          if (
            !isRecord(payload) ||
            typeof payload.name !== 'string' ||
            typeof payload.address !== 'string'
          ) {
            return undefined;
          }
          const name = normalizeQnsName(payload.name);
          if (
            !name ||
            payload.name !== name ||
            canonicalizeQrlAddress(payload.address) !== address ||
            payload.address !== address
          ) {
            return undefined;
          }
          return name;
        })(),
      ]);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timeout);
    }
  }
);

function formatGasQuantity(value: unknown): string {
  if (typeof value === 'number') return `0x${value.toString(16)}`;
  if (typeof value === 'string' && value.length > 0) return `0x${value}`;
  return '0x0';
}

function parseCompilerProvenance(value: unknown): CompilerProvenance | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  if (
    typeof value.schema !== 'string' ||
    typeof value.kind !== 'string' ||
    typeof value.buildId !== 'string' ||
    typeof value.executionDigest !== 'string' ||
    !isArray(value.components)
  ) {
    return undefined;
  }
  const components = value.components.flatMap((c) =>
    isRecord(c) && typeof c.name === 'string' && typeof c.sha256 === 'string'
      ? [{ name: c.name, sha256: c.sha256 }]
      : []
  );
  return {
    schema: value.schema,
    kind: value.kind,
    buildId: value.buildId,
    executionDigest: value.executionDigest,
    components,
  };
}

function parseContractData(raw: unknown): ContractData | null {
  if (!isRecord(raw)) return null;
  const contract: ContractData = {
    creatorAddress: typeof raw.creatorAddress === 'string' ? raw.creatorAddress : '',
    address: typeof raw.address === 'string' ? raw.address : '',
    contractCode: typeof raw.contractCode === 'string' ? raw.contractCode : '',
    creationTransaction: typeof raw.creationTransaction === 'string' ? raw.creationTransaction : '',
    isToken: typeof raw.isToken === 'boolean' ? raw.isToken : false,
    status: typeof raw.status === 'string' ? raw.status : '',
    decimals: typeof raw.decimals === 'number' ? raw.decimals : 0,
    name: typeof raw.name === 'string' ? raw.name : '',
    symbol: typeof raw.symbol === 'string' ? raw.symbol : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    verified: typeof raw.verified === 'boolean' ? raw.verified : false,
  };

  const optionalStrings = [
    'creatorAddressProvenance',
    'contractCodeSha256',
    'creationBlockNumber',
    'creationBlockHash',
    'chainId',
    'totalSupply',
    'tokenStandard',
    'metadataURI',
    'metadataName',
    'metadataDescription',
    'metadataImage',
    'metadataExternalURL',
    'metadataFetchedAt',
    'metadataFetchError',
    'sourceCode',
    'abi',
    'contractName',
    'compilerVersion',
    'verificationArtifactDigest',
    'primarySourcePath',
    'evmVersion',
    'constructorArguments',
    'license',
    'verificationMethod',
    'verifiedAt',
    'aiExplanation',
    'aiExplanationAt',
    'aiExplanationModel',
    'aiExplanationSourceDigest',
  ] as const;
  for (const key of optionalStrings) {
    const val = raw[key];
    if (typeof val === 'string') contract[key] = val;
  }
  if (typeof raw.genesisContract === 'boolean') contract.genesisContract = raw.genesisContract;
  if (typeof raw.hasERC165 === 'boolean') contract.hasERC165 = raw.hasERC165;
  if (typeof raw.viaIR === 'boolean') contract.viaIR = raw.viaIR;
  if (typeof raw.optimizationEnabled === 'boolean') {
    contract.optimizationEnabled = raw.optimizationEnabled;
  }
  if (typeof raw.optimizationRuns === 'number') contract.optimizationRuns = raw.optimizationRuns;
  if (isStringRecord(raw.imports)) contract.imports = raw.imports;
  if (isStringRecord(raw.libraries)) contract.libraries = raw.libraries;

  if (raw.verificationRecordSchema === null || typeof raw.verificationRecordSchema === 'string') {
    contract.verificationRecordSchema = raw.verificationRecordSchema;
  }
  const provenance = parseCompilerProvenance(raw.compilerProvenance);
  if (provenance !== undefined) {
    contract.compilerProvenance = provenance;
  }
  if (raw.sourceBundleDigest === null || typeof raw.sourceBundleDigest === 'string') {
    contract.sourceBundleDigest = raw.sourceBundleDigest;
  }

  return contract;
}

async function fetchAddressData(
  address: string,
  handlerUrl: string | undefined,
  fetcher: ExplorerFetch
): Promise<AddressData | null> {
  const base = handlerBase(handlerUrl);
  if (!base) return null;

  try {
    const response = await fetcher(`${base}/address/aggregate/${address}`, {
      next: { revalidate: 10 },
    });
    if (!response.ok) return null;

    const payload = await response.json();
    if (!isRecord(payload)) return null;

    const rawTxs = isArray(payload.transactions_by_address) ? payload.transactions_by_address : [];
    const transactions = rawTxs
      .map((transaction) => {
        if (!isRecord(transaction)) return null;
        const parsed = parseTransactionRow(transaction);
        if (!parsed) return null;
        return {
          ...parsed,
          gasUsedStr:
            typeof transaction.gasUsedStr === 'string' && transaction.gasUsedStr
              ? transaction.gasUsedStr
              : formatGasQuantity(transaction.gasUsed),
          gasPriceStr:
            typeof transaction.gasPriceStr === 'string' && transaction.gasPriceStr
              ? transaction.gasPriceStr
              : formatGasQuantity(transaction.gasPrice),
        };
      })
      .filter((tx): tx is NonNullable<typeof tx> => tx !== null);

    const rawInternalTxs = isArray(payload.internal_transactions_by_address)
      ? payload.internal_transactions_by_address
      : [];
    const internalTransactions = rawInternalTxs
      .map(parseInternalTransactionRow)
      .filter((tx): tx is NonNullable<typeof tx> => tx !== null);

    let contractCode = parseContractData(payload.contract_code);
    if (
      contractCode &&
      contractCode.contractCode &&
      isRecord(payload.contract_code)
    ) {
      const creatorBytes = payload.contract_code.contractCreatorAddress;
      const addressBytes = payload.contract_code.contractAddress;
      const rawCreatorAddress =
        typeof creatorBytes === 'string' ? `0x${decodeToHex(creatorBytes)}` : '0x0';
      contractCode = {
        ...contractCode,
        decodedCreatorAddress: formatAddress(rawCreatorAddress),
        decodedContractAddress:
          typeof addressBytes === 'string'
            ? formatAddress(`0x${decodeToHex(addressBytes)}`)
            : '0x0',
        contractSize: Math.ceil((contractCode.contractCode.length * 3) / 4),
      };
    }

    const addressBalance =
      isRecord(payload.address) && typeof payload.address.balance === 'number'
        ? payload.address.balance
        : 0;

    const addressData: AddressData = {
      address: { balance: addressBalance },
      rank: typeof payload.rank === 'number' ? payload.rank : 0,
      transactions_by_address: transactions,
      internal_transactions_by_address: internalTransactions,
      contract_code: contractCode,
      response: payload.response,
    };
    if (typeof payload.transactions_count === 'number') {
      addressData.transactions_count = payload.transactions_count;
    }
    if (typeof payload.internal_transactions_count === 'number') {
      addressData.internal_transactions_count = payload.internal_transactions_count;
    }
    if (typeof payload.first_seen === 'number') {
      addressData.first_seen = payload.first_seen;
    }
    if (typeof payload.last_seen === 'number') {
      addressData.last_seen = payload.last_seen;
    }

    return addressData;
  } catch (error) {
    console.error('Error fetching address data:', error);
    return null;
  }
}

/**
 * Resolve a route query, then load its aggregate. QNS names cannot reach the
 * aggregate endpoint until the resolver returns an independently validated
 * canonical address.
 */
export async function loadAddressPageData(
  query: string,
  handlerUrl: string | undefined,
  fetcher: ExplorerFetch = defaultFetch
): Promise<AddressPageLoadResult> {
  const normalizedName = normalizeQnsName(query);
  let address: string;
  let qnsName: string | undefined;

  if (normalizedName) {
    const resolution = await resolveQnsName(normalizedName, handlerUrl, fetcher);
    if (!resolution.ok) return resolution;
    address = resolution.address;
    qnsName = resolution.name;
  } else {
    if (hasQnsSuffix(query)) {
      return {
        ok: false,
        kind: 'qns-invalid',
        detail: 'Invalid QNS name. Use the conservative ASCII .qrl name format.',
      };
    }
    const canonicalAddress = canonicalizeQrlAddress(query);
    if (!canonicalAddress) {
      return {
        ok: false,
        kind: 'invalid-query',
        detail: 'Invalid or unsupported QRL address or QNS name.',
      };
    }
    address = canonicalAddress;
  }

  const [addressData, reverseName] = await Promise.all([
    fetchAddressData(address, handlerUrl, fetcher),
    normalizedName ? undefined : reverseQnsAddress(address, handlerUrl, fetcher),
  ]);
  qnsName ??= reverseName;
  if (!addressData) {
    return {
      ok: false,
      kind: 'address-data',
      address: normalizedName ? undefined : address,
      name: qnsName,
      detail: 'Failed to load address data.',
    };
  }

  return { ok: true, address, qnsName, addressData };
}
