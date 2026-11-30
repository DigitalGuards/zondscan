package rpc

import (
	"QRL2MongoDB/models"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"time"

	"go.uber.org/zap"
)

const maxPendingResponseBytes = 32 << 20 // 32 MiB

var pendingHTTPClient = &http.Client{
	Timeout: 10 * time.Second,
}

// GetPendingTransactions retrieves all pending transactions from the node.
// Uses MEMPOOL_NODE_URL if set, otherwise falls back to the configured primary
// node URL. txpool_content is a primary-only RPC method (foundation public RPC
// does not expose txpool_*), so this never fails over.
func GetPendingTransactions() string {
	// Try MEMPOOL_NODE_URL first (for dedicated mempool node), fall back to the
	// primary URL from the failover-aware selector (covers both NODE_URLS list
	// and legacy NODE_URL env vars).
	nodeURL := os.Getenv("MEMPOOL_NODE_URL")
	if nodeURL == "" {
		nodeURL = Endpoints().PrimaryURL()
	}
	if nodeURL == "" {
		zap.L().Error("No mempool URL: set MEMPOOL_NODE_URL, NODE_URL, or NODE_URLS")
		return ""
	}

	// Use txpool_content which actually works on Zond nodes
	// Pending transactions are fetched via txpool_content (not a dedicated pending RPC method)
	rpcReq := models.JsonRPC{
		Jsonrpc: "2.0",
		Method:  "txpool_content",
		Params:  []interface{}{},
		ID:      1,
	}

	b, err := json.Marshal(rpcReq)
	if err != nil {
		zap.L().Error("Failed to marshal pending transactions request", zap.Error(err))
		return ""
	}

	req, err := http.NewRequest("POST", nodeURL, bytes.NewBuffer(b))
	if err != nil {
		zap.L().Error("Failed to create pending transactions request", zap.Error(err))
		return ""
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := pendingHTTPClient.Do(req)
	if err != nil {
		zap.L().Error("Failed to get pending transactions response", zap.Error(err))
		return ""
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		zap.L().Error("Unexpected status code from node", zap.Int("status_code", resp.StatusCode))
		return ""
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxPendingResponseBytes+1))
	if err != nil {
		zap.L().Error("Failed to read pending transactions response", zap.Error(err))
		return ""
	}
	if len(body) > maxPendingResponseBytes {
		zap.L().Error("Pending transactions response exceeds size limit",
			zap.Int("max_bytes", maxPendingResponseBytes))
		return ""
	}

	// Validate JSON-RPC envelope and reject error responses.
	var envelope struct {
		Error *RPCError `json:"error"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		zap.L().Error("Invalid JSON response from node", zap.Error(err))
		return ""
	}
	if envelope.Error != nil {
		zap.L().Warn("txpool_content returned JSON-RPC error",
			zap.Int("code", envelope.Error.Code),
			zap.String("message", envelope.Error.Message))
		return ""
	}
	return string(body)
}
