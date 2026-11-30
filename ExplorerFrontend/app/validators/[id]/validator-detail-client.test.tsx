import { renderToStaticMarkup } from 'react-dom/server';
import { parseValidatorDetail, ValidatorDetailContent } from './validator-detail-client';

jest.mock('../../components/TimeDisplay', () => ({
  __esModule: true,
  default: () => null,
}));

const validator = {
  index: '7',
  publicKeyHex: 'aabb',
  withdrawalCredentialsHex: '00'.repeat(32),
  effectiveBalance: '40000000000000',
  slashed: false,
  activationEligibilityEpoch: '0',
  activationEpoch: '1',
  exitEpoch: '18446744073709551615',
  withdrawableEpoch: '18446744073709551615',
  status: 'active',
  age: 12,
  currentEpoch: '13',
};

it.each([
  ['missing activity', {}],
  ['missing changes', { slashingEvents: [] }],
  ['missing events', { validatorSetChanges: [] }],
  ['malformed events', { slashingEvents: [{ id: 'odd-row' }], validatorSetChanges: [] }],
  ['malformed changes', { slashingEvents: [], validatorSetChanges: [{ kind: 'odd-row' }] }],
  ['null activity', { slashingEvents: null, validatorSetChanges: null }],
])('renders the validator with an activity warning for %s', (_name, activity) => {
  const parsed = parseValidatorDetail({ ...validator, ...activity });
  expect(parsed.activity).toBeNull();
  const html = renderToStaticMarkup(<ValidatorDetailContent {...parsed} />);
  expect(html).toContain('Validator #7');
  expect(html).toContain('Effective Balance');
  expect(html).toContain('Validator Details');
  expect(html).toContain('Epoch Timeline');
  expect(html).toContain('Slashing activity could not be loaded.');
  expect(html).toContain('Not slashed');
  expect(html).toContain('href="/slashings?validator=7"');
  expect(html).not.toContain('This validator has no slashing events.');
});

it('renders valid empty activity without a warning', () => {
  const parsed = parseValidatorDetail({
    ...validator,
    slashingEvents: [],
    validatorSetChanges: [],
  });
  const html = renderToStaticMarkup(<ValidatorDetailContent {...parsed} />);
  expect(html).toContain('Validator #7');
  expect(html).toContain('This validator has no slashing events.');
  expect(html).not.toContain('Slashing activity could not be loaded.');
});

it.each([
  null,
  { ...validator, slashed: 'false' },
  { ...validator, status: null },
  { ...validator, age: '12' },
])('rejects invalid core validator fields: %p', (data) => {
  expect(() => parseValidatorDetail(data)).toThrow('Invalid validator response');
});

it('renders live balance delta, sync committee badge, attestation votes, and RANDAO commitment', () => {
  const parsed = parseValidatorDetail({
    ...validator,
    balance: '40000012649060',
    beaconStatus: 'active_ongoing',
    inSyncCommittee: true,
    inactivityScore: 0,
    correctlyVotedSource: true,
    correctlyVotedTarget: true,
    correctlyVotedHead: false,
    performanceEpoch: '11423',
    randaoCommitment: '0xdeadbeef',
    slashingEvents: [],
    validatorSetChanges: [],
  });
  const html = renderToStaticMarkup(<ValidatorDetailContent {...parsed} />);
  expect(html).toContain('Active (Ongoing)');
  expect(html).toContain('In Sync Committee');
  expect(html).toContain('40,000.012649');
  expect(html).toContain('+0.012649 Quanta accrued');
  expect(html).toContain('Attestation Performance');
  expect(html).toContain('Source Vote');
  expect(html).toContain('Target Vote');
  expect(html).toContain('Head Vote');
  expect(html).toContain('Missed');
  expect(html).toContain('RANDAO Commitment');
  expect(html).toContain('0xdeadbeef');
});
