package e1

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"os-engine/internal/ports"
)

func TestProcessStudentAndErrorMapping(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/rounds":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{"_id": "660000000000000000000001", "roundNumber": 1},
				},
			})
		case "/internal/v1/rounds/660000000000000000000001/students/S1/process":
			if r.Header.Get("Authorization") != "Bearer secret-tok" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"student":    "S1",
				"outcome":    "ALLOTTED",
				"allocation": "660000000000000000000099",
			})
		case "/internal/v1/rounds/660000000000000000000001/students/S2/process":
			w.WriteHeader(http.StatusConflict)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error": map[string]string{"code": "STALE_DECISION", "message": "stale"},
			})
		case "/internal/v1/rounds/660000000000000000000001/students/S3/process":
			w.WriteHeader(http.StatusConflict)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error": map[string]string{"code": "RANK_ORDER_REQUIRED", "message": "rank order"},
			})
		case "/internal/v1/rounds/660000000000000000000001/pending-students":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{"_id": "S1", "rank": 1},
					{"_id": "S2", "rank": 2},
				},
				"hasMore":       false,
				"nextAfterRank": nil,
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "secret-tok", 2026, srv.Client())
	ctx := context.Background()

	res, err := c.ProcessStudent(ctx, ports.Request{
		StudentID:    "S1",
		Round:        1,
		RequestID:    "e2-S1:1",
		ProposedPool: "pool-cs",
	})
	if err != nil {
		t.Fatalf("ProcessStudent S1: %v", err)
	}
	if res.Outcome != ports.Allotted || res.PoolID != "pool-cs" {
		t.Fatalf("unexpected result: %+v", res)
	}

	_, err = c.ProcessStudent(ctx, ports.Request{StudentID: "S2", Round: 1, RequestID: "e2-S2:1"})
	if !errors.Is(err, ports.ErrStale) {
		t.Fatalf("expected ErrStale, got %v", err)
	}

	_, err = c.ProcessStudent(ctx, ports.Request{StudentID: "S3", Round: 1, RequestID: "e2-S3:1"})
	if !errors.Is(err, ports.ErrRankOrder) {
		t.Fatalf("expected ErrRankOrder, got %v", err)
	}

	jobs, err := c.PendingStudents(ctx, 1)
	if err != nil || len(jobs) != 2 {
		t.Fatalf("PendingStudents = (%d, %v), want (2, nil)", len(jobs), err)
	}

	if err := c.Release(ctx, ports.SeatRequest{}); !errors.Is(err, ports.ErrUnsupported) {
		t.Fatalf("Release err = %v, want ErrUnsupported", err)
	}
}
