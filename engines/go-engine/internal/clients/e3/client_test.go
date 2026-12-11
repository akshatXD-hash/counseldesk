package e3

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"os-engine/internal/ports"
)

func TestRoundJobsAndPropose(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/rounds/1/jobs":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"data": []map[string]any{
					{"sequence": 1, "rank": 1, "studentId": "S1"},
					{"sequence": 2, "rank": 1, "studentId": "S2"},
				},
				"error": nil,
			})
		case "/api/v1/rounds/1/proposals/S1":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"data":    map[string]any{"poolId": "pool-cs"},
				"error":   nil,
			})
		case "/api/v1/rounds/1/proposals/S2":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"data":    map[string]any{"poolId": ""},
				"error":   nil,
			})
		case "/api/v1/rounds/1/proposals/MISSING":
			w.WriteHeader(http.StatusNotFound)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": false,
				"data":    nil,
				"error":   map[string]string{"code": "STUDENT_NOT_FOUND", "message": "not found"},
			})
		case "/api/v1/rounds/1/context":
			if r.Method != http.MethodPut {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]any{"jobs": 2}, "error": nil})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, srv.Client())
	ctx := context.Background()

	if err := c.LoadContext(ctx, 1, map[string]any{"roundId": "1"}); err != nil {
		t.Fatalf("LoadContext: %v", err)
	}

	jobs, err := c.RoundJobs(ctx, 1)
	if err != nil {
		t.Fatalf("RoundJobs: %v", err)
	}
	if len(jobs) != 2 || jobs[0].Round != 1 || jobs[1].Sequence != 2 {
		t.Fatalf("unexpected jobs: %+v", jobs)
	}

	pool, err := c.Propose(ctx, jobs[0])
	if err != nil || pool != "pool-cs" {
		t.Fatalf("Propose S1 = (%q, %v), want (pool-cs, nil)", pool, err)
	}

	pool, err = c.Propose(ctx, jobs[1])
	if err != nil || pool != "" {
		t.Fatalf("Propose S2 = (%q, %v), want (\"\", nil)", pool, err)
	}

	pool, err = c.Propose(ctx, ports.Job{Round: 1, StudentID: "MISSING"})
	if err != nil || pool != "" {
		t.Fatalf("Propose MISSING = (%q, %v), want (\"\", nil)", pool, err)
	}
}
