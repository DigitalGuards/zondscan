package routes

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func newExecutionTestRouter() *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/withdrawals", handleWithdrawals)
	r.GET("/address/:address/withdrawals", handleAddressWithdrawals)
	r.GET("/validator/:id/withdrawals", handleValidatorWithdrawals)
	r.GET("/contract/:address/logs", handleContractLogs)
	r.GET("/address/:address/approvals", handleAddressApprovals)
	return r
}

func TestExecutionRoutesValidationAndEmptyResponses(t *testing.T) {
	router := newExecutionTestRouter()
	validAddr := "Q" + strings.Repeat("a", 128)
	validTopic32 := "0x" + strings.Repeat("ab", 32)
	validTopic64 := "0x" + strings.Repeat("ab", 32) + strings.Repeat("00", 32)

	cases := []struct {
		name       string
		path       string
		wantStatus int
	}{
		{name: "global withdrawals empty", path: "/withdrawals?page=1&limit=10", wantStatus: http.StatusOK},
		{name: "address withdrawals valid", path: "/address/" + validAddr + "/withdrawals", wantStatus: http.StatusOK},
		{name: "address withdrawals bad address", path: "/address/not-an-address/withdrawals", wantStatus: http.StatusBadRequest},
		{name: "validator withdrawals valid numeric", path: "/validator/42/withdrawals", wantStatus: http.StatusOK},
		{name: "validator withdrawals bad id", path: "/validator/not_valid!!/withdrawals", wantStatus: http.StatusBadRequest},
		{name: "validator withdrawals unknown pubkey", path: "/validator/" + strings.Repeat("ab", 64) + "/withdrawals", wantStatus: http.StatusNotFound},
		{name: "contract logs valid 32-byte topic0", path: "/contract/" + validAddr + "/logs?topic0=" + validTopic32 + "&fromBlock=0x1&toBlock=100", wantStatus: http.StatusOK},
		{name: "contract logs valid 64-byte topic0", path: "/contract/" + validAddr + "/logs?topic0=" + validTopic64, wantStatus: http.StatusOK},
		{name: "contract logs bad address", path: "/contract/bad/logs", wantStatus: http.StatusBadRequest},
		{name: "contract logs bad topic0 length", path: "/contract/" + validAddr + "/logs?topic0=0x1234", wantStatus: http.StatusBadRequest},
		{name: "contract logs bad topic0 hex", path: "/contract/" + validAddr + "/logs?topic0=0x" + strings.Repeat("zz", 32), wantStatus: http.StatusBadRequest},
		{name: "contract logs inverted block range", path: "/contract/" + validAddr + "/logs?fromBlock=50&toBlock=10", wantStatus: http.StatusBadRequest},
		{name: "contract logs negative fromBlock", path: "/contract/" + validAddr + "/logs?fromBlock=-1", wantStatus: http.StatusBadRequest},
		{name: "address approvals valid", path: "/address/" + validAddr + "/approvals?activeOnly=true", wantStatus: http.StatusOK},
		{name: "address approvals bad owner", path: "/address/bad/approvals", wantStatus: http.StatusBadRequest},
		{name: "address approvals bad token filter", path: "/address/" + validAddr + "/approvals?token=bad", wantStatus: http.StatusBadRequest},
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
