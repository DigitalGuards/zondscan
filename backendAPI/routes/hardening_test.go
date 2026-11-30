package routes

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestGetPaginationParamsCapsPageAndLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/blocks?page=999999999999&limit=5000", nil)

	page, limit := getPaginationParams(c, 1, 10)
	if page != maxRoutePaginationPage {
		t.Fatalf("page = %d, want %d", page, maxRoutePaginationPage)
	}
	if limit != 100 {
		t.Fatalf("limit = %d, want 100", limit)
	}
}

func TestHandleGetBalanceRejectsOversizedFormBody(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.POST("/getBalance", handleGetBalance)

	body := "address=" + strings.Repeat("a", 8192)
	req := httptest.NewRequest(http.MethodPost, "/getBalance", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
}
