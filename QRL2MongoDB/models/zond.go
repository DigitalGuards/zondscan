package models

import "time"

type RPC struct {
	Jsonrpc string `json:"jsonrpc"`
	ID      int    `json:"id"`
	Result  string `json:"result"`
}

type ZondDatabaseBlock struct {
	Jsonrpc string `json:"jsonrpc"`
	ID      int    `json:"id"`
	Result  Result `json:"result"`
}

// ZondDatabaseBlockWithInt is a wrapper used when inserting blocks into MongoDB.
// It adds a blockNumberInt field so range queries can use proper numeric comparison
// instead of lexicographic hex string comparison (which sorts "0x9" after "0x10").
type ZondDatabaseBlockWithInt struct {
	Jsonrpc        string `json:"jsonrpc" bson:"jsonrpc"`
	ID             int    `json:"id"      bson:"id"`
	Result         Result `json:"result"  bson:"result"`
	BlockNumberInt int64  `bson:"blockNumberInt"`
	IngestionState string `bson:"ingestionState,omitempty"`
	// Token ingestion is a second durable boundary on the canonical block row.
	// A complete companion row remains pending here until its block-wide logs,
	// transfer rows, balances, and metadata side effects all finish.
	TokenIngestionState  string     `bson:"tokenIngestionState,omitempty"`
	TokenProcessingToken string     `bson:"tokenProcessingToken,omitempty"`
	TokenProcessingUntil *time.Time `bson:"tokenProcessingUntil,omitempty"`
	TokenAttempts        int        `bson:"tokenAttempts,omitempty"`
	TokenNextAttemptAt   *time.Time `bson:"tokenNextAttemptAt,omitempty"`
	LastTokenError       string     `bson:"lastTokenError,omitempty"`
	LastTokenFailedAt    *time.Time `bson:"lastTokenFailedAt,omitempty"`
	TokenCompletedAt     *time.Time `bson:"tokenCompletedAt,omitempty"`
}

type Withdrawal struct {
	Index          string `json:"index"`
	ValidatorIndex string `json:"validatorIndex"`
	Address        string `json:"address"`
	Amount         string `json:"amount"`
}

type AccessTuple struct {
	Address     string   `json:"address" bson:"address"`
	StorageKeys []string `json:"storageKeys" bson:"storageKeys"`
}

type Transaction struct {
	BlockHash            string        `json:"blockHash"`
	BlockNumber          string        `json:"blockNumber"`
	From                 string        `json:"from"`
	Gas                  string        `json:"gas"`
	GasPrice             string        `json:"gasPrice"`
	MaxFeePerGas         string        `json:"maxFeePerGas,omitempty" bson:"maxFeePerGas,omitempty"`
	MaxPriorityFeePerGas string        `json:"maxPriorityFeePerGas,omitempty" bson:"maxPriorityFeePerGas,omitempty"`
	AccessList           []AccessTuple `json:"accessList,omitempty" bson:"accessList,omitempty"`
	Hash                 string        `json:"hash"`
	Nonce                string        `json:"nonce"`
	To                   string        `json:"to"`
	TransactionIndex     string        `json:"transactionIndex"`
	Type                 string        `json:"type"`
	Value                string        `json:"value"`
	ChainID              string        `json:"chainId"`
	Descriptor           string        `json:"descriptor,omitempty" bson:"descriptor,omitempty"`
	ExtraParams          string        `json:"extraParams,omitempty" bson:"extraParams,omitempty"`
	Signature            string        `json:"signature"`
	PublicKey            string        `json:"publicKey"`
	// The node calls calldata input; existing MongoDB rows use data.
	Data              string `json:"input" bson:"data"`
	Status            string `json:"status"`
	GasUsed           string `json:"gasUsed,omitempty" bson:"gasUsed,omitempty"`
	EffectiveGasPrice string `json:"effectiveGasPrice,omitempty" bson:"effectiveGasPrice,omitempty"`
	BaseFeeBurnedWei  string `json:"baseFeeBurnedWei,omitempty" bson:"baseFeeBurnedWei,omitempty"`
	PriorityTipWei    string `json:"priorityTipWei,omitempty" bson:"priorityTipWei,omitempty"`
	RevertReason      string `json:"revertReason,omitempty" bson:"revertReason,omitempty"`
}

type Result struct {
	BaseFeePerGas    string        `json:"baseFeePerGas"`
	GasLimit         string        `json:"gasLimit"`
	GasUsed          string        `json:"gasUsed"`
	Hash             string        `json:"hash"`
	Number           string        `json:"number"`
	ParentHash       string        `json:"parentHash"`
	ReceiptsRoot     string        `json:"receiptsRoot"`
	StateRoot        string        `json:"stateRoot"`
	Timestamp        string        `json:"timestamp"`
	Transactions     []Transaction `json:"transactions"`
	TransactionsRoot string        `json:"transactionsRoot"`
	ExtraData        string        `json:"extraData"`
	LogsBloom        string        `json:"logsBloom"`
	Miner            string        `json:"miner"`
	Size             string        `json:"size"`
	PrevRandao       string        `json:"prevRandao"`
	Withdrawals      []Withdrawal  `json:"withdrawals"`
	WithdrawalsRoot  string        `json:"withdrawalsRoot"`
	BaseFeeBurnedWei string        `json:"baseFeeBurnedWei,omitempty" bson:"baseFeeBurnedWei,omitempty"`
	PriorityTipsWei  string        `json:"priorityTipsWei,omitempty" bson:"priorityTipsWei,omitempty"`
}

type JsonRPC struct {
	Jsonrpc string        `json:"jsonrpc"`
	Method  string        `json:"method"`
	Params  []interface{} `json:"params"`
	ID      int           `json:"id"`
}

type GetCode struct {
	JsonRPC string `json:"jsonrpc"`
	ID      int64  `json:"id"`
	Result  string `json:"result"`
}

// ZondLogsResponse represents the response from qrl_getLogs RPC call
// It uses the Log struct defined in models/receipt.go
type ZondLogsResponse struct {
	Id      int    `json:"id"`
	Jsonrpc string `json:"jsonrpc"`
	Result  []Log  `json:"result"`
}
