package routes

import (
	"backendAPI/db"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// handleBeaconDeposits serves GET /beacon/deposits.
func handleBeaconDeposits(c *gin.Context) {
	pubkey := strings.TrimSpace(c.Query("pubkey"))
	if pubkey != "" && !isValidHexString(strings.TrimPrefix(strings.ToLower(pubkey), "0x")) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid pubkey filter"})
		return
	}
	recipient := ""
	if raw := strings.TrimSpace(c.Query("recipient")); raw != "" {
		canonical, ok := requireAddressValue(c, raw)
		if !ok {
			return
		}
		recipient = canonical
	}
	page, limit := getPaginationParams(c, 1, 25)
	res, err := db.GetBeaconDeposits(pubkey, recipient, page, limit)
	if err != nil {
		log.Printf("error fetching beacon deposits: %v", err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

// handleBeaconExits serves GET /beacon/exits.
func handleBeaconExits(c *gin.Context) {
	validatorIdx := strings.TrimSpace(c.Query("validator"))
	if validatorIdx != "" && !isDecimalUint64(validatorIdx) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid validator index filter"})
		return
	}
	page, limit := getPaginationParams(c, 1, 25)
	res, err := db.GetVoluntaryExits(validatorIdx, page, limit)
	if err != nil {
		log.Printf("error fetching voluntary exits: %v", err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

// handleBeaconSyncCommittee serves GET /beacon/sync-committee.
func handleBeaconSyncCommittee(c *gin.Context) {
	res, err := routeCache.GetOrCompute("beacon:sync-committee", 15*time.Second, func() (interface{}, error) {
		return db.GetSyncCommittees()
	})
	if err != nil {
		log.Printf("error fetching sync committees: %v", err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

// handleBeaconBlocksTelemetry serves GET /beacon/blocks/telemetry.
func handleBeaconBlocksTelemetry(c *gin.Context) {
	proposer := strings.TrimSpace(c.Query("proposer"))
	if proposer != "" && !isDecimalUint64(proposer) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid proposer index filter"})
		return
	}
	page, limit := getPaginationParams(c, 1, 25)
	res, err := db.GetBeaconBlockTelemetry(proposer, page, limit)
	if err != nil {
		log.Printf("error fetching beacon block telemetry: %v", err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

// handleBeaconSlotTelemetry serves GET /beacon/slot/:slot/telemetry.
func handleBeaconSlotTelemetry(c *gin.Context) {
	rawSlot := strings.TrimSpace(c.Param("slot"))
	slot, err := strconv.ParseInt(rawSlot, 10, 64)
	if err != nil || slot < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid slot number"})
		return
	}
	res, err := db.GetBeaconSlotTelemetry(slot)
	if errors.Is(err, db.ErrBeaconSlotNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "beacon slot telemetry not found"})
		return
	}
	if err != nil {
		log.Printf("error fetching beacon slot telemetry %d: %v", slot, err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

func isDecimalUint64(s string) bool {
	if s == "" {
		return false
	}
	_, err := strconv.ParseUint(s, 10, 64)
	return err == nil
}

func isValidHexString(s string) bool {
	if len(s) == 0 || len(s)%2 != 0 || len(s) > 10240 {
		return false
	}
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f')) {
			return false
		}
	}
	return true
}
