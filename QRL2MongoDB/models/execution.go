package models

// WithdrawalRecord represents one consensus-layer validator withdrawal credited
// on the execution layer in a canonical block.
type WithdrawalRecord struct {
	ID              string `bson:"_id" json:"id"`
	WithdrawalIndex int64  `bson:"withdrawalIndex" json:"withdrawalIndex"`
	ValidatorIndex  int64  `bson:"validatorIndex" json:"validatorIndex"`
	Address         string `bson:"address" json:"address"`
	AmountShor      int64  `bson:"amountShor" json:"amountShor"`
	AmountWei       string `bson:"amountWei" json:"amountWei"`
	BlockNumber     string `bson:"blockNumber" json:"blockNumber"`
	BlockNumberInt  int64  `bson:"blockNumberInt" json:"blockNumberInt"`
	BlockHash       string `bson:"blockHash" json:"blockHash"`
	BlockTimestamp  int64  `bson:"blockTimestamp" json:"blockTimestamp"`
}

// EventLogRecord stores one canonical contract event log from a transaction receipt.
type EventLogRecord struct {
	ID             string   `bson:"_id" json:"id"`
	Address        string   `bson:"address" json:"address"`
	Topic0         string   `bson:"topic0,omitempty" json:"topic0,omitempty"`
	Topics         []string `bson:"topics" json:"topics"`
	Data           string   `bson:"data" json:"data"`
	TxHash         string   `bson:"txHash" json:"txHash"`
	TxIndexInt     int64    `bson:"txIndexInt" json:"txIndexInt"`
	LogIndex       string   `bson:"logIndex" json:"logIndex"`
	LogIndexInt    int64    `bson:"logIndexInt" json:"logIndexInt"`
	BlockNumber    string   `bson:"blockNumber" json:"blockNumber"`
	BlockNumberInt int64    `bson:"blockNumberInt" json:"blockNumberInt"`
	BlockHash      string   `bson:"blockHash" json:"blockHash"`
	BlockTimestamp int64    `bson:"blockTimestamp" json:"blockTimestamp"`
}

// TokenApprovalRecord stores one decoded Approval or ApprovalForAll event log.
// Event-sourced rows allow deterministic rollback on reorgs and latest-state
// projection via canonical aggregation in backendAPI.
type TokenApprovalRecord struct {
	ID             string `bson:"_id" json:"id"`
	TokenAddress   string `bson:"tokenAddress" json:"tokenAddress"`
	Owner          string `bson:"owner" json:"owner"`
	Spender        string `bson:"spender" json:"spender"`
	ApprovalKind   string `bson:"approvalKind" json:"approvalKind"` // "erc20", "erc721", "operator"
	Amount         string `bson:"amount,omitempty" json:"amount,omitempty"`
	TokenID        string `bson:"tokenId,omitempty" json:"tokenId,omitempty"`
	Approved       bool   `bson:"approved" json:"approved"`
	TxHash         string `bson:"txHash" json:"txHash"`
	LogIndexInt    int64  `bson:"logIndexInt" json:"logIndexInt"`
	BlockNumber    string `bson:"blockNumber" json:"blockNumber"`
	BlockNumberInt int64  `bson:"blockNumberInt" json:"blockNumberInt"`
	BlockTimestamp int64  `bson:"blockTimestamp" json:"blockTimestamp"`
}
