package db

import (
	"backendAPI/models"
	"errors"
	"testing"
)

func TestComputeSyncParticipationPct(t *testing.T) {
	samples := []models.BeaconBlockTelemetry{
		{SyncParticipationCount: 120, SyncCommitteeSize: 128},
		{SyncParticipationCount: 128, SyncCommitteeSize: 128},
		{SyncParticipationCount: 0, SyncCommitteeSize: 0}, // skipped
	}
	pct, n := ComputeSyncParticipationPct(samples)
	if n != 2 {
		t.Fatalf("sample count = %d, want 2", n)
	}
	// (120 + 128) / 256 * 100 = 96.875 -> 96.88
	if pct != 96.88 {
		t.Fatalf("pct = %.2f, want 96.88", pct)
	}

	pct, n = ComputeSyncParticipationPct(nil)
	if pct != 0 || n != 0 {
		t.Fatalf("empty samples = (%.2f, %d), want (0, 0)", pct, n)
	}
}

func TestConsensusNilCollectionsReturnEmpty(t *testing.T) {
	deps, err := GetBeaconDeposits("", "", 1, 25)
	if err != nil || len(deps.Deposits) != 0 {
		t.Fatalf("GetBeaconDeposits() = (%+v, %v)", deps, err)
	}
	exits, err := GetVoluntaryExits("", 1, 25)
	if err != nil || len(exits.Exits) != 0 {
		t.Fatalf("GetVoluntaryExits() = (%+v, %v)", exits, err)
	}
	tel, err := GetBeaconBlockTelemetry("", 1, 25)
	if err != nil || len(tel.Slots) != 0 {
		t.Fatalf("GetBeaconBlockTelemetry() = (%+v, %v)", tel, err)
	}
	if _, err := GetBeaconSlotTelemetry(42); !errors.Is(err, ErrBeaconSlotNotFound) {
		t.Fatalf("GetBeaconSlotTelemetry(42) err = %v, want ErrBeaconSlotNotFound", err)
	}
	sc, err := GetSyncCommittees()
	if err != nil || sc == nil || sc.Current != nil || sc.Next != nil {
		t.Fatalf("GetSyncCommittees() = (%+v, %v)", sc, err)
	}
}
