package db

import (
	"backendAPI/models"
	"strings"
	"testing"
)

func TestTopic0FilterValues(t *testing.T) {
	topic32 := "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
	vals := topic0FilterValues(strings.ToUpper(topic32))
	if len(vals) != 2 {
		t.Fatalf("len(vals) = %d, want 2 (%v)", len(vals), vals)
	}
	if vals[0] != topic32 {
		t.Fatalf("vals[0] = %q, want %q", vals[0], topic32)
	}
	want64 := topic32 + strings.Repeat("0", 64)
	if vals[1] != want64 {
		t.Fatalf("vals[1] = %q, want %q", vals[1], want64)
	}

	vals64 := topic0FilterValues(want64)
	if len(vals64) != 1 || vals64[0] != want64 {
		t.Fatalf("64-byte topic = %v, want [%q]", vals64, want64)
	}

	if got := topic0FilterValues("   "); got != nil {
		t.Fatalf("empty topic = %v, want nil", got)
	}
}

func TestTransferFromIndexedTransactionExecutionFields(t *testing.T) {
	block := models.ZondDatabaseBlock{
		Result: models.Result{
			Number:    "0x2a",
			Hash:      "0x" + strings.Repeat("aa", 32),
			Timestamp: "0x65f00000",
			Size:      "0x400",
		},
	}
	tx := models.Transaction{
		Hash:                 "0x" + strings.Repeat("bb", 32),
		From:                 "Q" + strings.Repeat("11", 64),
		To:                   "Q" + strings.Repeat("22", 64),
		Value:                "0x10",
		Gas:                  "0x5208",
		GasUsed:              "0x5208",
		GasPrice:             "0xa",
		MaxFeePerGas:         "0x14",
		MaxPriorityFeePerGas: "0x2",
		EffectiveGasPrice:    "0xa",
		BaseFeeBurnedWei:     "168000",
		PriorityTipWei:       "42000",
		RevertReason:         "ERC20: transfer amount exceeds balance",
		Descriptor:           "0x000200",
		Status:               "0x0",
		Nonce:                "0x1",
		AccessList: []models.AccessTuple{
			{
				Address:     "Q" + strings.Repeat("33", 64),
				StorageKeys: []string{"0x" + strings.Repeat("00", 32)},
			},
		},
	}
	got := transferFromIndexedTransaction(block, tx)
	if got.MaxFeePerGas != "0x14" || got.MaxPriorityFeePerGas != "0x2" {
		t.Fatalf("fee caps = (%q, %q), want (0x14, 0x2)", got.MaxFeePerGas, got.MaxPriorityFeePerGas)
	}
	if got.BaseFeeBurnedWei != "168000" || got.PriorityTipWei != "42000" {
		t.Fatalf("fee breakdown = (%q, %q), want (168000, 42000)", got.BaseFeeBurnedWei, got.PriorityTipWei)
	}
	if got.RevertReason != "ERC20: transfer amount exceeds balance" {
		t.Fatalf("revertReason = %q", got.RevertReason)
	}
	if got.Descriptor != "0x000200" {
		t.Fatalf("descriptor = %q", got.Descriptor)
	}
	if len(got.AccessList) != 1 || len(got.AccessList[0].StorageKeys) != 1 {
		t.Fatalf("accessList = %+v", got.AccessList)
	}
}
