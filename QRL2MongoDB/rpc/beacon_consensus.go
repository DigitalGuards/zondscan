package rpc

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"math/bits"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"QRL2MongoDB/models"
	"QRL2MongoDB/validation"
)

const (
	defaultEpochsPerSyncCommitteePeriod int64 = 8
	validatorPerformanceBatchSize             = 500
)

type consensusBlockResponse struct {
	Optimistic bool `json:"execution_optimistic"`
	Data       struct {
		Message struct {
			Slot          string `json:"slot"`
			ProposerIndex string `json:"proposer_index"`
			Body          struct {
				Graffiti      string `json:"graffiti"`
				ExecutionData *struct {
					DepositCount string `json:"deposit_count"`
				} `json:"execution_data"`
				Attestations []json.RawMessage `json:"attestations"`
				Deposits     []struct {
					Data *struct {
						Pubkey              string `json:"pubkey"`
						WithdrawalRecipient string `json:"withdrawal_recipient"`
						Amount              string `json:"amount"`
						RandaoCommitment    string `json:"randao_commitment"`
					} `json:"data"`
				} `json:"deposits"`
				VoluntaryExits []struct {
					Message *struct {
						Epoch          string `json:"epoch"`
						ValidatorIndex string `json:"validator_index"`
					} `json:"message"`
				} `json:"voluntary_exits"`
				SyncAggregate *struct {
					SyncCommitteeBits string `json:"sync_committee_bits"`
				} `json:"sync_aggregate"`
			} `json:"body"`
		} `json:"message"`
	} `json:"data"`
}

type blockRewardsResponse struct {
	Optimistic bool `json:"execution_optimistic"`
	Data       struct {
		ProposerIndex     string `json:"proposer_index"`
		Total             string `json:"total"`
		Attestations      string `json:"attestations"`
		SyncAggregate     string `json:"sync_aggregate"`
		ProposerSlashings string `json:"proposer_slashings"`
		AttesterSlashings string `json:"attester_slashings"`
	} `json:"data"`
}

// BeaconBlockTelemetryAtSlot fetches one canonical beacon block and its block
// rewards to extract graffiti, sync-committee participation, proposer rewards,
// staking deposits, and voluntary exits. Missing (skipped) slots return nil
// records with nil error.
func (c *SlotAssignmentClient) BeaconBlockTelemetryAtSlot(
	ctx context.Context,
	slot int64,
) (*models.BeaconBlockTelemetry, []models.BeaconDepositRecord, []models.VoluntaryExitRecord, error) {
	if slot < 0 {
		return nil, nil, nil, errors.New("invalid beacon telemetry slot")
	}
	var resp consensusBlockResponse
	if err := c.getWithLimit(ctx, "/qrl/v1/beacon/blocks/"+strconv.FormatInt(slot, 10), &resp, maxBeaconBlockResponse); err != nil {
		var status *beaconStatusError
		if errors.As(err, &status) && status.missingBlock {
			return nil, nil, nil, nil
		}
		return nil, nil, nil, err
	}
	if resp.Optimistic {
		return nil, nil, nil, errors.New("optimistic beacon block")
	}
	msg := resp.Data.Message
	parsedSlot, err := strconv.ParseInt(msg.Slot, 10, 64)
	if err != nil || parsedSlot != slot {
		return nil, nil, nil, errors.New("mismatched beacon block slot")
	}
	proposerIndex, err := canonicalValidatorIndex(msg.ProposerIndex)
	if err != nil {
		return nil, nil, nil, err
	}
	epoch, err := c.timing.EpochAtSlot(slot)
	if err != nil {
		return nil, nil, nil, err
	}
	ts := c.timing.GenesisTime + slot*c.timing.SecondsPerSlot

	graffitiHex := strings.ToLower(strings.TrimSpace(msg.Body.Graffiti))
	execDepositCount := ""
	if msg.Body.ExecutionData != nil {
		execDepositCount = msg.Body.ExecutionData.DepositCount
	}
	syncPart, syncSize := 0, 0
	if msg.Body.SyncAggregate != nil {
		syncPart, syncSize = CountSyncCommitteeBits(msg.Body.SyncAggregate.SyncCommitteeBits)
	}

	telemetry := &models.BeaconBlockTelemetry{
		ID:                     slot,
		Slot:                   slot,
		Epoch:                  epoch,
		ProposerIndex:          proposerIndex,
		Timestamp:              ts,
		Graffiti:               graffitiHex,
		GraffitiText:           DecodeGraffitiText(graffitiHex),
		AttestationCount:       len(msg.Body.Attestations),
		DepositCount:           len(msg.Body.Deposits),
		ExecutionDepositCount:  execDepositCount,
		VoluntaryExitCount:     len(msg.Body.VoluntaryExits),
		SyncParticipationCount: syncPart,
		SyncCommitteeSize:      syncSize,
	}

	// Best-effort proposer reward enrichment; nodes without the rewards API
	// return 404/501 and keep block telemetry intact.
	if rewards, rErr := c.BlockRewardsAtSlot(ctx, slot); rErr == nil && rewards != nil {
		telemetry.ProposerRewardTotal = rewards.Total
		telemetry.ProposerRewardAttestations = rewards.Attestations
		telemetry.ProposerRewardSyncAggregate = rewards.SyncAggregate
		telemetry.ProposerRewardSlashings = rewards.Slashings
	}

	deposits := make([]models.BeaconDepositRecord, 0, len(msg.Body.Deposits))
	for idx, d := range msg.Body.Deposits {
		if d.Data == nil {
			continue
		}
		recipient := strings.TrimSpace(d.Data.WithdrawalRecipient)
		if validation.ValidateAddress(recipient) == nil {
			recipient = validation.ConvertToQAddress(recipient)
		} else {
			recipient = strings.TrimPrefix(strings.ToLower(recipient), "0x")
		}
		deposits = append(deposits, models.BeaconDepositRecord{
			ID:                  fmt.Sprintf("%d:%d", slot, idx),
			Slot:                slot,
			Epoch:               epoch,
			DepositIndex:        idx,
			Pubkey:              strings.TrimPrefix(strings.ToLower(d.Data.Pubkey), "0x"),
			WithdrawalRecipient: recipient,
			AmountShor:          d.Data.Amount,
			RandaoCommitment:    strings.TrimPrefix(strings.ToLower(d.Data.RandaoCommitment), "0x"),
			Timestamp:           ts,
		})
	}

	exits := make([]models.VoluntaryExitRecord, 0, len(msg.Body.VoluntaryExits))
	for _, ex := range msg.Body.VoluntaryExits {
		if ex.Message == nil {
			continue
		}
		vIdx, vErr := canonicalValidatorIndex(ex.Message.ValidatorIndex)
		if vErr != nil {
			continue
		}
		exitEpoch, eErr := strconv.ParseInt(ex.Message.Epoch, 10, 64)
		if eErr != nil || exitEpoch < 0 {
			continue
		}
		exits = append(exits, models.VoluntaryExitRecord{
			ID:             vIdx,
			ValidatorIndex: vIdx,
			ExitEpoch:      exitEpoch,
			Slot:           slot,
			BlockEpoch:     epoch,
			Timestamp:      ts,
		})
	}

	return telemetry, deposits, exits, nil
}

// BlockRewards holds parsed proposer rewards in Shor for one beacon slot.
type BlockRewards struct {
	ProposerIndex string
	Total         string
	Attestations  string
	SyncAggregate string
	Slashings     string
}

// BlockRewardsAtSlot queries GET /qrl/v1/beacon/rewards/blocks/{slot}.
func (c *SlotAssignmentClient) BlockRewardsAtSlot(ctx context.Context, slot int64) (*BlockRewards, error) {
	if slot < 0 {
		return nil, errors.New("invalid reward slot")
	}
	var resp blockRewardsResponse
	if err := c.get(ctx, "/qrl/v1/beacon/rewards/blocks/"+strconv.FormatInt(slot, 10), &resp); err != nil {
		var status *beaconStatusError
		if errors.As(err, &status) && (status.status == http.StatusNotFound || status.status == http.StatusNotImplemented) {
			return nil, nil
		}
		return nil, err
	}
	if resp.Optimistic {
		return nil, errors.New("optimistic block rewards")
	}
	slashSum := sumDecimalStrings(resp.Data.ProposerSlashings, resp.Data.AttesterSlashings)
	return &BlockRewards{
		ProposerIndex: resp.Data.ProposerIndex,
		Total:         resp.Data.Total,
		Attestations:  resp.Data.Attestations,
		SyncAggregate: resp.Data.SyncAggregate,
		Slashings:     slashSum,
	}, nil
}

// SyncCommitteeAtState reads GET /qrl/v1/beacon/states/{stateID}/sync_committees.
func (c *SlotAssignmentClient) SyncCommitteeAtState(ctx context.Context, stateID string, epoch int64) ([]string, error) {
	path := "/qrl/v1/beacon/states/" + stateID + "/sync_committees"
	if epoch >= 0 {
		path += "?epoch=" + strconv.FormatInt(epoch, 10)
	}
	var resp struct {
		Optimistic bool `json:"execution_optimistic"`
		Data       struct {
			Validators []string `json:"validators"`
		} `json:"data"`
	}
	if err := c.get(ctx, path, &resp); err != nil {
		return nil, err
	}
	if resp.Optimistic {
		return nil, errors.New("optimistic sync committee")
	}
	out := make([]string, 0, len(resp.Data.Validators))
	for _, raw := range resp.Data.Validators {
		idx, err := canonicalValidatorIndex(raw)
		if err != nil {
			return nil, err
		}
		out = append(out, idx)
	}
	return out, nil
}

// SyncCommitteePeriodEpochs reads EPOCHS_PER_SYNC_COMMITTEE_PERIOD from the
// beacon config spec, defaulting to 8 (QRL mainnet) when absent.
func (c *SlotAssignmentClient) SyncCommitteePeriodEpochs(ctx context.Context) int64 {
	var response struct {
		Data map[string]string `json:"data"`
	}
	if err := c.get(ctx, "/qrl/v1/config/spec", &response); err != nil {
		return defaultEpochsPerSyncCommitteePeriod
	}
	if v, err := strconv.ParseInt(response.Data["EPOCHS_PER_SYNC_COMMITTEE_PERIOD"], 10, 64); err == nil && v > 0 {
		return v
	}
	return defaultEpochsPerSyncCommitteePeriod
}

// ValidatorPerformance calls POST /qrysm/validators/performance in bounded
// batches to collect vote accuracy and inactivity scores for active validators.
func (c *SlotAssignmentClient) ValidatorPerformance(
	ctx context.Context,
	indices []uint64,
) ([]models.ValidatorPerformanceEntry, error) {
	if len(indices) == 0 {
		return nil, nil
	}
	out := make([]models.ValidatorPerformanceEntry, 0, len(indices))
	for start := 0; start < len(indices); start += validatorPerformanceBatchSize {
		end := start + validatorPerformanceBatchSize
		if end > len(indices) {
			end = len(indices)
		}
		batch := indices[start:end]
		req := struct {
			Indices []uint64 `json:"indices"`
		}{Indices: batch}
		var resp struct {
			CorrectlyVotedSource []bool   `json:"correctly_voted_source"`
			CorrectlyVotedTarget []bool   `json:"correctly_voted_target"`
			CorrectlyVotedHead   []bool   `json:"correctly_voted_head"`
			InactivityScores     []uint64 `json:"inactivity_scores"`
		}
		if err := c.post(ctx, "/qrysm/validators/performance", req, &resp); err != nil {
			var status *beaconStatusError
			if errors.As(err, &status) && (status.status == http.StatusNotFound || status.status == http.StatusNotImplemented) {
				return nil, nil
			}
			return nil, err
		}
		n := len(batch)
		if len(resp.CorrectlyVotedSource) < n || len(resp.CorrectlyVotedTarget) < n || len(resp.CorrectlyVotedHead) < n {
			return nil, errors.New("truncated validator performance response")
		}
		for i, idx := range batch {
			var score uint64
			if i < len(resp.InactivityScores) {
				score = resp.InactivityScores[i]
			}
			out = append(out, models.ValidatorPerformanceEntry{
				Index:                strconv.FormatUint(idx, 10),
				CorrectlyVotedSource: resp.CorrectlyVotedSource[i],
				CorrectlyVotedTarget: resp.CorrectlyVotedTarget[i],
				CorrectlyVotedHead:   resp.CorrectlyVotedHead[i],
				InactivityScore:      score,
			})
		}
	}
	return out, nil
}

// CountSyncCommitteeBits decodes a 0x-prefixed sync_committee_bits bitvector
// and returns (participatingBits, totalBits).
func CountSyncCommitteeBits(bitsHex string) (int, int) {
	raw := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(bitsHex)), "0x")
	if raw == "" {
		return 0, 0
	}
	decoded, err := hex.DecodeString(raw)
	if err != nil || len(decoded) == 0 {
		return 0, 0
	}
	count := 0
	for _, b := range decoded {
		count += bits.OnesCount8(b)
	}
	return count, len(decoded) * 8
}

// DecodeGraffitiText decodes a 32-byte hex graffiti field into printable UTF-8
// text, stripping NUL padding and returning empty string for non-text binary.
func DecodeGraffitiText(graffitiHex string) string {
	raw := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(graffitiHex)), "0x")
	if raw == "" {
		return ""
	}
	decoded, err := hex.DecodeString(raw)
	if err != nil {
		return ""
	}
	trimmed := strings.Trim(string(decoded), "\x00")
	trimmed = strings.TrimSpace(trimmed)
	if trimmed == "" || !utf8.ValidString(trimmed) {
		return ""
	}
	for _, r := range trimmed {
		if r < 0x20 || r == 0x7f {
			return ""
		}
	}
	return trimmed
}

func sumDecimalStrings(a, b string) string {
	va, okA := new(big.Int).SetString(strings.TrimSpace(a), 10)
	vb, okB := new(big.Int).SetString(strings.TrimSpace(b), 10)
	if !okA && !okB {
		return ""
	}
	sum := new(big.Int)
	if okA {
		sum.Add(sum, va)
	}
	if okB {
		sum.Add(sum, vb)
	}
	return sum.String()
}
