import CopyButton from "../../components/CopyButton";
import AddressFingerprint from "../../components/AddressFingerprint";
import QRCodeButton from "../../components/QRCodeButton";
import ContractTabs from "../../components/ContractTabs";
import VerifiedBadge from "../../components/VerifiedBadge";
import Badge from "../../components/Badge";
import { trustedContractMetadataABI } from "../../components/ContractMetadataProvenanceNotice";
import LiveAddressStats from "./live-address-stats";
import type { AddressAggregateResponse } from "./address-tabs";
import AddressTabs from "./address-tabs";
import type { AddressData } from "@/app/types";
import Link from "next/link";
import Breadcrumbs from "../../components/Breadcrumbs";
import { compactQrlAddress } from "../../lib/helpers";
import { canonicalizeQrlAddress } from "../../lib/qrlAddress";
import ResolvedQnsIdentity from "./resolved-qns-identity";

interface AddressViewProps {
    addressData: AddressData;
    addressSegment: string;
    qnsName?: string;
}

const AddressDisplay = ({ address }: { address: string }): JSX.Element => {
    return (
        <AddressFingerprint
            address={address}
            className="text-sm lg:text-base font-mono text-text-secondary"
        />
    );
};

export default function AddressView({ addressData, addressSegment, qnsName }: AddressViewProps): JSX.Element {
    const { rank } = addressData;

    // One aggregate object for every client part of the page that keeps
    // itself live (header stats and the tab bar). They poll through the same
    // query, so they must be seeded with the same data.
    const initialAggregate: AddressAggregateResponse = {
        address: { balance: addressData.address.balance },
        transactions_by_address: addressData.transactions_by_address || [],
        transactions_count:
            typeof addressData.transactions_count === 'number'
                ? addressData.transactions_count
                : (addressData.transactions_by_address?.length ?? 0),
        internal_transactions_by_address: addressData.internal_transactions_by_address || [],
        ...(typeof addressData.internal_transactions_count === 'number'
            ? { internal_transactions_count: addressData.internal_transactions_count }
            : {}),
        ...(typeof addressData.first_seen === 'number' ? { first_seen: addressData.first_seen } : {}),
        ...(typeof addressData.last_seen === 'number' ? { last_seen: addressData.last_seen } : {}),
    };

    let addressType = "";
    let addressIcon = null;
    const contractData = addressData.contract_code;
    const creatorAddress = contractData?.creatorAddress
        ? canonicalizeQrlAddress(contractData.creatorAddress) ?? contractData.creatorAddress
        : '';

    if (contractData && contractData.contractCode) {
        addressType = "Contract";
        addressIcon = (
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 md:h-6 md:w-6 text-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
            </svg>
        );
    } else if (addressSegment.startsWith("Q2")) {
        addressType = "Dilithium Address";
        addressIcon = (
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 md:h-6 md:w-6 text-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
        );
    } else if (addressSegment.startsWith("Q")) {
        addressType = "QRL Address";
        addressIcon = (
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 md:h-6 md:w-6 text-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
        );
    } else {
        addressType = "Address";
        addressIcon = (
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 md:h-6 md:w-6 text-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
            </svg>
        );
    }

    // Visually-hidden h1 anchors the main landmark for assistive tech;
    // the visible heading is the address text itself (rendered below
    // via AddressDisplay), which doesn't carry semantic heading weight.
    const addressHeadingId = 'address-page-heading';
    // addressIcon is rendered both desktop + mobile; tag both so the
    // duplicate doesn't get announced as two graphics.
    const decorativeIcon = addressIcon ? (
        <span aria-hidden="true">{addressIcon}</span>
    ) : null;

    const isContract = Boolean(contractData && contractData.contractCode);
    const trustedAbi = trustedContractMetadataABI(contractData ?? undefined);

    return (
        <main className="detail-content" aria-labelledby={addressHeadingId}>
            <h1 id={addressHeadingId} className="sr-only">
                {qnsName
                    ? `${qnsName} resolves to ${addressSegment}`
                    : `${addressType || 'Address'} ${addressSegment}`}
            </h1>
            <Breadcrumbs items={[
                { label: 'Address', translateLabel: true },
                {
                    label: qnsName ?? compactQrlAddress(addressSegment),
                    fullLabel: qnsName ? undefined : addressSegment,
                },
            ]} />
            <section
                aria-labelledby={addressHeadingId}
                className="relative overflow-hidden card mb-5 md:mb-6"
            >
                <div className="p-4 md:p-6 lg:p-7">
                    {/* Header */}
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5 pb-5 border-b border-border">
                        <div className="flex items-start lg:items-center gap-3.5 min-w-0">
                            <div className="hidden sm:flex shrink-0 items-center justify-center w-11 h-11 rounded-xl bg-accent/10 border border-accent/20">
                                {decorativeIcon}
                            </div>
                            <div className="flex-1 min-w-0">
                                <div className="flex items-center flex-wrap gap-2">
                                    <div className="sm:hidden">{decorativeIcon}</div>
                                    <span className="eyebrow">{addressType}</span>
                                    {contractData?.verified && <VerifiedBadge record={contractData} />}
                                </div>
                                {qnsName ? (
                                    <ResolvedQnsIdentity name={qnsName} address={addressSegment} />
                                ) : (
                                    <div className="flex flex-col lg:flex-row lg:items-center mt-1.5 gap-2">
                                        <AddressDisplay address={addressSegment} />
                                        {addressSegment && (
                                            <div className="flex items-center gap-2 lg:ml-3">
                                                <CopyButton value={addressSegment} label="Copy address" />
                                                <QRCodeButton address={addressSegment} />
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                        <div className="flex items-center gap-2 self-start lg:self-center shrink-0">
                            <Badge variant="brand" size="md">Rank #{rank}</Badge>
                        </div>
                    </div>

                    {/* Stats Grid */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 md:gap-4">
                        <LiveAddressStats
                            // Same per-address reset as AddressTabs below.
                            key={addressSegment}
                            address={addressSegment}
                            initialAggregate={initialAggregate}
                        />
                    </div>

                    {/* Contract Information */}
                    {contractData && contractData.contractCode && (
                        <section aria-labelledby="contract-info-heading" className="mt-5">
                            <div className="card-simple p-4 md:p-5 space-y-4">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h3 id="contract-info-heading" className="font-display text-base md:text-lg font-semibold text-text-primary">
                                            {contractData.tokenStandard === 'ERC-721'
                                                ? 'NFT Collection'
                                                : contractData.tokenStandard === 'ERC-1155'
                                                  ? 'Multi-Token Collection'
                                                  : contractData.isToken
                                                    ? 'Token Contract'
                                                    : 'Contract'} Information
                                        </h3>
                                        {contractData.verified && (
                                            <VerifiedBadge record={contractData} />
                                        )}
                                    </div>
                                    <Badge variant={contractData.status === "0x1" ? "success" : "error"} dot>
                                        {contractData.status === "0x1" ? "Deployed" : "Failed"}
                                    </Badge>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                                    {/* Creator Address */}
                                    <div className="well p-3">
                                        <div className="kpi-label mb-1.5">Creator Address</div>
                                        <div className="flex items-center gap-2 min-w-0">
                                            {creatorAddress ? (
                                                <>
                                                    <Link href={`/address/${creatorAddress}`} className="text-accent hover:text-accent-hover min-w-0 truncate">
                                                        <AddressDisplay address={creatorAddress} />
                                                    </Link>
                                                    <div className="shrink-0">
                                                        <CopyButton value={creatorAddress} label="Copy address" size="sm" />
                                                    </div>
                                                </>
                                            ) : (
                                                <span className="text-xs text-text-muted">Unknown</span>
                                            )}
                                        </div>
                                    </div>

                                    {/* Creation Transaction */}
                                    <div className="well p-3">
                                        <div className="kpi-label mb-1.5">Creation Transaction</div>
                                        <div className="flex items-center gap-2 min-w-0">
                                            {contractData.creationTransaction ? (
                                                <>
                                                    <Link href={`/tx/${contractData.creationTransaction}`} className="text-xs font-mono text-accent hover:text-accent-hover truncate min-w-0">
                                                        {contractData.creationTransaction}
                                                    </Link>
                                                    <div className="shrink-0">
                                                        <CopyButton value={contractData.creationTransaction} label="Copy hash" size="sm" />
                                                    </div>
                                                </>
                                            ) : (
                                                <span className="text-xs text-text-muted">Unknown</span>
                                            )}
                                        </div>
                                    </div>

                                    {/* Contract Size */}
                                    <div className="well p-3">
                                        <div className="kpi-label mb-1.5">Bytecode Size</div>
                                        <div className="text-sm font-mono font-medium text-text-primary tabular-nums">
                                            {Math.floor(contractData.contractCode.length * 0.75).toLocaleString('en-US')} bytes
                                        </div>
                                    </div>

                                    {/* Token / NFT Information */}
                                    {contractData.isToken && (
                                        <>
                                            {contractData.tokenStandard && (
                                                <div className="well p-3">
                                                    <div className="kpi-label mb-1.5">Token Standard</div>
                                                    <div className="text-sm font-mono font-medium text-text-primary">
                                                        {contractData.tokenStandard.replace(/^ERC-/, 'QRC-')}
                                                    </div>
                                                </div>
                                            )}
                                            <div className="well p-3">
                                                <div className="kpi-label mb-1.5">
                                                    {contractData.tokenStandard === 'ERC-20' || !contractData.tokenStandard ? 'Token Name' : 'Collection Name'}
                                                </div>
                                                <div className="text-sm font-medium text-text-primary truncate">
                                                    {contractData.name || 'Unknown'}
                                                    {contractData.symbol ? ` (${contractData.symbol})` : ''}
                                                </div>
                                            </div>
                                            {(contractData.tokenStandard === 'ERC-20' || !contractData.tokenStandard) && (
                                                <div className="well p-3">
                                                    <div className="kpi-label mb-1.5">Token Decimals</div>
                                                    <div className="text-sm font-mono font-medium text-text-primary">
                                                        {contractData.decimals || '0'}
                                                    </div>
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>

                                <ContractTabs contractData={contractData} />
                            </div>
                        </section>
                    )}
                </div>
            </section>

            {/* Unified activity tab bar */}
            <AddressTabs
                key={addressSegment}
                address={addressSegment}
                initialAggregate={initialAggregate}
                isContract={isContract}
                contractAbi={trustedAbi}
            />
        </main>
    );
}
