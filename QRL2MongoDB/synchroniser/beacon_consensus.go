package synchroniser

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strconv"
	"time"

	"QRL2MongoDB/configs"
	"QRL2MongoDB/models"
	"QRL2MongoDB/services"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"go.uber.org/zap"
)

const (
	beaconConsensusCursorID              = "beacon_consensus_cursor"
	beaconConsensusBatchSize             = 32
	beaconConsensusInitialLookback int64 = 1024
)

type beaconConsensusSource interface {
	ChainHead(context.Context) (*models.BeaconChainHeadResponse, error)
	FinalizedEpoch(context.Context) (int64, error)
	BeaconBlockTelemetryAtSlot(context.Context, int64) (*models.BeaconBlockTelemetry, []models.BeaconDepositRecord, []models.VoluntaryExitRecord, error)
	SyncCommitteeAtState(context.Context, string, int64) ([]string, error)
	SyncCommitteePeriodEpochs(context.Context) int64
	ValidatorPerformance(context.Context, []uint64) ([]models.ValidatorPerformanceEntry, error)
}

type beaconConsensusStore interface {
	LoadCursor(context.Context) (models.BeaconConsensusCursor, bool, error)
	SaveSlotAndCursor(context.Context, models.BeaconConsensusCursor, *models.BeaconBlockTelemetry, []models.BeaconDepositRecord, []models.VoluntaryExitRecord) error
	SaveSyncCommittee(context.Context, models.SyncCommitteeRecord) error
	ListActiveValidatorIndices(context.Context) ([]uint64, error)
	SaveValidatorPerformance(context.Context, string, []models.ValidatorPerformanceEntry) error
}

// walkBeaconConsensusSlots walks finalized beacon slots in bounded batches,
// persisting per-slot telemetry, deposits, and voluntary exits and advancing
// a durable cursor. Returns (true, nil) when more finalized slots remain.
func walkBeaconConsensusSlots(
	ctx context.Context,
	source beaconConsensusSource,
	store beaconConsensusStore,
	timing models.ChainTiming,
	startSlotOverride *int64,
) (bool, error) {
	if err := timing.Validate(); err != nil {
		return false, err
	}
	finalizedEpoch, err := source.FinalizedEpoch(ctx)
	if err != nil {
		return false, err
	}
	finalizedSlot := finalizedEpoch * timing.SlotsPerEpoch
	if finalizedSlot < 0 {
		return false, errors.New("negative finalized slot")
	}

	cursor, exists, err := store.LoadCursor(ctx)
	if err != nil {
		return false, err
	}
	if !exists || cursor.GenesisTime != timing.GenesisTime {
		startSlot := finalizedSlot - beaconConsensusInitialLookback
		if startSlot < 0 {
			startSlot = 0
		}
		if startSlotOverride != nil && *startSlotOverride >= 0 {
			startSlot = *startSlotOverride
		}
		cursor = models.BeaconConsensusCursor{
			ID:          beaconConsensusCursorID,
			GenesisTime: timing.GenesisTime,
			NextSlot:    startSlot,
			UpdatedAt:   time.Now().Unix(),
		}
		if err := store.SaveSlotAndCursor(ctx, cursor, nil, nil, nil); err != nil {
			return false, err
		}
	}
	if cursor.NextSlot < 0 {
		return false, errors.New("invalid beacon consensus cursor")
	}

	for count := 0; count < beaconConsensusBatchSize && cursor.NextSlot <= finalizedSlot; count++ {
		if err := ctx.Err(); err != nil {
			return false, err
		}
		slot := cursor.NextSlot
		telemetry, deposits, exits, err := source.BeaconBlockTelemetryAtSlot(ctx, slot)
		if err != nil {
			return false, fmt.Errorf("beacon consensus slot %d: %w", slot, err)
		}
		cursor.NextSlot = slot + 1
		cursor.UpdatedAt = time.Now().Unix()
		if err := store.SaveSlotAndCursor(ctx, cursor, telemetry, deposits, exits); err != nil {
			return false, err
		}
	}
	return cursor.NextSlot <= finalizedSlot, nil
}

// syncBeaconEpochMetadata refreshes current/next sync committee rosters and
// per-validator attestation performance + inactivity scores once per head epoch.
func syncBeaconEpochMetadata(
	ctx context.Context,
	source beaconConsensusSource,
	store beaconConsensusStore,
	lastEpoch *string,
) error {
	head, err := source.ChainHead(ctx)
	if err != nil {
		return fmt.Errorf("read beacon head for consensus metadata: %w", err)
	}
	if lastEpoch != nil && *lastEpoch == head.HeadEpoch {
		return nil
	}
	headEpoch, err := strconv.ParseInt(head.HeadEpoch, 10, 64)
	if err != nil || headEpoch < 0 {
		return fmt.Errorf("invalid beacon head epoch %q", head.HeadEpoch)
	}
	periodEpochs := source.SyncCommitteePeriodEpochs(ctx)
	if periodEpochs <= 0 {
		periodEpochs = 8
	}
	currentPeriod := headEpoch / periodEpochs
	currentStart := currentPeriod * periodEpochs
	currentEnd := currentStart + periodEpochs - 1

	if members, err := source.SyncCommitteeAtState(ctx, "head", headEpoch); err == nil && len(members) > 0 {
		rec := models.SyncCommitteeRecord{
			ID:         "current",
			Period:     currentPeriod,
			StartEpoch: currentStart,
			EndEpoch:   currentEnd,
			Validators: members,
			UpdatedAt:  time.Now().Unix(),
		}
		if saveErr := store.SaveSyncCommittee(ctx, rec); saveErr != nil {
			return saveErr
		}
	} else if err != nil {
		configs.Logger.Warn("Sync committee (current) unavailable", zap.Error(err))
	}

	nextPeriod := currentPeriod + 1
	nextStart := nextPeriod * periodEpochs
	nextEnd := nextStart + periodEpochs - 1
	if members, err := source.SyncCommitteeAtState(ctx, "head", nextStart); err == nil && len(members) > 0 {
		rec := models.SyncCommitteeRecord{
			ID:         "next",
			Period:     nextPeriod,
			StartEpoch: nextStart,
			EndEpoch:   nextEnd,
			Validators: members,
			UpdatedAt:  time.Now().Unix(),
		}
		if saveErr := store.SaveSyncCommittee(ctx, rec); saveErr != nil {
			return saveErr
		}
	}

	if indices, err := store.ListActiveValidatorIndices(ctx); err == nil && len(indices) > 0 {
		if perf, pErr := source.ValidatorPerformance(ctx, indices); pErr == nil && len(perf) > 0 {
			if saveErr := store.SaveValidatorPerformance(ctx, head.HeadEpoch, perf); saveErr != nil {
				return saveErr
			}
		} else if pErr != nil {
			configs.Logger.Warn("Validator performance endpoint unavailable", zap.Error(pErr))
		}
	}

	if lastEpoch != nil {
		*lastEpoch = head.HeadEpoch
	}
	return nil
}

type mongoBeaconConsensusStore struct{}

func (mongoBeaconConsensusStore) LoadCursor(ctx context.Context) (models.BeaconConsensusCursor, bool, error) {
	readCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var cursor models.BeaconConsensusCursor
	err := configs.GetCollection(configs.DB, "sync_state").FindOne(readCtx, bson.M{"_id": beaconConsensusCursorID}).Decode(&cursor)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return cursor, false, nil
	}
	return cursor, err == nil, err
}

func (mongoBeaconConsensusStore) SaveSlotAndCursor(
	ctx context.Context,
	cursor models.BeaconConsensusCursor,
	telemetry *models.BeaconBlockTelemetry,
	deposits []models.BeaconDepositRecord,
	exits []models.VoluntaryExitRecord,
) error {
	return slotAssignmentMutation(ctx, func(writeCtx context.Context) error {
		if err := services.StoreBeaconSlotConsensus(writeCtx, telemetry, deposits, exits); err != nil {
			return err
		}
		if err := writeCtx.Err(); err != nil {
			return err
		}
		_, err := configs.GetCollection(configs.DB, "sync_state").UpdateOne(
			writeCtx,
			bson.M{"_id": beaconConsensusCursorID},
			bson.M{"$set": cursor},
			options.Update().SetUpsert(true),
		)
		return err
	})
}

func (mongoBeaconConsensusStore) SaveSyncCommittee(ctx context.Context, record models.SyncCommitteeRecord) error {
	return slotAssignmentMutation(ctx, func(writeCtx context.Context) error {
		return services.StoreSyncCommittee(writeCtx, record)
	})
}

func (mongoBeaconConsensusStore) ListActiveValidatorIndices(ctx context.Context) ([]uint64, error) {
	if configs.ValidatorsCollections == nil {
		return nil, nil
	}
	readCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cur, err := configs.ValidatorsCollections.Find(
		readCtx,
		bson.M{"status": bson.M{"$in": []string{"active_ongoing", "active_exiting", "active_slashed"}}},
		options.Find().SetProjection(bson.M{"_id": 1}),
	)
	if err != nil {
		return nil, err
	}
	defer cur.Close(readCtx)
	var rows []struct {
		ID string `bson:"_id"`
	}
	if err := cur.All(readCtx, &rows); err != nil {
		return nil, err
	}
	indices := make([]uint64, 0, len(rows))
	for _, r := range rows {
		if idx, parseErr := strconv.ParseUint(r.ID, 10, 64); parseErr == nil {
			indices = append(indices, idx)
		}
	}
	return indices, nil
}

func (mongoBeaconConsensusStore) SaveValidatorPerformance(
	ctx context.Context,
	epoch string,
	entries []models.ValidatorPerformanceEntry,
) error {
	return slotAssignmentMutation(ctx, func(writeCtx context.Context) error {
		return services.StoreValidatorPerformance(writeCtx, epoch, entries)
	})
}

func parseBeaconConsensusStartSlotEnv() *int64 {
	raw := os.Getenv("BEACON_CONSENSUS_START_SLOT")
	if raw == "" {
		return nil
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v < 0 {
		return nil
	}
	return &v
}

// StartBeaconConsensusSync indexes finalized beacon block telemetry (graffiti,
// sync committee participation, proposer rewards), staking deposits, voluntary
// exits, sync committee rosters, and validator attestation performance.
func StartBeaconConsensusSync(stopCh <-chan struct{}) {
	startSlotOverride := parseBeaconConsensusStartSlotEnv()
	lastMetaEpoch := ""
	store := mongoBeaconConsensusStore{}
	chainClock.startWorker(stopCh, "Beacon consensus telemetry", func(ctx context.Context) (bool, error) {
		if err := syncBeaconEpochMetadata(ctx, chainClock.beacon, store, &lastMetaEpoch); err != nil {
			configs.Logger.Warn("Beacon epoch consensus metadata pass failed", zap.Error(err))
		}
		return walkBeaconConsensusSlots(ctx, chainClock.beacon, store, chainClock.timing, startSlotOverride)
	})
}
