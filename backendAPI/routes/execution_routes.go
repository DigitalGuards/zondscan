package routes

import (
	"backendAPI/db"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

// handleWithdrawals serves GET /withdrawals, paginated consensus-layer
// execution withdrawals across canonical blocks.
func handleWithdrawals(c *gin.Context) {
	page, limit := getPaginationParams(c, 1, 25)
	res, err := db.GetWithdrawals(page, limit)
	if err != nil {
		log.Printf("error fetching withdrawals: %v", err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

// handleAddressWithdrawals serves GET /address/:address/withdrawals.
func handleAddressWithdrawals(c *gin.Context) {
	address, ok := requireAddressParam(c, "address")
	if !ok {
		return
	}
	page, limit := getPaginationParams(c, 1, 25)
	res, err := db.GetWithdrawalsByAddress(address, page, limit)
	if err != nil {
		log.Printf("error fetching withdrawals for %s: %v", address, err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

// handleValidatorWithdrawals serves GET /validator/:id/withdrawals.
func handleValidatorWithdrawals(c *gin.Context) {
	id := c.Param("id")
	if !isValidValidatorID(id) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid validator id"})
		return
	}
	page, limit := getPaginationParams(c, 1, 25)
	res, err := db.GetWithdrawalsByValidator(id, page, limit)
	if errors.Is(err, db.ErrValidatorNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "validator not found"})
		return
	}
	if err != nil {
		log.Printf("error fetching withdrawals for validator %s: %v", id, err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

// handleContractLogs serves GET /contract/:address/logs with optional topic0,
// fromBlock, and toBlock filters.
func handleContractLogs(c *gin.Context) {
	address, ok := requireAddressParam(c, "address")
	if !ok {
		return
	}
	topic0 := strings.TrimSpace(c.Query("topic0"))
	if topic0 != "" && !isValidLogTopic(topic0) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid topic0 filter"})
		return
	}
	var fromBlock, toBlock *int64
	if raw := strings.TrimSpace(c.Query("fromBlock")); raw != "" {
		v, err := parseNonNegativeBlockParam(raw)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid fromBlock"})
			return
		}
		fromBlock = &v
	}
	if raw := strings.TrimSpace(c.Query("toBlock")); raw != "" {
		v, err := parseNonNegativeBlockParam(raw)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid toBlock"})
			return
		}
		toBlock = &v
	}
	if fromBlock != nil && toBlock != nil && *fromBlock > *toBlock {
		c.JSON(http.StatusBadRequest, gin.H{"error": "fromBlock must be <= toBlock"})
		return
	}
	page, limit := getPaginationParams(c, 1, 25)
	res, err := db.GetContractEventLogs(address, topic0, fromBlock, toBlock, page, limit)
	if err != nil {
		log.Printf("error fetching contract logs for %s: %v", address, err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

// handleAddressApprovals serves GET /address/:address/approvals, returning the
// latest canonical ERC-20/721/1155 approval states granted by address.
func handleAddressApprovals(c *gin.Context) {
	address, ok := requireAddressParam(c, "address")
	if !ok {
		return
	}
	tokenFilter := ""
	if raw := strings.TrimSpace(c.Query("token")); raw != "" {
		canonicalToken, valid := requireAddressValue(c, raw)
		if !valid {
			return
		}
		tokenFilter = canonicalToken
	}
	activeOnly := strings.EqualFold(strings.TrimSpace(c.Query("activeOnly")), "true") ||
		strings.TrimSpace(c.Query("activeOnly")) == "1"

	page, limit := getPaginationParams(c, 1, 25)
	res, err := db.GetAddressTokenApprovals(address, tokenFilter, activeOnly, page, limit)
	if err != nil {
		log.Printf("error fetching token approvals for %s: %v", address, err)
		respondInternal(c)
		return
	}
	c.JSON(http.StatusOK, res)
}

// isValidLogTopic accepts 0x-prefixed 32-byte (64-hex) or QRVM64 64-byte (128-hex) topics.
func isValidLogTopic(s string) bool {
	if !strings.HasPrefix(s, "0x") && !strings.HasPrefix(s, "0X") {
		return false
	}
	body := s[2:]
	if len(body) != 64 && len(body) != 128 {
		return false
	}
	for i := 0; i < len(body); i++ {
		ch := body[i]
		if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F')) {
			return false
		}
	}
	return true
}

func parseNonNegativeBlockParam(raw string) (int64, error) {
	if strings.HasPrefix(raw, "0x") || strings.HasPrefix(raw, "0X") {
		v, err := strconv.ParseInt(raw[2:], 16, 64)
		if err != nil || v < 0 {
			return 0, errors.New("invalid hex block number")
		}
		return v, nil
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v < 0 {
		return 0, errors.New("invalid decimal block number")
	}
	return v, nil
}
