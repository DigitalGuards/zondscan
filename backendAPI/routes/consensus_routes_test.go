package routes

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func newConsensusTestRouter() *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/beacon/deposits", handleBeaconDeposits)
	r.GET("/beacon/exits", handleBeaconExits)
	r.GET("/beacon/sync-committee", handleBeaconSyncCommittee)
	r.GET("/beacon/blocks/telemetry", handleBeaconBlocksTelemetry)
	r.GET("/beacon/slot/:slot/telemetry", handleBeaconSlotTelemetry)
	return r
}

func TestConsensusRoutesValidationAndEmptyResponses(t *testing.T) {
	router := newConsensusTestRouter()
	validAddr := "Q" + strings.Repeat("a", 128)
	validPubkey := "0x" + strings.Repeat("ab", 64)

	cases := []struct {
		name       string
		path       string
		wantStatus int
	}{
		{name: "deposits default", path: "/beacon/deposits?page=1&limit=10", wantStatus: http.StatusOK},
		{name: "deposits with valid filters", path: "/beacon/deposits?pubkey=" + validPubkey + "&recipient=" + validAddr, wantStatus: http.StatusOK},
		{name: "deposits invalid pubkey", path: "/beacon/deposits?pubkey=not-hex!!", wantStatus: http.StatusBadRequest},
		{name: "deposits invalid recipient", path: "/beacon/deposits?recipient=bad", wantStatus: http.StatusBadRequest},
		{name: "exits default", path: "/beacon/exits", wantStatus: http.StatusOK},
		{name: "exits valid validator", path: "/beacon/exits?validator=12", wantStatus: http.StatusOK},
		{name: "exits bad validator", path: "/beacon/exits?validator=-1", wantStatus: http.StatusBadRequest},
		{name: "sync committee empty", path: "/beacon/sync-committee", wantStatus: http.StatusOK},
		{name: "telemetry list default", path: "/beacon/blocks/telemetry", wantStatus: http.StatusOK},
		{name: "telemetry list valid proposer", path: "/beacon/blocks/telemetry?proposer=5", wantStatus: http.StatusOK},
		{name: "telemetry list bad proposer", path: "/beacon/blocks/telemetry?proposer=abc", wantStatus: http.StatusBadRequest},
		{name: "slot telemetry missing", path: "/beacon/slot/128/telemetry", wantStatus: http.StatusNotFound},
		{name: "slot telemetry negative", path: "/beacon/slot/-5/telemetry", wantStatus: http.StatusBadRequest},
		{name: "slot telemetry non-numeric", path: "/beacon/slot/abc/telemetry", wantStatus: http.StatusBadRequest},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != tc.wantStatus {
				t.Fatalf("GET %s -> status %d, want %d (body: %s)", tc.path, rec.Code, tc.wantStatus, rec.Body.String())
			}
		})
	}
}
