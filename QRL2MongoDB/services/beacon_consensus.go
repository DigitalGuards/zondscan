package services

import (
	"context"
	"errors"
	"fmt"
	"time"

	"QRL2MongoDB/configs"
	"QRL2MongoDB/models"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// StoreBeaconSlotConsensus idempotently persists one beacon slot's telemetry,
// staking deposits, and voluntary exits.
func StoreBeaconSlotConsensus(
	ctx context.Context,
	telemetry *models.BeaconBlockTelemetry,
	deposits []models.BeaconDepositRecord,
	exits []models.VoluntaryExitRecord,
) error {
	var errs []error
	if telemetry != nil && configs.BeaconBlockTelemetryCollection != nil {
		if _, err := configs.BeaconBlockTelemetryCollection.ReplaceOne(
			ctx,
			bson.M{"_id": telemetry.ID},
			telemetry,
			options.Replace().SetUpsert(true),
		); err != nil {
			errs = append(errs, fmt.Errorf("store beacon telemetry slot %d: %w", telemetry.Slot, err))
		}
	}
	if len(deposits) > 0 && configs.BeaconDepositsCollection != nil {
		ops := make([]mongo.WriteModel, 0, len(deposits))
		for _, dep := range deposits {
			ops = append(ops, mongo.NewReplaceOneModel().
				SetFilter(bson.M{"_id": dep.ID}).
				SetReplacement(dep).
				SetUpsert(true))
		}
		if _, err := configs.BeaconDepositsCollection.BulkWrite(ctx, ops, options.BulkWrite().SetOrdered(false)); err != nil {
			errs = append(errs, fmt.Errorf("store beacon deposits: %w", err))
		}
	}
	if len(exits) > 0 && configs.VoluntaryExitsCollection != nil {
		ops := make([]mongo.WriteModel, 0, len(exits))
		for _, ex := range exits {
			ops = append(ops, mongo.NewReplaceOneModel().
				SetFilter(bson.M{"_id": ex.ID}).
				SetReplacement(ex).
				SetUpsert(true))
		}
		if _, err := configs.VoluntaryExitsCollection.BulkWrite(ctx, ops, options.BulkWrite().SetOrdered(false)); err != nil {
			errs = append(errs, fmt.Errorf("store voluntary exits: %w", err))
		}
	}
	return errors.Join(errs...)
}

// StoreSyncCommittee upserts one sync committee snapshot ("current" or "next").
func StoreSyncCommittee(ctx context.Context, record models.SyncCommitteeRecord) error {
	if configs.SyncCommitteesCollection == nil {
		return nil
	}
	record.UpdatedAt = time.Now().Unix()
	_, err := configs.SyncCommitteesCollection.ReplaceOne(
		ctx,
		bson.M{"_id": record.ID},
		record,
		options.Replace().SetUpsert(true),
	)
	return err
}

// StoreValidatorPerformance updates attestation accuracy and inactivity scores
// on existing validator documents without overwriting core validator fields.
func StoreValidatorPerformance(
	ctx context.Context,
	epoch string,
	entries []models.ValidatorPerformanceEntry,
) error {
	if len(entries) == 0 || configs.ValidatorsCollections == nil {
		return nil
	}
	ops := make([]mongo.WriteModel, 0, len(entries))
	for _, e := range entries {
		ops = append(ops, mongo.NewUpdateOneModel().
			SetFilter(bson.M{"_id": e.Index}).
			SetUpdate(bson.M{"$set": bson.M{
				"inactivityScore":      e.InactivityScore,
				"correctlyVotedSource": e.CorrectlyVotedSource,
				"correctlyVotedTarget": e.CorrectlyVotedTarget,
				"correctlyVotedHead":   e.CorrectlyVotedHead,
				"performanceEpoch":     epoch,
			}}))
	}
	_, err := configs.ValidatorsCollections.BulkWrite(ctx, ops, options.BulkWrite().SetOrdered(false))
	return err
}
