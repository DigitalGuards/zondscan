package db

import (
	"context"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestGetBalanceMalformedHexDoesNotPanic(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":"0xZZZZ_NOT_HEX"}`))
	}))
	defer server.Close()

	originalClient := nodeRPCClient
	nodeRPCClient = server.Client()
	nodeURLOnce = sync.Once{}
	nodeURLValue = ""
	t.Setenv("NODE_URL", server.URL)
	t.Cleanup(func() {
		nodeRPCClient = originalClient
		nodeURLOnce = sync.Once{}
		nodeURLValue = ""
	})

	bal, msg := GetBalance("Q" + strings.Repeat("a", 128))
	if bal != 0 || msg == "" {
		t.Fatalf("GetBalance malformed hex = (%v, %q), want (0, non-empty error)", bal, msg)
	}
}

func TestNodeRPCRejectsOversizedResponse(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":"0x`))
		chunk := []byte(strings.Repeat("a", 1<<20))
		for i := 0; i < 17; i++ {
			_, _ = w.Write(chunk)
		}
		_, _ = w.Write([]byte(`"}`))
	}))
	defer server.Close()

	originalClient := nodeRPCClient
	nodeRPCClient = server.Client()
	nodeURLOnce = sync.Once{}
	nodeURLValue = ""
	t.Setenv("NODE_URL", server.URL)
	t.Cleanup(func() {
		nodeRPCClient = originalClient
		nodeURLOnce = sync.Once{}
		nodeURLValue = ""
	})

	_, _, err := NodeRPC(context.Background(), "qrl_blockNumber", nil)
	if err == nil || !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("expected oversized response error, got %v", err)
	}
}

func TestMempoolGasPriceHistogramHandlesHugeUint256WithoutPanic(t *testing.T) {
	samples := []MempoolSample{
		{GasPrice: "0x3b9aca00"}, // 1 Shor
		{GasPrice: "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"}, // max uint256
	}
	buckets := MempoolGasPriceHistogram(samples, 12)
	if len(buckets) == 0 {
		t.Fatal("expected non-empty histogram buckets")
	}
	total := 0
	for _, b := range buckets {
		if math.IsNaN(b.ShorLow) || math.IsNaN(b.ShorHigh) {
			t.Fatalf("bucket contains NaN: %+v", b)
		}
		total += b.Count
	}
	if total != len(samples) {
		t.Fatalf("bucket count total = %d, want %d", total, len(samples))
	}
}

func TestSafeSkipBoundsOverflow(t *testing.T) {
	if got := safeSkip1Based(math.MaxInt, 100); got < 0 || got != int64(maxPaginationPage-1)*100 {
		t.Fatalf("safeSkip1Based(MaxInt, 100) = %d", got)
	}
	if got := safeSkip0Based(math.MaxInt, 100); got < 0 || got != int64(maxPaginationPage-1)*100 {
		t.Fatalf("safeSkip0Based(MaxInt, 100) = %d", got)
	}
	if got := safeSkip1Based(-5, 10); got != 0 {
		t.Fatalf("safeSkip1Based(-5, 10) = %d, want 0", got)
	}
}
