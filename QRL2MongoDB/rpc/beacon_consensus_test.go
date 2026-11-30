package rpc

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"QRL2MongoDB/models"
)

func testConsensusClient(serverURL string) *SlotAssignmentClient {
	timing := models.ChainTiming{
		SlotsPerEpoch:  128,
		SecondsPerSlot: 60,
		GenesisTime:    1700000000,
	}
	client := NewSlotAssignmentClient(serverURL, timing)
	client.interval = 0
	return client
}

func TestBeaconBlockTelemetryAtSlot(t *testing.T) {
	recipientHex := "0x" + strings.Repeat("ab", 64)
	recipientCanon := "Q" + strings.Repeat("ab", 64)
	pubkeyHex := "0x" + strings.Repeat("12", 64)
	// "Shorscan-v2" right-padded with NUL bytes to 32 bytes.
	graffitiHex := "0x53686f727363616e2d7632" + strings.Repeat("00", 21)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/qrl/v1/beacon/blocks/128":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"execution_optimistic": false,
				"data": {
					"message": {
						"slot": "128",
						"proposer_index": "7",
						"body": {
							"graffiti": "` + graffitiHex + `",
							"execution_data": {"deposit_count": "42"},
							"attestations": [{}, {}, {}],
							"deposits": [{
								"data": {
									"pubkey": "` + pubkeyHex + `",
									"withdrawal_recipient": "` + recipientHex + `",
									"amount": "40000000000000",
									"randao_commitment": "0x` + strings.Repeat("cd", 32) + `"
								}
							}],
							"voluntary_exits": [{
								"message": {"epoch": "9", "validator_index": "15"}
							}],
							"sync_aggregate": {
								"sync_committee_bits": "0xff0f"
							}
						}
					}
				}
			}`))
		case "/qrl/v1/beacon/rewards/blocks/128":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"execution_optimistic": false,
				"data": {
					"proposer_index": "7",
					"total": "123456",
					"attestations": "100000",
					"sync_aggregate": "20000",
					"proposer_slashings": "3000",
					"attester_slashings": "456"
				}
			}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client := testConsensusClient(srv.URL)
	tel, deps, exits, err := client.BeaconBlockTelemetryAtSlot(context.Background(), 128)
	if err != nil {
		t.Fatalf("BeaconBlockTelemetryAtSlot() error = %v", err)
	}
	if tel == nil {
		t.Fatal("expected non-nil telemetry")
	}
	if tel.Slot != 128 || tel.Epoch != 1 || tel.ProposerIndex != "7" {
		t.Fatalf("unexpected slot/epoch/proposer: %+v", tel)
	}
	if tel.GraffitiText != "Shorscan-v2" {
		t.Fatalf("GraffitiText = %q, want Shorscan-v2", tel.GraffitiText)
	}
	if tel.AttestationCount != 3 || tel.DepositCount != 1 || tel.VoluntaryExitCount != 1 {
		t.Fatalf("unexpected counts: %+v", tel)
	}
	if tel.SyncParticipationCount != 12 || tel.SyncCommitteeSize != 16 {
		t.Fatalf("sync bits = %d/%d, want 12/16", tel.SyncParticipationCount, tel.SyncCommitteeSize)
	}
	if tel.ProposerRewardTotal != "123456" || tel.ProposerRewardSlashings != "3456" {
		t.Fatalf("rewards = total:%q slashings:%q, want 123456/3456", tel.ProposerRewardTotal, tel.ProposerRewardSlashings)
	}
	if len(deps) != 1 || deps[0].WithdrawalRecipient != recipientCanon || deps[0].AmountShor != "40000000000000" {
		t.Fatalf("unexpected deposits: %+v", deps)
	}
	if len(exits) != 1 || exits[0].ValidatorIndex != "15" || exits[0].ExitEpoch != 9 {
		t.Fatalf("unexpected voluntary exits: %+v", exits)
	}
}

func TestBeaconBlockTelemetryAtSlotMissingAndRewardsFallback(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/qrl/v1/beacon/blocks/10":
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"code":404,"message":"Could not find requested block"}`))
		case "/qrl/v1/beacon/blocks/11":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"execution_optimistic": false,
				"data": {
					"message": {
						"slot": "11",
						"proposer_index": "2",
						"body": {
							"graffiti": "0x` + strings.Repeat("00", 32) + `",
							"attestations": [],
							"deposits": [],
							"voluntary_exits": []
						}
					}
				}
			}`))
		case "/qrl/v1/beacon/rewards/blocks/11":
			w.WriteHeader(http.StatusNotImplemented)
			_, _ = w.Write([]byte(`{"code":501,"message":"not implemented"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client := testConsensusClient(srv.URL)

	tel, deps, exits, err := client.BeaconBlockTelemetryAtSlot(context.Background(), 10)
	if err != nil || tel != nil || len(deps) != 0 || len(exits) != 0 {
		t.Fatalf("missed slot = (%v, %v, %v, %v), want all nil", tel, deps, exits, err)
	}

	tel, _, _, err = client.BeaconBlockTelemetryAtSlot(context.Background(), 11)
	if err != nil || tel == nil {
		t.Fatalf("fallback slot = (%v, %v), want non-nil telemetry and nil error", tel, err)
	}
	if tel.ProposerRewardTotal != "" {
		t.Fatalf("expected empty rewards on 501 fallback, got %q", tel.ProposerRewardTotal)
	}
}

func TestSyncCommitteeAndValidatorPerformance(t *testing.T) {
	var receivedIndices []uint64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/qrl/v1/beacon/states/head/sync_committees":
			if r.URL.Query().Get("epoch") != "16" {
				t.Errorf("epoch query = %q, want 16", r.URL.Query().Get("epoch"))
			}
			_, _ = w.Write([]byte(`{"execution_optimistic":false,"data":{"validators":["3","12","99"]}}`))
		case "/qrysm/validators/performance":
			var req struct {
				Indices []uint64 `json:"indices"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				t.Errorf("decode perf request: %v", err)
			}
			receivedIndices = req.Indices
			_, _ = w.Write([]byte(`{
				"correctly_voted_source": [true, false],
				"correctly_voted_target": [true, true],
				"correctly_voted_head":   [true, false],
				"inactivity_scores":      [0, 14]
			}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client := testConsensusClient(srv.URL)
	members, err := client.SyncCommitteeAtState(context.Background(), "head", 16)
	if err != nil {
		t.Fatalf("SyncCommitteeAtState() error = %v", err)
	}
	if len(members) != 3 || members[0] != "3" || members[2] != "99" {
		t.Fatalf("unexpected sync committee members: %v", members)
	}

	perf, err := client.ValidatorPerformance(context.Background(), []uint64{3, 12})
	if err != nil {
		t.Fatalf("ValidatorPerformance() error = %v", err)
	}
	if len(receivedIndices) != 2 || receivedIndices[0] != 3 || receivedIndices[1] != 12 {
		t.Fatalf("unexpected request indices: %v", receivedIndices)
	}
	if len(perf) != 2 || perf[0].Index != "3" || !perf[0].CorrectlyVotedHead || perf[1].InactivityScore != 14 {
		t.Fatalf("unexpected performance entries: %+v", perf)
	}
}

func TestDecodeGraffitiTextAndCountSyncBits(t *testing.T) {
	if got := DecodeGraffitiText("0x" + strings.Repeat("00", 32)); got != "" {
		t.Fatalf("all-zero graffiti = %q, want empty", got)
	}
	if got := DecodeGraffitiText("0x01020304"); got != "" {
		t.Fatalf("control-byte binary graffiti = %q, want empty", got)
	}
	if got := DecodeGraffitiText("0x51524c2056616c696461746f72"); got != "QRL Validator" {
		t.Fatalf("graffiti = %q, want QRL Validator", got)
	}
	part, size := CountSyncCommitteeBits("0x" + strings.Repeat("ff", 16))
	if part != 128 || size != 128 {
		t.Fatalf("CountSyncCommitteeBits(16*0xff) = (%d, %d), want (128, 128)", part, size)
	}
}
