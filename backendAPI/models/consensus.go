package models

// BeaconDepositRecord represents one staking deposit recorded in a beacon block.
type BeaconDepositRecord struct {
	ID                  string `bson:"_id" json:"-"`
	Slot                int64  `bson:"slot" json:"slot"`
	Epoch               int64  `bson:"epoch" json:"epoch"`
	DepositIndex        int    `bson:"depositIndex" json:"depositIndex"`
	Pubkey              string `bson:"pubkey" json:"pubkey"`
	WithdrawalRecipient string `bson:"withdrawalRecipient" json:"withdrawalRecipient"`
	AmountShor          string `bson:"amountShor" json:"amountShor"`
	RandaoCommitment    string `bson:"randaoCommitment,omitempty" json:"randaoCommitment,omitempty"`
	Timestamp           int64  `bson:"timestamp" json:"timestamp"`
}

// BeaconDepositsResponse is the paginated response for GET /beacon/deposits.
type BeaconDepositsResponse struct {
	Deposits []BeaconDepositRecord `json:"deposits"`
	Total    int64                 `json:"total"`
	Page     int                   `json:"page"`
	Limit    int                   `json:"limit"`
}

// VoluntaryExitRecord represents a validator voluntary exit included on chain.
type VoluntaryExitRecord struct {
	ID             string `bson:"_id" json:"-"`
	ValidatorIndex string `bson:"validatorIndex" json:"validatorIndex"`
	ExitEpoch      int64  `bson:"exitEpoch" json:"exitEpoch"`
	Slot           int64  `bson:"slot" json:"slot"`
	BlockEpoch     int64  `bson:"blockEpoch" json:"blockEpoch"`
	Timestamp      int64  `bson:"timestamp" json:"timestamp"`
}

// VoluntaryExitsResponse is the paginated response for GET /beacon/exits.
type VoluntaryExitsResponse struct {
	Exits []VoluntaryExitRecord `json:"exits"`
	Total int64                 `json:"total"`
	Page  int                   `json:"page"`
	Limit int                   `json:"limit"`
}

// BeaconBlockTelemetry captures consensus metadata for one beacon slot.
type BeaconBlockTelemetry struct {
	ID                          int64  `bson:"_id" json:"-"`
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

// BeaconBlockTelemetryResponse is the paginated response for GET /beacon/blocks/telemetry.
type BeaconBlockTelemetryResponse struct {
	Slots []BeaconBlockTelemetry `json:"slots"`
	Total int64                  `json:"total"`
	Page  int                    `json:"page"`
	Limit int                    `json:"limit"`
}

// SyncCommitteeRecord describes one sync committee period roster.
type SyncCommitteeRecord struct {
	ID         string   `bson:"_id" json:"-"`
	Period     int64    `bson:"period" json:"period"`
	StartEpoch int64    `bson:"startEpoch" json:"startEpoch"`
	EndEpoch   int64    `bson:"endEpoch" json:"endEpoch"`
	Validators []string `bson:"validators" json:"validators"`
	UpdatedAt  int64    `bson:"updatedAt" json:"updatedAt"`
}

// SyncCommitteesResponse serves GET /beacon/sync-committee.
type SyncCommitteesResponse struct {
	Current                   *SyncCommitteeRecord `json:"current"`
	Next                      *SyncCommitteeRecord `json:"next"`
	RecentParticipationPct    float64              `json:"recentParticipationPct"`
	RecentParticipationSample int                  `json:"recentParticipationSample"`
}
