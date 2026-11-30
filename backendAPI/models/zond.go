package models

import "encoding/json"

type ZondDatabaseBlock struct {
	Jsonrpc string `json:"jsonrpc"`
	ID      int    `json:"id"`
	Result  Result `json:"result"`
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
	Data                 string        `json:"input" bson:"data"`
	Status               string        `json:"status"`
	GasUsed              string        `json:"gasUsed,omitempty" bson:"gasUsed,omitempty"`
	EffectiveGasPrice    string        `json:"effectiveGasPrice,omitempty" bson:"effectiveGasPrice,omitempty"`
	BaseFeeBurnedWei     string        `json:"baseFeeBurnedWei,omitempty" bson:"baseFeeBurnedWei,omitempty"`
	PriorityTipWei       string        `json:"priorityTipWei,omitempty" bson:"priorityTipWei,omitempty"`
	RevertReason         string        `json:"revertReason,omitempty" bson:"revertReason,omitempty"`
}

// MarshalJSON preserves the documented data alias for existing block clients.
// RPC input decoding and BSON data storage use the explicit struct tags above.
func (tx Transaction) MarshalJSON() ([]byte, error) {
	type Alias Transaction
	return json.Marshal(struct {
		Alias
		LegacyData string `json:"data"`
	}{Alias: Alias(tx), LegacyData: tx.Data})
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

// CirculatingSupply mirrors the syncer's totalCirculatingSupply document,
// which lives under the fixed string _id "totalBalance" (not an ObjectId).
type CirculatingSupply struct {
	ID          string `bson:"_id,omitempty"`
	Circulating string `bson:"circulating"`
}
