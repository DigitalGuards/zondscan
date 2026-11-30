import { describe, expect, it } from '@jest/globals';
import {
  computeBalanceDeltaShor,
  formatApprovalKind,
  formatBeaconStatusLabel,
  formatShorToQuanta,
  formatWeiCompact,
  formatWeiToQuanta,
  isUnlimitedApproval,
  parseBeaconBlockTelemetryResponse,
  parseBlockWithdrawals,
  parseSyncCommitteesResponse,
  parseTokenApprovalsResponse,
  parseWithdrawalsResponse,
  sumBigIntStrings,
} from './explorerTelemetry';

describe('explorerTelemetry formatting helpers', () => {
  it('formats Shor quantities to exact Quanta strings', () => {
    expect(formatShorToQuanta(25298120)).toBe('0.025298');
    expect(formatShorToQuanta('0x18204c8')).toBe('0.025298');
    expect(formatShorToQuanta('40000012649060')).toBe('40,000.012649');
    expect(formatShorToQuanta('40000000000000')).toBe('40,000');
    expect(formatShorToQuanta('0')).toBe('0');
  });

  it('formats Wei/Planck quantities cleanly across scales', () => {
    expect(formatWeiToQuanta('1500000000000000000')).toBe('1.5');
    expect(formatWeiCompact('384650')).toEqual(['384,650', 'Planck']);
    expect(formatWeiCompact('150000000000')).toEqual(['150', 'Shor']);
    expect(formatWeiCompact('2500000000000000000')).toEqual(['2.5', 'Quanta']);
    expect(formatWeiCompact('0')).toEqual(['0', 'Planck']);
  });

  it('computes validator balance deltas accurately', () => {
    expect(computeBalanceDeltaShor('40000012649060', '40000000000000')).toEqual({
      signedQuanta: '+0.012649 Quanta',
      sign: 'positive',
    });
    expect(computeBalanceDeltaShor('39999000000000', '40000000000000')).toEqual({
      signedQuanta: '-1 Quanta',
      sign: 'negative',
    });
    expect(computeBalanceDeltaShor('40000000000000', '40000000000000')).toEqual({
      signedQuanta: '0 Quanta',
      sign: 'zero',
    });
    expect(computeBalanceDeltaShor(undefined, '40000000000000')).toBeNull();
  });

  it('detects unlimited QRC-20 allowances and sums BigInt strings', () => {
    const maxUint256 = ((BigInt(1) << BigInt(256)) - BigInt(1)).toString();
    expect(isUnlimitedApproval(maxUint256)).toBe(true);
    expect(isUnlimitedApproval('1000000000000000000')).toBe(false);
    expect(sumBigIntStrings(['384650', '0x10', undefined, 'bad'])).toBe(BigInt(384666));
  });

  it('formats beacon statuses and approval kinds', () => {
    expect(formatBeaconStatusLabel('active_ongoing')).toBe('Active (Ongoing)');
    expect(formatBeaconStatusLabel('exited_slashed')).toBe('Exited (Slashed)');
    expect(formatBeaconStatusLabel(undefined, 'active')).toBe('Active');
    expect(formatApprovalKind('erc20')).toEqual({ label: 'QRC-20', variant: 'brand' });
    expect(formatApprovalKind('erc721')).toEqual({ label: 'QRC-721', variant: 'warning' });
    expect(formatApprovalKind('operator')).toEqual({ label: 'Operator', variant: 'info' });
  });
});

describe('explorerTelemetry response parsers', () => {
  it('parses withdrawals, block withdrawals, approvals, sync committees, and slot telemetry', () => {
    const withdrawals = parseWithdrawalsResponse({
      withdrawals: [
        {
          withdrawalIndex: 10,
          validatorIndex: 3,
          address: 'Q0000',
          amountShor: 25000000,
          amountWei: '25000000000000000',
          blockNumber: '0xa',
          blockNumberInt: 10,
          blockHash: '0x1',
          blockTimestamp: 1796000000,
        },
      ],
      total: 1,
      totalShor: 25000000,
      page: 1,
      limit: 25,
    });
    expect(withdrawals.withdrawals).toHaveLength(1);
    expect(withdrawals.totalShor).toBe(25000000);

    const blockWithdrawals = parseBlockWithdrawals([
      { index: '0x1', validatorIndex: '0x2', address: 'Q00', amount: '0x18204c8' },
      { bad: true },
    ]);
    expect(blockWithdrawals).toHaveLength(1);

    const approvals = parseTokenApprovalsResponse({
      owner: 'Q11',
      approvals: [
        {
          tokenAddress: 'Q22',
          owner: 'Q11',
          spender: 'Q33',
          approvalKind: 'erc20',
          amount: '1000',
          approved: true,
          txHash: '0xabc',
          logIndexInt: 0,
          blockNumber: '0x5',
          blockNumberInt: 5,
          blockTimestamp: 1796000000,
        },
      ],
      total: 1,
      page: 1,
      limit: 25,
    });
    expect(approvals.approvals).toHaveLength(1);

    const committee = parseSyncCommitteesResponse({
      current: { period: 1427, startEpoch: 11416, endEpoch: 11423, validators: ['0', '1'], updatedAt: 100 },
      next: null,
      recentParticipationPct: 100,
      recentParticipationSample: 64,
    });
    expect(committee?.current?.validators).toEqual(['0', '1']);
    expect(committee?.recentParticipationPct).toBe(100);

    const telemetry = parseBeaconBlockTelemetryResponse({
      slots: [
        {
          slot: 90420,
          epoch: 11302,
          proposerIndex: '37',
          timestamp: 1796007960,
          graffiti: '0x00',
          graffitiText: 'qrl2-v3-private',
          attestationCount: 1,
          depositCount: 0,
          voluntaryExitCount: 0,
          syncParticipationCount: 128,
          syncCommitteeSize: 128,
        },
      ],
      total: 1,
      page: 1,
      limit: 25,
    });
    expect(telemetry.slots[0]?.graffitiText).toBe('qrl2-v3-private');
  });
});
