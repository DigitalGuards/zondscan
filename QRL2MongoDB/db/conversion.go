package db

import (
	"QRL2MongoDB/configs"
	"QRL2MongoDB/models"
	"QRL2MongoDB/rpc"
	"QRL2MongoDB/validation"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"go.uber.org/zap"
)

// UpdateTransactionStatuses retains validated receipt accounting (including
// EIP-1559 base fee burn and priority tips) before the block and its companion
// rows cross the durable ingestion boundary. Uses qrl_getBlockReceipts in a
// single RPC when supported by the node, with transparent per-tx fallback.
func UpdateTransactionStatuses(block *models.ZondDatabaseBlock) error {
	return enrichTransactionReceiptsWithBatch(block, rpc.GetBlockReceipts, rpc.GetTransactionReceipt)
}

func enrichTransactionReceipts(block *models.ZondDatabaseBlock, getReceipt func(string) (*models.TransactionReceipt, error)) error {
	return enrichTransactionReceiptsWithBatch(block, nil, getReceipt)
}

func enrichTransactionReceiptsWithBatch(
	block *models.ZondDatabaseBlock,
	getBlockReceipts func(string) ([]*models.TransactionReceipt, error),
	getReceipt func(string) (*models.TransactionReceipt, error),
) error {
	if block == nil {
		return errors.New("cannot update transaction statuses for a nil block")
	}

	var batchByHash map[string]*models.TransactionReceipt
	if getBlockReceipts != nil && len(block.Result.Transactions) > 0 && block.Result.Hash != "" {
		if receipts, err := getBlockReceipts(block.Result.Hash); err == nil && len(receipts) == len(block.Result.Transactions) {
			batchByHash = make(map[string]*models.TransactionReceipt, len(receipts))
			for _, rec := range receipts {
				if rec != nil && rec.Result.TransactionHash != "" {
					batchByHash[strings.ToLower(rec.Result.TransactionHash)] = rec
				}
			}
		}
	}

	totalBurned := new(big.Int)
	totalTips := new(big.Int)
	var errs []error
	for index := range block.Result.Transactions {
		tx := &block.Result.Transactions[index]
		// Never retain enrichment from a failed retry or an untrusted block RPC.
		tx.Status, tx.GasUsed, tx.EffectiveGasPrice = "", "", ""
		tx.BaseFeeBurnedWei, tx.PriorityTipWei = "", ""

		var receipt *models.TransactionReceipt
		var err error
		if batchByHash != nil {
			receipt = batchByHash[strings.ToLower(tx.Hash)]
		}
		if receipt == nil {
			receipt, err = getReceipt(tx.Hash)
		}
		if err != nil {
			configs.Logger.Warn("Failed to get transaction receipt",
				zap.String("hash", tx.Hash),
				zap.Error(err))
			errs = append(errs, fmt.Errorf("get receipt status for %s: %w",
				tx.Hash, err))
			continue
		}
		if err := validateTransactionReceipt(block, tx, receipt); err != nil {
			errs = append(errs, err)
			continue
		}
		tx.Status = receipt.Result.Status
		tx.GasUsed = receipt.Result.GasUsed
		tx.EffectiveGasPrice = receipt.Result.EffectiveGasPrice

		burned, tip := computeEIP1559FeeBreakdownBig(block.Result.BaseFeePerGas, tx.EffectiveGasPrice, tx.GasUsed)
		tx.BaseFeeBurnedWei = burned.String()
		tx.PriorityTipWei = tip.String()
		totalBurned.Add(totalBurned, burned)
		totalTips.Add(totalTips, tip)
	}
	if len(errs) == 0 {
		// Fall back to header baseFee * block gasUsed when a block has zero txs
		// (both are 0 in that case) so block-level totals stay populated.
		block.Result.BaseFeeBurnedWei = totalBurned.String()
		block.Result.PriorityTipsWei = totalTips.String()
	}
	return errors.Join(errs...)
}

// ComputeEIP1559FeeBreakdown calculates exact wei burned (baseFeePerGas * gasUsed)
// and proposer priority tip (max(0, effectiveGasPrice - baseFeePerGas) * gasUsed).
func ComputeEIP1559FeeBreakdown(baseFeeHex, effectiveGasPriceHex, gasUsedHex string) (burnedWei string, tipWei string) {
	burned, tip := computeEIP1559FeeBreakdownBig(baseFeeHex, effectiveGasPriceHex, gasUsedHex)
	return burned.String(), tip.String()
}

func computeEIP1559FeeBreakdownBig(baseFeeHex, effectiveGasPriceHex, gasUsedHex string) (*big.Int, *big.Int) {
	zero := big.NewInt(0)
	gasUsed, err := receiptQuantity(gasUsedHex)
	if err != nil || gasUsed.Sign() == 0 {
		return new(big.Int), new(big.Int)
	}
	baseFee, err := receiptQuantity(baseFeeHex)
	if err != nil {
		baseFee = zero
	}
	effPrice, err := receiptQuantity(effectiveGasPriceHex)
	if err != nil {
		effPrice = baseFee
	}
	burned := new(big.Int).Mul(baseFee, gasUsed)
	tipPerGas := new(big.Int).Sub(effPrice, baseFee)
	if tipPerGas.Sign() < 0 {
		tipPerGas.SetInt64(0)
	}
	tip := new(big.Int).Mul(tipPerGas, gasUsed)
	return burned, tip
}

func validateTransactionReceipt(
	block *models.ZondDatabaseBlock,
	tx *models.Transaction,
	receipt *models.TransactionReceipt,
) error {
	if receipt == nil {
		return fmt.Errorf("transaction %s returned a nil receipt", tx.Hash)
	}
	if receipt.Result.TransactionHash == "" {
		return fmt.Errorf("transaction %s receipt is not available yet", tx.Hash)
	}
	if !strings.EqualFold(receipt.Result.TransactionHash, tx.Hash) {
		return fmt.Errorf("transaction %s received mismatched receipt %s",
			tx.Hash, receipt.Result.TransactionHash)
	}
	if receipt.Result.BlockNumber != block.Result.Number {
		return fmt.Errorf("transaction %s receipt reports block number %s, want %s",
			tx.Hash, receipt.Result.BlockNumber, block.Result.Number)
	}
	if !strings.EqualFold(receipt.Result.BlockHash, block.Result.Hash) {
		return fmt.Errorf("transaction %s receipt reports block hash %s, want %s",
			tx.Hash, receipt.Result.BlockHash, block.Result.Hash)
	}
	if receipt.Result.Status != "0x0" && receipt.Result.Status != "0x1" {
		return fmt.Errorf("transaction %s receipt has invalid status %q",
			tx.Hash, receipt.Result.Status)
	}
	gasUsed, err := receiptQuantity(receipt.Result.GasUsed)
	if err != nil {
		return fmt.Errorf("transaction %s receipt has invalid gas used: %w", tx.Hash, err)
	}
	gasLimit, err := receiptQuantity(tx.Gas)
	if err != nil || gasUsed.Cmp(gasLimit) > 0 {
		return fmt.Errorf("transaction %s receipt gas exceeds or lacks its transaction gas limit", tx.Hash)
	}
	if _, err := receiptQuantity(receipt.Result.EffectiveGasPrice); err != nil {
		return fmt.Errorf("transaction %s receipt has invalid effective gas price: %w", tx.Hash, err)
	}
	return nil
}

func receiptQuantity(value string) (*big.Int, error) {
	if !validation.IsValidHexString(value) {
		return nil, fmt.Errorf("invalid hex quantity %q", value)
	}
	number, ok := new(big.Int).SetString(value[2:], 16)
	if !ok || number.Sign() < 0 || number.BitLen() > 256 {
		return nil, fmt.Errorf("invalid receipt quantity %q", value)
	}
	return number, nil
}

// transactionReceiptFee fails before companion writes if enrichment is absent.
// Zero-priced receipts remain zero; gas limits and trace gas are never billed.
func transactionReceiptFee(tx *models.Transaction) (*big.Int, error) {
	if tx.Status != "0x0" && tx.Status != "0x1" {
		return nil, fmt.Errorf("transaction %s lacks validated receipt status", tx.Hash)
	}
	gasUsed, err := receiptQuantity(tx.GasUsed)
	if err != nil {
		return nil, fmt.Errorf("transaction %s lacks receipt gas used: %w", tx.Hash, err)
	}
	gasPrice, err := receiptQuantity(tx.EffectiveGasPrice)
	if err != nil {
		return nil, fmt.Errorf("transaction %s lacks receipt effective gas price: %w", tx.Hash, err)
	}
	return new(big.Int).Mul(gasUsed, gasPrice), nil
}
