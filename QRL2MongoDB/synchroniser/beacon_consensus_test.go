package synchroniser

import (
	"context"
	"strconv"
	"testing"

	"QRL2MongoDB/models"
)

type fakeConsensusSource struct {
	head           *models.BeaconChainHeadResponse
	finalizedEpoch int64
	periodEpochs   int64
	slots          map[int64]*models.BeaconBlockTelemetry
	committees     map[int64][]string
	perf           []models.ValidatorPerformanceEntry
	committeeCalls int
}

func (f *fakeConsensusSource) ChainHead(context.Context) (*models.BeaconChainHeadResponse, error) {
	return f.head, nil
}

func (f *fakeConsensusSource) FinalizedEpoch(context.Context) (int64, error) {
	return f.finalizedEpoch, nil
}

func (f *fakeConsensusSource) BeaconBlockTelemetryAtSlot(_ context.Context, slot int64) (*models.BeaconBlockTelemetry, []models.BeaconDepositRecord, []models.VoluntaryExitRecord, error) {
	return f.slots[slot], nil, nil, nil
}

func (f *fakeConsensusSource) SyncCommitteeAtState(_ context.Context, _ string, epoch int64) ([]string, error) {
	f.committeeCalls++
	return f.committees[epoch], nil
}

func (f *fakeConsensusSource) SyncCommitteePeriodEpochs(context.Context) int64 {
	return f.periodEpochs
}

func (f *fakeConsensusSource) ValidatorPerformance(_ context.Context, _ []uint64) ([]models.ValidatorPerformanceEntry, error) {
	return f.perf, nil
}

type fakeConsensusStore struct {
	hasCursor     bool
	cursor        models.BeaconConsensusCursor
	savedSlots    []int64
	committees    map[string]models.SyncCommitteeRecord
	activeIndices []uint64
	savedPerf     map[string][]models.ValidatorPerformanceEntry
}

func (s *fakeConsensusStore) LoadCursor(context.Context) (models.BeaconConsensusCursor, bool, error) {
	return s.cursor, s.hasCursor, nil
}

func (s *fakeConsensusStore) SaveSlotAndCursor(_ context.Context, cursor models.BeaconConsensusCursor, tel *models.BeaconBlockTelemetry, _ []models.BeaconDepositRecord, _ []models.VoluntaryExitRecord) error {
	s.hasCursor = true
	s.cursor = cursor
	if tel != nil {
		s.savedSlots = append(s.savedSlots, tel.Slot)
	}
	return nil
}

func (s *fakeConsensusStore) SaveSyncCommittee(_ context.Context, rec models.SyncCommitteeRecord) error {
	if s.committees == nil {
		s.committees = make(map[string]models.SyncCommitteeRecord)
	}
	s.committees[rec.ID] = rec
	return nil
}

func (s *fakeConsensusStore) ListActiveValidatorIndices(context.Context) ([]uint64, error) {
	return s.activeIndices, nil
}

func (s *fakeConsensusStore) SaveValidatorPerformance(_ context.Context, epoch string, entries []models.ValidatorPerformanceEntry) error {
	if s.savedPerf == nil {
		s.savedPerf = make(map[string][]models.ValidatorPerformanceEntry)
	}
	s.savedPerf[epoch] = entries
	return nil
}

func TestWalkBeaconConsensusSlotsAdvancesCursorInBoundedBatches(t *testing.T) {
	timing := models.ChainTiming{SlotsPerEpoch: 10, SecondsPerSlot: 60, GenesisTime: 1700000000}
	slots := make(map[int64]*models.BeaconBlockTelemetry)
	for i := int64(0); i <= 40; i++ {
		if i%5 == 0 {
			continue // simulate missed slots
		}
		slots[i] = &models.BeaconBlockTelemetry{ID: i, Slot: i, ProposerIndex: strconv.FormatInt(i, 10)}
	}
	source := &fakeConsensusSource{finalizedEpoch: 4, slots: slots} // finalizedSlot = 40
	store := &fakeConsensusStore{}
	zero := int64(0)

	// Pass 1 processes slots 0..31 (batch size 32), leaving 32..40 -> more=true.
	more, err := walkBeaconConsensusSlots(context.Background(), source, store, timing, &zero)
	if err != nil {
		t.Fatalf("pass 1 error = %v", err)
	}
	if !more {
		t.Fatal("expected more=true after first 32-slot batch")
	}
	if store.cursor.NextSlot != 32 {
		t.Fatalf("cursor.NextSlot = %d, want 32", store.cursor.NextSlot)
	}

	// Pass 2 finishes slots 32..40 -> more=false, NextSlot=41.
	more, err = walkBeaconConsensusSlots(context.Background(), source, store, timing, &zero)
	if err != nil {
		t.Fatalf("pass 2 error = %v", err)
	}
	if more {
		t.Fatal("expected more=false after catching up to finalizedSlot")
	}
	if store.cursor.NextSlot != 41 {
		t.Fatalf("cursor.NextSlot = %d, want 41", store.cursor.NextSlot)
	}
	// 41 slots [0..40] minus 9 missed slots (0,5,10,15,20,25,30,35,40) = 32 saved telemetry docs.
	if len(store.savedSlots) != 32 {
		t.Fatalf("savedSlots count = %d, want 32", len(store.savedSlots))
	}
}

func TestSyncBeaconEpochMetadataRefreshesOncePerEpoch(t *testing.T) {
	source := &fakeConsensusSource{
		head:         &models.BeaconChainHeadResponse{HeadEpoch: "17", HeadSlot: "2176"},
		periodEpochs: 8,
		committees: map[int64][]string{
			17: {"1", "2", "3"},
			24: {"4", "5", "6"},
		},
		perf: []models.ValidatorPerformanceEntry{
			{Index: "1", CorrectlyVotedSource: true, CorrectlyVotedTarget: true, CorrectlyVotedHead: true, InactivityScore: 0},
		},
	}
	store := &fakeConsensusStore{activeIndices: []uint64{1}}
	lastEpoch := ""

	if err := syncBeaconEpochMetadata(context.Background(), source, store, &lastEpoch); err != nil {
		t.Fatalf("syncBeaconEpochMetadata() error = %v", err)
	}
	if lastEpoch != "17" {
		t.Fatalf("lastEpoch = %q, want 17", lastEpoch)
	}
	cur := store.committees["current"]
	if cur.Period != 2 || cur.StartEpoch != 16 || cur.EndEpoch != 23 || len(cur.Validators) != 3 {
		t.Fatalf("unexpected current committee: %+v", cur)
	}
	next := store.committees["next"]
	if next.Period != 3 || next.StartEpoch != 24 || next.EndEpoch != 31 || len(next.Validators) != 3 {
		t.Fatalf("unexpected next committee: %+v", next)
	}
	if len(store.savedPerf["17"]) != 1 {
		t.Fatalf("expected validator performance saved for epoch 17, got %+v", store.savedPerf)
	}

	// Second call within epoch 17 skips redundant committee fetches.
	callsBefore := source.committeeCalls
	if err := syncBeaconEpochMetadata(context.Background(), source, store, &lastEpoch); err != nil {
		t.Fatalf("second syncBeaconEpochMetadata() error = %v", err)
	}
	if source.committeeCalls != callsBefore {
		t.Fatalf("committeeCalls increased from %d to %d within same epoch", callsBefore, source.committeeCalls)
	}
}
