package db

import (
	"QRL2MongoDB/configs"
	"QRL2MongoDB/models"
	"QRL2MongoDB/rpc"
	"errors"
	"strings"
	"testing"

	"go.uber.org/zap"
)

func TestComputeEIP1559FeeBreakdown(t *testing.T) {
	// baseFee = 10 wei (0xa), effective = 15 wei (0xf), gasUsed = 21000 (0x5208)
	// burned = 210000, tip = 5 * 21000 = 105000
	burned, tip := ComputeEIP1559FeeBreakdown("0xa", "0xf", "0x5208")
	if burned != "210000" {
		t.Fatalf("burned = %q, want 210000", burned)
	}
	if tip != "105000" {
		t.Fatalf("tip = %q, want 105000", tip)
	}

	// Effective gas price below base fee clamps priority tip to 0.
	burned, tip = ComputeEIP1559FeeBreakdown("0x64", "0x32", "0x10")
	if burned != "1600" {
		t.Fatalf("burned = %q, want 1600", burned)
	}
	if tip != "0" {
		t.Fatalf("tip = %q, want 0", tip)
	}

	// Zero gas used yields zero burned and zero tip.
	burned, tip = ComputeEIP1559FeeBreakdown("0x64", "0xc8", "0x0")
	if burned != "0" || tip != "0" {
		t.Fatalf("zero gas gave burned=%q tip=%q, want 0/0", burned, tip)
	}
}

func TestEnrichTransactionReceiptsWithBatchUsesSingleBatchRPC(t *testing.T) {
	configs.Logger = zap.NewNop()
	block, tx, receipt := validReceiptFixture()
	block.Result.BaseFeePerGas = "0x3"
	block.Result.Transactions = []models.Transaction{*tx}
	// gasUsed = 0x5208 (21000), baseFee = 3, effective = 7 -> burned=63000, tip=84000

	batchCalls := 0
	perTxCalls := 0
	err := enrichTransactionReceiptsWithBatch(
		block,
		func(blockHash string) ([]*models.TransactionReceipt, error) {
			batchCalls++
			if blockHash != block.Result.Hash {
				t.Fatalf("blockHash = %q, want %q", blockHash, block.Result.Hash)
			}
			return []*models.TransactionReceipt{receipt}, nil
		},
		func(txHash string) (*models.TransactionReceipt, error) {
			perTxCalls++
			return nil, errors.New("should not call per-tx receipt when batch succeeds")
		},
	)
	if err != nil {
		t.Fatalf("enrichTransactionReceiptsWithBatch() error = %v", err)
	}
	if batchCalls != 1 {
		t.Fatalf("batchCalls = %d, want 1", batchCalls)
	}
	if perTxCalls != 0 {
		t.Fatalf("perTxCalls = %d, want 0", perTxCalls)
	}
	if block.Result.Transactions[0].BaseFeeBurnedWei != "63000" {
		t.Fatalf("tx.BaseFeeBurnedWei = %q, want 63000", block.Result.Transactions[0].BaseFeeBurnedWei)
	}
	if block.Result.Transactions[0].PriorityTipWei != "84000" {
		t.Fatalf("tx.PriorityTipWei = %q, want 84000", block.Result.Transactions[0].PriorityTipWei)
	}
	if block.Result.BaseFeeBurnedWei != "63000" || block.Result.PriorityTipsWei != "84000" {
		t.Fatalf("block totals = (%q, %q), want (63000, 84000)", block.Result.BaseFeeBurnedWei, block.Result.PriorityTipsWei)
	}
}

func TestEnrichTransactionReceiptsWithBatchFallsBackPerTx(t *testing.T) {
	configs.Logger = zap.NewNop()
	block, tx, receipt := validReceiptFixture()
	block.Result.BaseFeePerGas = "0x2"
	block.Result.Transactions = []models.Transaction{*tx}

	perTxCalls := 0
	err := enrichTransactionReceiptsWithBatch(
		block,
		func(string) ([]*models.TransactionReceipt, error) {
			return nil, errors.New("method not found")
		},
		func(txHash string) (*models.TransactionReceipt, error) {
			perTxCalls++
			return receipt, nil
		},
	)
	if err != nil {
		t.Fatalf("fallback error = %v", err)
	}
	if perTxCalls != 1 {
		t.Fatalf("perTxCalls = %d, want 1", perTxCalls)
	}
	// gasUsed=21000, baseFee=2, effective=7 -> burned=42000, tip=105000
	if block.Result.BaseFeeBurnedWei != "42000" || block.Result.PriorityTipsWei != "105000" {
		t.Fatalf("block totals = (%q, %q), want (42000, 105000)", block.Result.BaseFeeBurnedWei, block.Result.PriorityTipsWei)
	}
}

func TestBuildBlockWithdrawalRecords(t *testing.T) {
	rawAddr := "0x" + strings.Repeat("ab", 64)
	canonicalAddr := "Q" + strings.Repeat("ab", 64)
	block := models.ZondDatabaseBlock{
		Result: models.Result{
			Number:    "0x10",
			Hash:      "0x" + strings.Repeat("11", 32),
			Timestamp: "0x65f00000",
			Withdrawals: []models.Withdrawal{
				{
					Index:          "0x5",
					ValidatorIndex: "0x2a",
					Address:        rawAddr,
					Amount:         "0x3b9aca00", // 1_000_000_000 Shor = 1 QRL = 10^18 wei
				},
			},
		},
	}

	records, err := BuildBlockWithdrawalRecords(block)
	if err != nil {
		t.Fatalf("BuildBlockWithdrawalRecords() error = %v", err)
	}
	if len(records) != 1 {
		t.Fatalf("len(records) = %d, want 1", len(records))
	}
	rec := records[0]
	if rec.ID != "5" || rec.WithdrawalIndex != 5 {
		t.Fatalf("id/index = %q/%d, want 5/5", rec.ID, rec.WithdrawalIndex)
	}
	if rec.ValidatorIndex != 42 {
		t.Fatalf("validatorIndex = %d, want 42", rec.ValidatorIndex)
	}
	if rec.Address != canonicalAddr {
		t.Fatalf("address = %q, want %q", rec.Address, canonicalAddr)
	}
	if rec.AmountShor != 1_000_000_000 {
		t.Fatalf("amountShor = %d, want 1000000000", rec.AmountShor)
	}
	if rec.AmountWei != "1000000000000000000" {
		t.Fatalf("amountWei = %q, want 1000000000000000000", rec.AmountWei)
	}
	if rec.BlockNumberInt != 16 {
		t.Fatalf("blockNumberInt = %d, want 16", rec.BlockNumberInt)
	}
}

func TestBuildBlockWithdrawalRecordsRejectsMalformedInput(t *testing.T) {
	block := models.ZondDatabaseBlock{
		Result: models.Result{
			Number: "0x1",
			Withdrawals: []models.Withdrawal{
				{Index: "0x1", ValidatorIndex: "0x1", Address: "invalid", Amount: "0x10"},
			},
		},
	}
	if _, err := BuildBlockWithdrawalRecords(block); err == nil {
		t.Fatal("expected error for invalid withdrawal address")
	}
}

func qrvmUintWord(hexVal string) string {
	trimmed := strings.TrimPrefix(strings.ToLower(hexVal), "0x")
	return "0x" + strings.Repeat("0", 128-len(trimmed)) + trimmed
}

func TestParseApprovalFromLog(t *testing.T) {
	tokenHex := "0x" + strings.Repeat("12", 64)
	tokenCanon := "Q" + strings.Repeat("12", 64)
	ownerTopic := "0x" + strings.Repeat("aa", 64)
	ownerCanon := "Q" + strings.Repeat("aa", 64)
	spenderTopic := "0x" + strings.Repeat("bb", 64)
	spenderCanon := "Q" + strings.Repeat("bb", 64)
	zeroTopic := "0x" + strings.Repeat("00", 64)
	txHash := "0x" + strings.Repeat("cd", 32)
	block := models.ZondDatabaseBlock{Result: models.Result{Number: "0x5", Timestamp: "0x65f00010"}}

	// ERC-20 Approval grant
	erc20Grant, ok := ParseApprovalFromLog(models.Log{
		Address:         tokenHex,
		TransactionHash: txHash,
		Topics:          []string{rpc.ApprovalEventSignature, ownerTopic, spenderTopic},
		Data:            qrvmUintWord("de0b6b3a7640000"), // 10^18
	}, block, 5, 1710227472, 2)
	if !ok || erc20Grant == nil {
		t.Fatal("expected ERC-20 approval to parse")
	}
	if erc20Grant.ApprovalKind != "erc20" || !erc20Grant.Approved || erc20Grant.Amount != "1000000000000000000" {
		t.Fatalf("unexpected ERC-20 grant: %+v", erc20Grant)
	}
	if erc20Grant.TokenAddress != tokenCanon || erc20Grant.Owner != ownerCanon || erc20Grant.Spender != spenderCanon {
		t.Fatalf("unexpected canonical addresses: %+v", erc20Grant)
	}

	// ERC-20 Approval revoke (amount == 0)
	erc20Revoke, ok := ParseApprovalFromLog(models.Log{
		Address:         tokenHex,
		TransactionHash: txHash,
		Topics:          []string{rpc.ApprovalEventSignature, ownerTopic, spenderTopic},
		Data:            qrvmUintWord("0"),
	}, block, 5, 1710227472, 3)
	if !ok || erc20Revoke.Approved || erc20Revoke.Amount != "0" {
		t.Fatalf("unexpected ERC-20 revoke: ok=%v rec=%+v", ok, erc20Revoke)
	}

	// ERC-721 Approval (4 topics, tokenId in topic[3])
	erc721Grant, ok := ParseApprovalFromLog(models.Log{
		Address:         tokenHex,
		TransactionHash: txHash,
		Topics:          []string{rpc.ApprovalEventSignature, ownerTopic, spenderTopic, qrvmUintWord("2a")},
		Data:            "0x",
	}, block, 5, 1710227472, 4)
	if !ok || erc721Grant.ApprovalKind != "erc721" || !erc721Grant.Approved || erc721Grant.TokenID != "42" {
		t.Fatalf("unexpected ERC-721 grant: ok=%v rec=%+v", ok, erc721Grant)
	}

	// ERC-721 Approval revoke (zero address spender)
	erc721Revoke, ok := ParseApprovalFromLog(models.Log{
		Address:         tokenHex,
		TransactionHash: txHash,
		Topics:          []string{rpc.ApprovalEventSignature, ownerTopic, zeroTopic, qrvmUintWord("2a")},
		Data:            "0x",
	}, block, 5, 1710227472, 5)
	if !ok || erc721Revoke.Approved {
		t.Fatalf("expected ERC-721 zero-spender approval to be approved=false, got ok=%v rec=%+v", ok, erc721Revoke)
	}

	// ApprovalForAll grant & revoke
	opGrant, ok := ParseApprovalFromLog(models.Log{
		Address:         tokenHex,
		TransactionHash: txHash,
		Topics:          []string{rpc.ApprovalForAllEventSignature, ownerTopic, spenderTopic},
		Data:            qrvmUintWord("1"),
	}, block, 5, 1710227472, 6)
	if !ok || opGrant.ApprovalKind != "operator" || !opGrant.Approved {
		t.Fatalf("unexpected ApprovalForAll grant: ok=%v rec=%+v", ok, opGrant)
	}

	opRevoke, ok := ParseApprovalFromLog(models.Log{
		Address:         tokenHex,
		TransactionHash: txHash,
		Topics:          []string{rpc.ApprovalForAllEventSignature, ownerTopic, spenderTopic},
		Data:            qrvmUintWord("0"),
	}, block, 5, 1710227472, 7)
	if !ok || opRevoke.Approved {
		t.Fatalf("unexpected ApprovalForAll revoke: ok=%v rec=%+v", ok, opRevoke)
	}

	// Rejects removed logs and malformed non-zero high 32 bytes in uint256 word.
	if _, ok := ParseApprovalFromLog(models.Log{
		Removed:         true,
		Address:         tokenHex,
		TransactionHash: txHash,
		Topics:          []string{rpc.ApprovalEventSignature, ownerTopic, spenderTopic},
		Data:            qrvmUintWord("1"),
	}, block, 5, 1710227472, 8); ok {
		t.Fatal("removed log should be ignored")
	}

	badWord := "0x" + strings.Repeat("1", 64) + strings.Repeat("0", 64)
	if _, ok := ParseApprovalFromLog(models.Log{
		Address:         tokenHex,
		TransactionHash: txHash,
		Topics:          []string{rpc.ApprovalEventSignature, ownerTopic, spenderTopic},
		Data:            badWord,
	}, block, 5, 1710227472, 9); ok {
		t.Fatal("non-canonical QRVM64 uint256 word with nonzero high bytes should be rejected")
	}
}

func TestAllReceiptsMatchBlock(t *testing.T) {
	block, tx, receipt := validReceiptFixture()
	block.Result.Transactions = []models.Transaction{*tx}
	if !allReceiptsMatchBlock(*block, []*models.TransactionReceipt{receipt}) {
		t.Fatal("expected matching receipt to pass")
	}
	wrongBlock := *receipt
	wrongBlock.Result.BlockHash = "0xdeadbeef"
	if allReceiptsMatchBlock(*block, []*models.TransactionReceipt{&wrongBlock}) {
		t.Fatal("expected mismatched block hash to fail")
	}
}
