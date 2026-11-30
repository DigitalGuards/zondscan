package models

// BeaconDepositRecord captures one validator staking deposit included in a
// canonical beacon block body.
type BeaconDepositRecord struct {
	ID                  string `bson:"_id" json:"_id"`
	Slot                int64  `bson:"slot" json:"slot"`
	Epoch               int64  `bson:"epoch" json:"epoch"`
	DepositIndex        int    `bson:"depositIndex" json:"depositIndex"`
	Pubkey              string `bson:"pubkey" json:"pubkey"`
	WithdrawalRecipient string `bson:"withdrawalRecipient" json:"withdrawalRecipient"`
	AmountShor          string `bson:"amountShor" json:"amountShor"`
	RandaoCommitment    string `bson:"randaoCommitment,omitempty" json:"randaoCommitment,omitempty"`
	Timestamp           int64  `bson:"timestamp" json:"timestamp"`
}

// VoluntaryExitRecord captures a signed validator voluntary exit included in a
// canonical beacon block body.
type VoluntaryExitRecord struct {
	ID             string `bson:"_id" json:"_id"`
	ValidatorIndex string `bson:"validatorIndex" json:"validatorIndex"`
	ExitEpoch      int64  `bson:"exitEpoch" json:"exitEpoch"`
	Slot           int64  `bson:"slot" json:"slot"`
	BlockEpoch     int64  `bson:"blockEpoch" json:"blockEpoch"`
	Timestamp      int64  `bson:"timestamp" json:"timestamp"`
}

// BeaconBlockTelemetry records per-slot consensus metadata from the beacon
// block body and block rewards endpoint.
type BeaconBlockTelemetry struct {
	ID                          int64  `bson:"_id" json:"_id"`
	Slot                        int64  `bson:"slot" json:"slot"`
	Epoch                       int64  `bson:"epoch" json:"epoch"`
	ProposerIndex               string `bson:"proposerIndex" json:"proposerIndex"`
	Timestamp                   int64  `bson:"timestamp" json:"timestamp"`
	Graffiti                    string `bson:"graffiti" json:"graffiti"`
	GraffitiText                string `bson:"graffitiText,omitempty" json:"graffitiText,omitempty"`
	AttestationCount            int    `bson:"attestationCount" json:"attestationCount"`
	DepositCount                int    `bson:"depositCount" json:"depositCount"`
	ExecutionDepositCount       string `bson:"executionDepositCount,omitempty" json:"executionDepositCount,omitempty"`
	VoluntaryExitCount          int    `bson:"voluntaryExitCount" json:"voluntaryExitCount"`
	SyncParticipationCount      int    `bson:"syncParticipationCount" json:"syncParticipationCount"`
	SyncCommitteeSize           int    `bson:"syncCommitteeSize" json:"syncCommitteeSize"`
	ProposerRewardTotal         string `bson:"proposerRewardTotal,omitempty" json:"proposerRewardTotal,omitempty"`
	ProposerRewardAttestations  string `bson:"proposerRewardAttestations,omitempty" json:"proposerRewardAttestations,omitempty"`
	ProposerRewardSyncAggregate string `bson:"proposerRewardSyncAggregate,omitempty" json:"proposerRewardSyncAggregate,omitempty"`
	ProposerRewardSlashings     string `bson:"proposerRewardSlashings,omitempty" json:"proposerRewardSlashings,omitempty"`
}

// SyncCommitteeRecord stores the validator index roster for a sync committee
// period (keyed under _id = "current" or "next").
type SyncCommitteeRecord struct {
	ID         string   `bson:"_id" json:"_id"`
	Period     int64    `bson:"period" json:"period"`
	StartEpoch int64    `bson:"startEpoch" json:"startEpoch"`
	EndEpoch   int64    `bson:"endEpoch" json:"endEpoch"`
	Validators []string `bson:"validators" json:"validators"`
	UpdatedAt  int64    `bson:"updatedAt" json:"updatedAt"`
}

// ValidatorPerformanceEntry summarizes one validator's recent attestation
// accuracy and inactivity score returned by Qrysm's performance endpoint.
type ValidatorPerformanceEntry struct {
	Index                string
	CorrectlyVotedSource bool
	CorrectlyVotedTarget bool
	CorrectlyVotedHead   bool
	InactivityScore      uint64
}

// BeaconConsensusCursor persists slot progress for the consensus telemetry,
// deposit, and voluntary exit walker inside sync_state.
type BeaconConsensusCursor struct {
	ID          string `bson:"_id"`
	GenesisTime int64  `bson:"genesisTime"`
	NextSlot    int64  `bson:"nextSlot"`
	UpdatedAt   int64  `bson:"updatedAt"`
}
