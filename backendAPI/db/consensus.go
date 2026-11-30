package db

import (
	"backendAPI/configs"
	"backendAPI/models"
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// ErrBeaconSlotNotFound indicates no indexed telemetry exists for the requested slot.
var ErrBeaconSlotNotFound = errors.New("beacon slot telemetry not found")

// GetBeaconDeposits returns paginated beacon staking deposits, optionally
// filtered by validator pubkey or withdrawal recipient address.
func GetBeaconDeposits(pubkey, recipient string, page, limit int) (*models.BeaconDepositsResponse, error) {
	page, limit = clampPage(page, limit, 25, 100)
	if configs.BeaconDepositsCollection == nil {
		return &models.BeaconDepositsResponse{
			Deposits: []models.BeaconDepositRecord{},
			Page:     page,
			Limit:    limit,
		}, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	filter := bson.M{}
	if trimmed := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(pubkey)), "0x"); trimmed != "" {
		filter["pubkey"] = trimmed
	}
	if strings.TrimSpace(recipient) != "" {
		filter["withdrawalRecipient"] = normalizeAddress(recipient)
	}

	total, err := configs.BeaconDepositsCollection.CountDocuments(ctx, filter)
	if err != nil {
		return nil, fmt.Errorf("count beacon deposits: %w", err)
	}

	opts := options.Find().
		SetSort(bson.D{{Key: "slot", Value: -1}, {Key: "depositIndex", Value: -1}}).
		SetSkip(int64(page-1) * int64(limit)).
		SetLimit(int64(limit))
	cur, err := configs.BeaconDepositsCollection.Find(ctx, filter, opts)
	if err != nil {
		return nil, fmt.Errorf("query beacon deposits: %w", err)
	}
	defer cur.Close(ctx)

	var rows []models.BeaconDepositRecord
	if err := cur.All(ctx, &rows); err != nil {
		return nil, fmt.Errorf("decode beacon deposits: %w", err)
	}
	if rows == nil {
		rows = []models.BeaconDepositRecord{}
	}
	return &models.BeaconDepositsResponse{
		Deposits: rows,
		Total:    total,
		Page:     page,
		Limit:    limit,
	}, nil
}

// GetVoluntaryExits returns paginated validator voluntary exits, optionally
// filtered to a single validator index.
func GetVoluntaryExits(validatorIndex string, page, limit int) (*models.VoluntaryExitsResponse, error) {
	page, limit = clampPage(page, limit, 25, 100)
	if configs.VoluntaryExitsCollection == nil {
		return &models.VoluntaryExitsResponse{
			Exits: []models.VoluntaryExitRecord{},
			Page:  page,
			Limit: limit,
		}, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	filter := bson.M{}
	if idx := strings.TrimSpace(validatorIndex); idx != "" {
		filter["validatorIndex"] = idx
	}

	total, err := configs.VoluntaryExitsCollection.CountDocuments(ctx, filter)
	if err != nil {
		return nil, fmt.Errorf("count voluntary exits: %w", err)
	}

	opts := options.Find().
		SetSort(bson.D{{Key: "exitEpoch", Value: -1}, {Key: "slot", Value: -1}}).
		SetSkip(int64(page-1) * int64(limit)).
		SetLimit(int64(limit))
	cur, err := configs.VoluntaryExitsCollection.Find(ctx, filter, opts)
	if err != nil {
		return nil, fmt.Errorf("query voluntary exits: %w", err)
	}
	defer cur.Close(ctx)

	var rows []models.VoluntaryExitRecord
	if err := cur.All(ctx, &rows); err != nil {
		return nil, fmt.Errorf("decode voluntary exits: %w", err)
	}
	if rows == nil {
		rows = []models.VoluntaryExitRecord{}
	}
	return &models.VoluntaryExitsResponse{
		Exits: rows,
		Total: total,
		Page:  page,
		Limit: limit,
	}, nil
}

// GetBeaconBlockTelemetry returns paginated per-slot consensus telemetry
// (graffiti, sync participation, proposer rewards), optionally filtered by proposer.
func GetBeaconBlockTelemetry(proposerIndex string, page, limit int) (*models.BeaconBlockTelemetryResponse, error) {
	page, limit = clampPage(page, limit, 25, 100)
	if configs.BeaconBlockTelemetryCollection == nil {
		return &models.BeaconBlockTelemetryResponse{
			Slots: []models.BeaconBlockTelemetry{},
			Page:  page,
			Limit: limit,
		}, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	filter := bson.M{}
	if idx := strings.TrimSpace(proposerIndex); idx != "" {
		filter["proposerIndex"] = idx
	}

	total, err := configs.BeaconBlockTelemetryCollection.CountDocuments(ctx, filter)
	if err != nil {
		return nil, fmt.Errorf("count beacon block telemetry: %w", err)
	}

	opts := options.Find().
		SetSort(bson.D{{Key: "slot", Value: -1}}).
		SetSkip(int64(page-1) * int64(limit)).
		SetLimit(int64(limit))
	cur, err := configs.BeaconBlockTelemetryCollection.Find(ctx, filter, opts)
	if err != nil {
		return nil, fmt.Errorf("query beacon block telemetry: %w", err)
	}
	defer cur.Close(ctx)

	var rows []models.BeaconBlockTelemetry
	if err := cur.All(ctx, &rows); err != nil {
		return nil, fmt.Errorf("decode beacon block telemetry: %w", err)
	}
	if rows == nil {
		rows = []models.BeaconBlockTelemetry{}
	}
	return &models.BeaconBlockTelemetryResponse{
		Slots: rows,
		Total: total,
		Page:  page,
		Limit: limit,
	}, nil
}

// GetBeaconSlotTelemetry returns consensus telemetry for a single beacon slot.
func GetBeaconSlotTelemetry(slot int64) (*models.BeaconBlockTelemetry, error) {
	if configs.BeaconBlockTelemetryCollection == nil {
		return nil, ErrBeaconSlotNotFound
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var rec models.BeaconBlockTelemetry
	err := configs.BeaconBlockTelemetryCollection.FindOne(ctx, bson.M{"_id": slot}).Decode(&rec)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, ErrBeaconSlotNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("query beacon slot telemetry %d: %w", slot, err)
	}
	return &rec, nil
}

// GetSyncCommittees returns the current and next sync committee rosters along
// with recent average participation computed over the latest 64 indexed slots.
func GetSyncCommittees() (*models.SyncCommitteesResponse, error) {
	resp := &models.SyncCommitteesResponse{}
	if configs.SyncCommitteesCollection == nil && configs.BeaconBlockTelemetryCollection == nil {
		return resp, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if configs.SyncCommitteesCollection != nil {
		var curRec models.SyncCommitteeRecord
		if err := configs.SyncCommitteesCollection.FindOne(ctx, bson.M{"_id": "current"}).Decode(&curRec); err == nil {
			if curRec.Validators == nil {
				curRec.Validators = []string{}
			}
			resp.Current = &curRec
		} else if !errors.Is(err, mongo.ErrNoDocuments) {
			return nil, fmt.Errorf("read current sync committee: %w", err)
		}

		var nextRec models.SyncCommitteeRecord
		if err := configs.SyncCommitteesCollection.FindOne(ctx, bson.M{"_id": "next"}).Decode(&nextRec); err == nil {
			if nextRec.Validators == nil {
				nextRec.Validators = []string{}
			}
			resp.Next = &nextRec
		} else if !errors.Is(err, mongo.ErrNoDocuments) {
			return nil, fmt.Errorf("read next sync committee: %w", err)
		}
	}

	if configs.BeaconBlockTelemetryCollection != nil {
		cur, err := configs.BeaconBlockTelemetryCollection.Find(
			ctx,
			bson.M{"syncCommitteeSize": bson.M{"$gt": 0}},
			options.Find().
				SetSort(bson.D{{Key: "slot", Value: -1}}).
				SetLimit(64).
				SetProjection(bson.M{"syncParticipationCount": 1, "syncCommitteeSize": 1}),
		)
		if err == nil {
			defer cur.Close(ctx)
			var samples []models.BeaconBlockTelemetry
			if cur.All(ctx, &samples) == nil {
				pct, n := ComputeSyncParticipationPct(samples)
				resp.RecentParticipationPct = pct
				resp.RecentParticipationSample = n
			}
		}
	}

	return resp, nil
}

// ComputeSyncParticipationPct computes rounded 2-decimal average sync committee
// participation percentage across non-empty telemetry samples.
func ComputeSyncParticipationPct(samples []models.BeaconBlockTelemetry) (float64, int) {
	var totalPart, totalSize int64
	count := 0
	for _, s := range samples {
		if s.SyncCommitteeSize <= 0 {
			continue
		}
		totalPart += int64(s.SyncParticipationCount)
		totalSize += int64(s.SyncCommitteeSize)
		count++
	}
	if count == 0 || totalSize == 0 {
		return 0, 0
	}
	pct := (float64(totalPart) / float64(totalSize)) * 100.0
	return math.Round(pct*100) / 100, count
}

// IsValidatorInCurrentSyncCommittee reports whether validatorIndex is in the
// active sync committee snapshot. Returns false cleanly when unavailable.
func IsValidatorInCurrentSyncCommittee(ctx context.Context, validatorIndex string) bool {
	if configs.SyncCommitteesCollection == nil || validatorIndex == "" {
		return false
	}
	var rec struct {
		ID string `bson:"_id"`
	}
	err := configs.SyncCommitteesCollection.FindOne(
		ctx,
		bson.M{"_id": "current", "validators": validatorIndex},
		options.FindOne().SetProjection(bson.M{"_id": 1}),
	).Decode(&rec)
	return err == nil
}
