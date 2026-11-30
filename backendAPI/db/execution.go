package db

import (
	"backendAPI/configs"
	"backendAPI/models"
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
)

func queryCanonicalWithdrawals(match bson.M, page, limit int) (*models.WithdrawalsResponse, error) {
	page, limit = clampPage(page, limit, 25, 100)
	if configs.WithdrawalsCollection == nil {
		return &models.WithdrawalsResponse{
			Withdrawals: []models.WithdrawalRecord{},
			Page:        page,
			Limit:       limit,
		}, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	// Total count + total Shor sum across canonical completed blocks.
	summaryPipeline := append(
		canonicalCompanionPipeline(match),
		bson.M{"$group": bson.M{
			"_id":       nil,
			"total":     bson.M{"$sum": 1},
			"totalShor": bson.M{"$sum": "$amountShor"},
		}},
	)
	summaryCursor, err := configs.WithdrawalsCollection.Aggregate(ctx, summaryPipeline)
	if err != nil {
		return nil, fmt.Errorf("aggregate withdrawals summary: %w", err)
	}
	defer summaryCursor.Close(ctx)
	var summary []struct {
		Total     int64 `bson:"total"`
		TotalShor int64 `bson:"totalShor"`
	}
	if err := summaryCursor.All(ctx, &summary); err != nil {
		return nil, fmt.Errorf("decode withdrawals summary: %w", err)
	}
	var total, totalShor int64
	if len(summary) > 0 {
		total = summary[0].Total
		totalShor = summary[0].TotalShor
	}

	pagePipeline := append(
		canonicalCompanionPipeline(match),
		bson.M{"$sort": bson.D{{Key: "blockNumberInt", Value: -1}, {Key: "withdrawalIndex", Value: -1}}},
		bson.M{"$skip": int64(page-1) * int64(limit)},
		bson.M{"$limit": int64(limit)},
	)
	cursor, err := configs.WithdrawalsCollection.Aggregate(ctx, pagePipeline)
	if err != nil {
		return nil, fmt.Errorf("query withdrawals: %w", err)
	}
	defer cursor.Close(ctx)

	var rows []models.WithdrawalRecord
	if err := cursor.All(ctx, &rows); err != nil {
		return nil, fmt.Errorf("decode withdrawals: %w", err)
	}
	if rows == nil {
		rows = []models.WithdrawalRecord{}
	}
	return &models.WithdrawalsResponse{
		Withdrawals: rows,
		Total:       total,
		TotalShor:   totalShor,
		Page:        page,
		Limit:       limit,
	}, nil
}

// GetWithdrawals returns paginated execution-layer withdrawals across the chain.
func GetWithdrawals(page, limit int) (*models.WithdrawalsResponse, error) {
	return queryCanonicalWithdrawals(bson.M{}, page, limit)
}

// GetWithdrawalsByAddress returns paginated beacon withdrawals credited to address.
func GetWithdrawalsByAddress(address string, page, limit int) (*models.WithdrawalsResponse, error) {
	canonical := normalizeAddress(address)
	return queryCanonicalWithdrawals(bson.M{"address": canonical}, page, limit)
}

// GetWithdrawalsByValidator returns paginated beacon withdrawals for a validator
// identified by numeric index or ML-DSA-87 public key.
func GetWithdrawalsByValidator(validatorID string, page, limit int) (*models.WithdrawalsResponse, error) {
	idx, err := resolveValidatorIndexInt(validatorID)
	if err != nil {
		return nil, err
	}
	return queryCanonicalWithdrawals(bson.M{"validatorIndex": idx}, page, limit)
}

func resolveValidatorIndexInt(validatorID string) (int64, error) {
	trimmed := strings.TrimSpace(validatorID)
	if idx, err := strconv.ParseInt(trimmed, 10, 64); err == nil && idx >= 0 {
		return idx, nil
	}
	if configs.ValidatorsCollections == nil {
		return 0, ErrValidatorNotFound
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	pubkey := strings.TrimPrefix(strings.ToLower(trimmed), "0x")
	var doc struct {
		ID string `bson:"_id"`
	}
	err := configs.ValidatorsCollections.FindOne(ctx, bson.M{"publicKeyHex": pubkey}).Decode(&doc)
	if err == mongo.ErrNoDocuments {
		return 0, ErrValidatorNotFound
	}
	if err != nil {
		return 0, fmt.Errorf("lookup validator index: %w", err)
	}
	idx, parseErr := strconv.ParseInt(doc.ID, 10, 64)
	if parseErr != nil {
		return 0, fmt.Errorf("invalid validator index %q: %w", doc.ID, parseErr)
	}
	return idx, nil
}

// GetContractEventLogs returns paginated canonical receipt event logs emitted by
// contractAddress, with optional topic0 and inclusive block-number range filters.
func GetContractEventLogs(
	contractAddress string,
	topic0 string,
	fromBlock *int64,
	toBlock *int64,
	page, limit int,
) (*models.EventLogsResponse, error) {
	page, limit = clampPage(page, limit, 25, 100)
	canonical := normalizeAddress(contractAddress)
	if configs.EventLogsCollection == nil {
		return &models.EventLogsResponse{
			Address: canonical,
			Logs:    []models.EventLogRecord{},
			Page:    page,
			Limit:   limit,
		}, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	match := bson.M{"address": canonical}
	if topic0 != "" {
		values := topic0FilterValues(topic0)
		if len(values) == 1 {
			match["topic0"] = values[0]
		} else if len(values) > 1 {
			match["topic0"] = bson.M{"$in": values}
		}
	}
	if fromBlock != nil || toBlock != nil {
		heightRange := bson.M{}
		if fromBlock != nil {
			heightRange["$gte"] = *fromBlock
		}
		if toBlock != nil {
			heightRange["$lte"] = *toBlock
		}
		match["blockNumberInt"] = heightRange
	}

	total, err := aggregateCanonicalCount(ctx, configs.EventLogsCollection, canonicalCompanionPipeline(match))
	if err != nil {
		return nil, fmt.Errorf("count contract event logs: %w", err)
	}

	pipeline := append(
		canonicalCompanionPipeline(match),
		bson.M{"$sort": bson.D{{Key: "blockNumberInt", Value: -1}, {Key: "logIndexInt", Value: -1}}},
		bson.M{"$skip": int64(page-1) * int64(limit)},
		bson.M{"$limit": int64(limit)},
	)
	cursor, err := configs.EventLogsCollection.Aggregate(ctx, pipeline)
	if err != nil {
		return nil, fmt.Errorf("query contract event logs: %w", err)
	}
	defer cursor.Close(ctx)

	var logs []models.EventLogRecord
	if err := cursor.All(ctx, &logs); err != nil {
		return nil, fmt.Errorf("decode contract event logs: %w", err)
	}
	if logs == nil {
		logs = []models.EventLogRecord{}
	}
	return &models.EventLogsResponse{
		Address: canonical,
		Logs:    logs,
		Total:   total,
		Page:    page,
		Limit:   limit,
	}, nil
}

// GetAddressTokenApprovals projects the latest canonical approval state per
// (tokenAddress, spender, approvalKind, tokenId) granted by owner.
func GetAddressTokenApprovals(
	owner string,
	tokenFilter string,
	activeOnly bool,
	page, limit int,
) (*models.TokenApprovalsResponse, error) {
	page, limit = clampPage(page, limit, 25, 100)
	canonicalOwner := normalizeAddress(owner)
	if configs.TokenApprovalsCollection == nil {
		return &models.TokenApprovalsResponse{
			Owner:     canonicalOwner,
			Approvals: []models.TokenApprovalRecord{},
			Page:      page,
			Limit:     limit,
		}, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	match := bson.M{"owner": canonicalOwner}
	if tokenFilter != "" {
		match["tokenAddress"] = normalizeAddress(tokenFilter)
	}

	latestPipeline := append(
		canonicalCompanionPipeline(match),
		bson.M{"$sort": bson.D{{Key: "blockNumberInt", Value: -1}, {Key: "logIndexInt", Value: -1}}},
		bson.M{"$group": bson.M{
			"_id": bson.M{
				"tokenAddress": "$tokenAddress",
				"spender":      "$spender",
				"approvalKind": "$approvalKind",
				"tokenId":      bson.M{"$ifNull": []interface{}{"$tokenId", ""}},
			},
			"doc": bson.M{"$first": "$$ROOT"},
		}},
		bson.M{"$replaceRoot": bson.M{"newRoot": "$doc"}},
	)
	if activeOnly {
		latestPipeline = append(latestPipeline, bson.M{"$match": bson.M{"approved": true}})
	}

	countPipeline := append(append([]bson.M{}, latestPipeline...), bson.M{"$count": "total"})
	countCursor, err := configs.TokenApprovalsCollection.Aggregate(ctx, countPipeline)
	if err != nil {
		return nil, fmt.Errorf("count token approvals: %w", err)
	}
	defer countCursor.Close(ctx)
	var countRes []struct {
		Total int64 `bson:"total"`
	}
	if err := countCursor.All(ctx, &countRes); err != nil {
		return nil, fmt.Errorf("decode token approval count: %w", err)
	}
	var total int64
	if len(countRes) > 0 {
		total = countRes[0].Total
	}

	pagePipeline := append(
		latestPipeline,
		bson.M{"$sort": bson.D{{Key: "blockNumberInt", Value: -1}, {Key: "logIndexInt", Value: -1}}},
		bson.M{"$skip": int64(page-1) * int64(limit)},
		bson.M{"$limit": int64(limit)},
	)
	cursor, err := configs.TokenApprovalsCollection.Aggregate(ctx, pagePipeline)
	if err != nil {
		return nil, fmt.Errorf("query token approvals: %w", err)
	}
	defer cursor.Close(ctx)

	var rows []models.TokenApprovalRecord
	if err := cursor.All(ctx, &rows); err != nil {
		return nil, fmt.Errorf("decode token approvals: %w", err)
	}
	if rows == nil {
		rows = []models.TokenApprovalRecord{}
	}
	return &models.TokenApprovalsResponse{
		Owner:     canonicalOwner,
		Approvals: rows,
		Total:     total,
		Page:      page,
		Limit:     limit,
	}, nil
}

// topic0FilterValues expands a 32-byte (64-hex) Ethereum-style event signature
// topic to match both the literal input and QRVM64's right-padded 64-byte topic.
func topic0FilterValues(topic0 string) []string {
	lower := strings.ToLower(strings.TrimSpace(topic0))
	if lower == "" {
		return nil
	}
	if strings.HasPrefix(lower, "0x") && len(lower) == 66 {
		return []string{lower, lower + strings.Repeat("0", 64)}
	}
	return []string{lower}
}
