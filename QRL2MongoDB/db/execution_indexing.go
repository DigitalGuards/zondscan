package db

import (
	"QRL2MongoDB/configs"
	"QRL2MongoDB/models"
	"QRL2MongoDB/rpc"
	"QRL2MongoDB/utils"
	"QRL2MongoDB/validation"
	"context"
	"errors"
	"fmt"
	"math/big"
	"strconv"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"go.uber.org/zap"
)

const (
	WithdrawalsCollectionName    = "withdrawals"
	EventLogsCollectionName      = "eventLogs"
	TokenApprovalsCollectionName = "tokenApprovals"
)

var shorToWeiMultiplier = big.NewInt(1_000_000_000)

// BuildBlockWithdrawalRecords converts a block's execution withdrawals into
// canonical indexed WithdrawalRecord documents.
func BuildBlockWithdrawalRecords(block models.ZondDatabaseBlock) ([]models.WithdrawalRecord, error) {
	if len(block.Result.Withdrawals) == 0 {
		return nil, nil
	}
	blockNumInt := utils.HexToInt64(block.Result.Number)
	blockTS := utils.HexToInt64(block.Result.Timestamp)
	records := make([]models.WithdrawalRecord, 0, len(block.Result.Withdrawals))
	for _, w := range block.Result.Withdrawals {
		wIdx, err := parseHexInt64Strict(w.Index)
		if err != nil {
			return nil, fmt.Errorf("parse withdrawal index %q: %w", w.Index, err)
		}
		vIdx, err := parseHexInt64Strict(w.ValidatorIndex)
		if err != nil {
			return nil, fmt.Errorf("parse withdrawal validatorIndex %q: %w", w.ValidatorIndex, err)
		}
		amtShor, err := parseHexInt64Strict(w.Amount)
		if err != nil {
			return nil, fmt.Errorf("parse withdrawal amount %q: %w", w.Amount, err)
		}
		if err := validation.ValidateAddress(w.Address); err != nil {
			return nil, fmt.Errorf("invalid withdrawal address %q: %w", w.Address, err)
		}
		canonicalAddr := validation.ConvertToQAddress(w.Address)
		amtWei := new(big.Int).Mul(big.NewInt(amtShor), shorToWeiMultiplier).String()

		records = append(records, models.WithdrawalRecord{
			ID:              strconv.FormatInt(wIdx, 10),
			WithdrawalIndex: wIdx,
			ValidatorIndex:  vIdx,
			Address:         canonicalAddr,
			AmountShor:      amtShor,
			AmountWei:       amtWei,
			BlockNumber:     block.Result.Number,
			BlockNumberInt:  blockNumInt,
			BlockHash:       strings.ToLower(block.Result.Hash),
			BlockTimestamp:  blockTS,
		})
	}
	return records, nil
}

// StoreBlockWithdrawals idempotently upserts every consensus-layer withdrawal
// credited in block into the `withdrawals` collection.
func StoreBlockWithdrawals(block models.ZondDatabaseBlock) error {
	records, err := BuildBlockWithdrawalRecords(block)
	if err != nil {
		return err
	}
	if len(records) == 0 || configs.DB == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	col := configs.GetCollection(configs.DB, WithdrawalsCollectionName)
	ops := make([]mongo.WriteModel, 0, len(records))
	for _, rec := range records {
		ops = append(ops, mongo.NewReplaceOneModel().
			SetFilter(bson.M{"_id": rec.ID}).
			SetReplacement(rec).
			SetUpsert(true))
	}
	if _, err := col.BulkWrite(ctx, ops, options.BulkWrite().SetOrdered(false)); err != nil {
		return fmt.Errorf("store withdrawals for block %s: %w", block.Result.Number, err)
	}
	return nil
}

// StoreBlockEventLogsAndApprovals persists all non-removed receipt event logs
// into `eventLogs` and decoded Approval / ApprovalForAll events into
// `tokenApprovals` so contract event inspection and approval/revoke queries run
// directly against MongoDB with full reorg rollback support.
func StoreBlockEventLogsAndApprovals(block models.ZondDatabaseBlock, receipts []*models.TransactionReceipt) error {
	if len(receipts) == 0 || configs.DB == nil {
		return nil
	}
	blockNumInt := utils.HexToInt64(block.Result.Number)
	blockTS := utils.HexToInt64(block.Result.Timestamp)
	blockHashLower := strings.ToLower(block.Result.Hash)

	var logOps []mongo.WriteModel
	var approvalOps []mongo.WriteModel

	for _, rec := range receipts {
		if rec == nil {
			continue
		}
		txHash := strings.ToLower(rec.Result.TransactionHash)
		txIdxInt := utils.HexToInt64(rec.Result.TransactionIndex)
		for _, l := range rec.Result.Logs {
			if l.Removed {
				continue
			}
			logIdxInt := utils.HexToInt64(l.LogIndex)
			addr := l.Address
			if validation.ValidateAddress(addr) == nil {
				addr = validation.ConvertToQAddress(addr)
			}
			topics := make([]string, len(l.Topics))
			for i, t := range l.Topics {
				topics[i] = strings.ToLower(t)
			}
			topic0 := ""
			if len(topics) > 0 {
				topic0 = topics[0]
			}
			rowID := fmt.Sprintf("%s:%d", txHash, logIdxInt)
			eventRow := models.EventLogRecord{
				ID:             rowID,
				Address:        addr,
				Topic0:         topic0,
				Topics:         topics,
				Data:           strings.ToLower(l.Data),
				TxHash:         txHash,
				TxIndexInt:     txIdxInt,
				LogIndex:       strings.ToLower(l.LogIndex),
				LogIndexInt:    logIdxInt,
				BlockNumber:    block.Result.Number,
				BlockNumberInt: blockNumInt,
				BlockHash:      blockHashLower,
				BlockTimestamp: blockTS,
			}
			logOps = append(logOps, mongo.NewReplaceOneModel().
				SetFilter(bson.M{"_id": eventRow.ID}).
				SetReplacement(eventRow).
				SetUpsert(true))

			if approval, ok := ParseApprovalFromLog(l, block, blockNumInt, blockTS, logIdxInt); ok {
				approvalOps = append(approvalOps, mongo.NewReplaceOneModel().
					SetFilter(bson.M{"_id": approval.ID}).
					SetReplacement(approval).
					SetUpsert(true))
			}
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	var errs []error
	if len(logOps) > 0 {
		col := configs.GetCollection(configs.DB, EventLogsCollectionName)
		if _, err := col.BulkWrite(ctx, logOps, options.BulkWrite().SetOrdered(false)); err != nil {
			errs = append(errs, fmt.Errorf("store event logs for block %s: %w", block.Result.Number, err))
		}
	}
	if len(approvalOps) > 0 {
		col := configs.GetCollection(configs.DB, TokenApprovalsCollectionName)
		if _, err := col.BulkWrite(ctx, approvalOps, options.BulkWrite().SetOrdered(false)); err != nil {
			errs = append(errs, fmt.Errorf("store token approvals for block %s: %w", block.Result.Number, err))
		}
	}
	return errors.Join(errs...)
}

// ParseApprovalFromLog decodes ERC-20 Approval, ERC-721 Approval, and
// ERC-721/ERC-1155 ApprovalForAll logs encoded with QRL's 64-byte QRVM words.
func ParseApprovalFromLog(
	l models.Log,
	block models.ZondDatabaseBlock,
	blockNumInt int64,
	blockTS int64,
	logIdxInt int64,
) (*models.TokenApprovalRecord, bool) {
	if l.Removed || len(l.Topics) < 3 {
		return nil, false
	}
	if validation.ValidateAddress(l.Address) != nil {
		return nil, false
	}
	tokenAddr := validation.ConvertToQAddress(l.Address)
	owner, ok := decodeTopicAddressWord(l.Topics[1])
	if !ok {
		return nil, false
	}
	spender, ok := decodeTopicAddressWord(l.Topics[2])
	if !ok {
		return nil, false
	}
	txHash := strings.ToLower(l.TransactionHash)
	rowID := fmt.Sprintf("%s:%d", txHash, logIdxInt)

	topic0 := strings.ToLower(l.Topics[0])
	switch {
	case strings.EqualFold(topic0, rpc.ApprovalEventSignature):
		if len(l.Topics) == 4 {
			// ERC-721 Approval(address indexed owner, address indexed approved, uint256 indexed tokenId)
			tokenID, ok := decodeUint256Word(l.Topics[3])
			if !ok {
				return nil, false
			}
			approved := !strings.EqualFold(spender, configs.QRLZeroAddress)
			return &models.TokenApprovalRecord{
				ID:             rowID,
				TokenAddress:   tokenAddr,
				Owner:          owner,
				Spender:        spender,
				ApprovalKind:   "erc721",
				TokenID:        tokenID.String(),
				Approved:       approved,
				TxHash:         txHash,
				LogIndexInt:    logIdxInt,
				BlockNumber:    block.Result.Number,
				BlockNumberInt: blockNumInt,
				BlockTimestamp: blockTS,
			}, true
		}
		if len(l.Topics) == 3 {
			// ERC-20 Approval(address indexed owner, address indexed spender, uint256 value)
			amount, ok := decodeUint256Word(l.Data)
			if !ok {
				return nil, false
			}
			return &models.TokenApprovalRecord{
				ID:             rowID,
				TokenAddress:   tokenAddr,
				Owner:          owner,
				Spender:        spender,
				ApprovalKind:   "erc20",
				Amount:         amount.String(),
				Approved:       amount.Sign() > 0,
				TxHash:         txHash,
				LogIndexInt:    logIdxInt,
				BlockNumber:    block.Result.Number,
				BlockNumberInt: blockNumInt,
				BlockTimestamp: blockTS,
			}, true
		}
	case strings.EqualFold(topic0, rpc.ApprovalForAllEventSignature):
		if len(l.Topics) != 3 {
			return nil, false
		}
		flag, ok := decodeUint256Word(l.Data)
		if !ok {
			return nil, false
		}
		return &models.TokenApprovalRecord{
			ID:             rowID,
			TokenAddress:   tokenAddr,
			Owner:          owner,
			Spender:        spender,
			ApprovalKind:   "operator",
			Approved:       flag.Sign() != 0,
			TxHash:         txHash,
			LogIndexInt:    logIdxInt,
			BlockNumber:    block.Result.Number,
			BlockNumberInt: blockNumInt,
			BlockTimestamp: blockTS,
		}, true
	}
	return nil, false
}

func decodeTopicAddressWord(word string) (string, bool) {
	raw := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(word)), "0x")
	if len(raw) != 128 {
		return "", false
	}
	addr := "0x" + raw
	if validation.ValidateAddress(addr) != nil {
		return "", false
	}
	return validation.ConvertToQAddress(addr), true
}

func decodeUint256Word(word string) (*big.Int, bool) {
	raw := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(word)), "0x")
	if len(raw) != 128 {
		return nil, false
	}
	// QRVM64 ABI words are 64 bytes with uint256/bool values stored in the low 32 bytes.
	if strings.TrimLeft(raw[:64], "0") != "" {
		return nil, false
	}
	v, ok := new(big.Int).SetString(raw[64:], 16)
	if !ok || v.Sign() < 0 {
		return nil, false
	}
	return v, true
}

func parseHexInt64Strict(val string) (int64, error) {
	raw := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(val)), "0x")
	if raw == "" {
		return 0, fmt.Errorf("empty hex quantity")
	}
	n, err := strconv.ParseInt(raw, 16, 64)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("invalid hex int64 %q", val)
	}
	return n, nil
}

// fetchBlockReceiptsForIndexing collects validated receipts for a block in a
// single qrl_getBlockReceipts call when supported, falling back to per-tx reads.
func fetchBlockReceiptsForIndexing(block models.ZondDatabaseBlock) ([]*models.TransactionReceipt, error) {
	if len(block.Result.Transactions) == 0 {
		return nil, nil
	}
	if block.Result.Hash != "" {
		if receipts, err := rpc.GetBlockReceipts(block.Result.Hash); err == nil && len(receipts) == len(block.Result.Transactions) {
			if allReceiptsMatchBlock(block, receipts) {
				return receipts, nil
			}
		}
	}
	receipts := make([]*models.TransactionReceipt, 0, len(block.Result.Transactions))
	var errs []error
	for _, tx := range block.Result.Transactions {
		rec, err := rpc.GetTransactionReceipt(tx.Hash)
		if err != nil || rec == nil {
			configs.Logger.Warn("Failed to fetch receipt for event log indexing",
				zap.String("txHash", tx.Hash),
				zap.Error(err))
			errs = append(errs, fmt.Errorf("fetch receipt %s for event indexing: %w", tx.Hash, err))
			continue
		}
		if !receiptMatchesBlock(block, rec) {
			errs = append(errs, fmt.Errorf("receipt %s block identity mismatch (got %s/%s, want %s/%s)",
				tx.Hash, rec.Result.BlockNumber, rec.Result.BlockHash, block.Result.Number, block.Result.Hash))
			continue
		}
		receipts = append(receipts, rec)
	}
	return receipts, errors.Join(errs...)
}

func allReceiptsMatchBlock(block models.ZondDatabaseBlock, receipts []*models.TransactionReceipt) bool {
	if len(receipts) != len(block.Result.Transactions) {
		return false
	}
	expected := make(map[string]struct{}, len(block.Result.Transactions))
	for _, tx := range block.Result.Transactions {
		expected[strings.ToLower(tx.Hash)] = struct{}{}
	}
	for _, rec := range receipts {
		if !receiptMatchesBlock(block, rec) {
			return false
		}
		hash := strings.ToLower(rec.Result.TransactionHash)
		if _, ok := expected[hash]; !ok {
			return false
		}
		delete(expected, hash)
	}
	return len(expected) == 0
}

func receiptMatchesBlock(block models.ZondDatabaseBlock, rec *models.TransactionReceipt) bool {
	if rec == nil || rec.Result.TransactionHash == "" {
		return false
	}
	if !strings.EqualFold(rec.Result.BlockNumber, block.Result.Number) {
		return false
	}
	if block.Result.Hash != "" && !strings.EqualFold(rec.Result.BlockHash, block.Result.Hash) {
		return false
	}
	return true
}
