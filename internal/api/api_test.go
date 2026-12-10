package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"os-engine/internal/engine"
	"os-engine/internal/fakes"
	"os-engine/internal/ports"
)

func setupTestServer() (http.Handler, *fakes.Store, *engine.Engine) {
	store := fakes.NewStore(map[ports.PoolID]int{
		"CS": 10,
		"EE": 10,
	})
	store.AddStudents(10, 42)
	planner := fakes.NewPlanner(store)
	eng := engine.New(engine.DefaultConfig(), planner, store)
	return Router(eng), store, eng
}

func TestHealth(t *testing.T) {
	handler, _, _ := setupTestServer()

	req := httptest.NewRequest("GET", "/health", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	var res response
	if err := json.NewDecoder(rec.Body).Decode(&res); err != nil {
		t.Fatal(err)
	}
	if !res.Success {
		t.Fatalf("expected success true, got false")
	}
}

func TestRoundLifecycle(t *testing.T) {
	handler, _, _ := setupTestServer()

	req := httptest.NewRequest("GET", "/api/v1/rounds/1", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("get unstarted round: got %d, want 404", rec.Code)
	}

	req = httptest.NewRequest("POST", "/api/v1/rounds/0/start", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("start round 0: got %d, want 400", rec.Code)
	}

	req = httptest.NewRequest("POST", "/api/v1/rounds/2/start", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("start round 2 before 1: got %d, want 409", rec.Code)
	}

	req = httptest.NewRequest("POST", "/api/v1/rounds/1/start", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("start round 1: got %d, want 202", rec.Code)
	}

	for {
		req = httptest.NewRequest("GET", "/api/v1/rounds/1", nil)
		rec = httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("poll round 1: got %d, want 200", rec.Code)
		}

		var res struct {
			Success bool          `json:"success"`
			Data    engine.Status `json:"data"`
		}
		if err := json.NewDecoder(rec.Body).Decode(&res); err != nil {
			t.Fatal(err)
		}
		if res.Data.State == engine.Completed {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	req = httptest.NewRequest("GET", "/api/v1/rounds/1/results?offset=0&limit=3", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("results: got %d, want 200", rec.Code)
	}
	var resResults struct {
		Success bool           `json:"success"`
		Data    []ports.Result `json:"data"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&resResults); err != nil {
		t.Fatal(err)
	}
	if len(resResults.Data) != 3 {
		t.Fatalf("results count = %d, want 3", len(resResults.Data))
	}

	req = httptest.NewRequest("POST", "/api/v1/rounds/1/start", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("restart completed round: got %d, want 409", rec.Code)
	}
}

func TestSeatReleaseAndUpgrade(t *testing.T) {
	handler, store, _ := setupTestServer()
	store.AddStudent("S100", 1, "CS")
	store.Hold("S100", "CS")

	body, _ := json.Marshal(map[string]any{
		"studentId": "S100",
		"round":     1,
		"oldPool":   "CS",
		"newPool":   "EE",
	})
	req := httptest.NewRequest("POST", "/api/v1/seats/upgrade", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("upgrade: got %d, want 200", rec.Code)
	}

	body, _ = json.Marshal(map[string]any{
		"studentId": "S100",
		"round":     1,
		"poolId":    "EE",
	})
	req = httptest.NewRequest("POST", "/api/v1/seats/release", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("release: got %d, want 200", rec.Code)
	}
}

func TestBadRequestBodies(t *testing.T) {
	handler, _, _ := setupTestServer()

	req := httptest.NewRequest("POST", "/api/v1/seats/release", bytes.NewReader([]byte("{invalid json")))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("malformed release: got %d, want 400", rec.Code)
	}

	body, _ := json.Marshal(map[string]any{
		"studentId": "S1",
	})
	req = httptest.NewRequest("POST", "/api/v1/seats/upgrade", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("incomplete upgrade: got %d, want 400", rec.Code)
	}
}

func TestFailedJobsEndpoint(t *testing.T) {
	handler, _, _ := setupTestServer()

	req := httptest.NewRequest("GET", "/api/v1/jobs/failed", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("failed jobs: got %d, want 200", rec.Code)
	}
}

func TestListRoundsAndCORS(t *testing.T) {
	handler, _, _ := setupTestServer()

	req := httptest.NewRequest("OPTIONS", "/api/v1/rounds", nil)
	req.Header.Set("Origin", "http://localhost:5173")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("preflight: got %d, want 204", rec.Code)
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("missing CORS allow-origin header")
	}

	req = httptest.NewRequest("GET", "/api/v1/rounds", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("list rounds: got %d, want 200", rec.Code)
	}
	var res struct {
		Success bool            `json:"success"`
		Data    []engine.Status `json:"data"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&res); err != nil {
		t.Fatal(err)
	}
	if len(res.Data) != 3 || res.Data[0].State != engine.NotStarted {
		t.Fatalf("unexpected rounds summary: %+v", res.Data)
	}
}

func TestIndexAndDocs(t *testing.T) {
	handler, _, _ := setupTestServer()

	req := httptest.NewRequest("GET", "/", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /: got %d, want 200", rec.Code)
	}

	req = httptest.NewRequest("GET", "/docs", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /docs: got %d, want 200", rec.Code)
	}

	req = httptest.NewRequest("GET", "/unknown-route", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("GET /unknown-route: got %d, want 404", rec.Code)
	}
}
