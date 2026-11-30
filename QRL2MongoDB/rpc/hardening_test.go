package rpc

import (
	"QRL2MongoDB/models"
	"strings"
	"testing"
)

func TestFlattenCallsExcludesDelegateCallAndStaticCallInheritedValue(t *testing.T) {
	addrA := "0x" + strings.Repeat("1", 128)
	addrB := "0x" + strings.Repeat("2", 128)
	addrC := "0x" + strings.Repeat("3", 128)

	calls := []models.Call{
		{
			// Proxy DELEGATECALL inherits parent msg.value in QRVM without moving QRL.
			Type:  "DELEGATECALL",
			From:  addrA,
			To:    addrB,
			Value: "0xde0b6b3a7640000", // 1 QRL inherited
			Calls: []models.Call{
				{
					// Real internal QRL payout inside the delegated implementation MUST be kept.
					Type:  "CALL",
					From:  addrA,
					To:    addrC,
					Value: "0xde0b6b3a7640000",
				},
			},
		},
		{
			Type:  "STATICCALL",
			From:  addrA,
			To:    addrB,
			Value: "0xde0b6b3a7640000",
		},
		{
			Type: "CREATE2",
			From: addrA,
			To:   addrC,
		},
	}

	got := flattenCalls(calls, nil)
	if len(got) != 2 {
		t.Fatalf("flattenCalls returned %d entries, want 2 (CALL + CREATE2): %+v", len(got), got)
	}
	if got[0].Type != "CALL" || got[1].Type != "CREATE2" {
		t.Fatalf("unexpected call types: %+v", got)
	}
}
