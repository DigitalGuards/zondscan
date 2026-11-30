package models

// WithdrawalRecord mirrors one indexed execution-layer validator withdrawal.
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

type WithdrawalsResponse struct {
	Withdrawals []WithdrawalRecord `json:"withdrawals"`
	Total       int64              `json:"total"`
	TotalShor   int64              `json:"totalShor"`
	Page        int                `json:"page"`
	Limit       int                `json:"limit"`
}

// EventLogRecord mirrors one indexed canonical receipt event log.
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

type EventLogsResponse struct {
	Address string           `json:"address"`
	Logs    []EventLogRecord `json:"logs"`
	Total   int64            `json:"total"`
	Page    int              `json:"page"`
	Limit   int              `json:"limit"`
}

// TokenApprovalRecord mirrors the latest canonical Approval / ApprovalForAll
// status for one (owner, tokenAddress, spender, approvalKind, tokenId) tuple.
type TokenApprovalRecord struct {
	ID             string `bson:"_id" json:"id"`
	TokenAddress   string `bson:"tokenAddress" json:"tokenAddress"`
	Owner          string `bson:"owner" json:"owner"`
	Spender        string `bson:"spender" json:"spender"`
	ApprovalKind   string `bson:"approvalKind" json:"approvalKind"`
	Amount         string `bson:"amount,omitempty" json:"amount,omitempty"`
	TokenID        string `bson:"tokenId,omitempty" json:"tokenId,omitempty"`
	Approved       bool   `bson:"approved" json:"approved"`
	TxHash         string `bson:"txHash" json:"txHash"`
	LogIndexInt    int64  `bson:"logIndexInt" json:"logIndexInt"`
	BlockNumber    string `bson:"blockNumber" json:"blockNumber"`
	BlockNumberInt int64  `bson:"blockNumberInt" json:"blockNumberInt"`
	BlockTimestamp int64  `bson:"blockTimestamp" json:"blockTimestamp"`
}

type TokenApprovalsResponse struct {
	Owner     string                `json:"owner"`
	Approvals []TokenApprovalRecord `json:"approvals"`
	Total     int64                 `json:"total"`
	Page      int                   `json:"page"`
	Limit     int                   `json:"limit"`
}
