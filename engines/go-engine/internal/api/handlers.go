package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"os-engine/internal/engine"
	"os-engine/internal/ports"
)

type handler struct {
	eng *engine.Engine
}

func newHandler(eng *engine.Engine) *handler {
	return &handler{eng: eng}
}

func (h *handler) index(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"engine": "e2",
		"status": "ok",
		"docs":   "/docs",
		"endpoints": []string{
			"GET    /health",
			"GET    /docs",
			"GET    /api/v1/rounds",
			"POST   /api/v1/rounds/{n}/start",
			"GET    /api/v1/rounds/{n}",
			"POST   /api/v1/rounds/{n}/cancel",
			"GET    /api/v1/rounds/{n}/results?offset=0&limit=100",
			"POST   /api/v1/seats/release",
			"POST   /api/v1/seats/upgrade",
			"GET    /api/v1/jobs/failed",
		},
	})
}

func (h *handler) docs(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(docsHTML))
}

func (h *handler) health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{
		"engine": "e2",
		"status": "ok",
	})
}

func (h *handler) listRounds(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, h.eng.AllRoundStatuses())
}

func (h *handler) startRound(w http.ResponseWriter, r *http.Request) {
	n, err := strconv.Atoi(r.PathValue("n"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_ROUND", "round must be an integer")
		return
	}

	round, err := h.eng.StartRound(n)
	if err != nil {
		switch {
		case errors.Is(err, engine.ErrBadRound):
			writeError(w, http.StatusBadRequest, "INVALID_ROUND", err.Error())
		case errors.Is(err, engine.ErrBusy):
			writeError(w, http.StatusConflict, "ROUND_BUSY", err.Error())
		case errors.Is(err, engine.ErrOutOfOrder):
			writeError(w, http.StatusConflict, "ROUND_ORDER", err.Error())
		case errors.Is(err, engine.ErrAlreadyDone):
			writeError(w, http.StatusConflict, "ROUND_DONE", err.Error())
		default:
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
		}
		return
	}

	writeJSON(w, http.StatusAccepted, round.Status())
}

func (h *handler) getRound(w http.ResponseWriter, r *http.Request) {
	n, err := strconv.Atoi(r.PathValue("n"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_ROUND", "round must be an integer")
		return
	}

	round := h.eng.Round(n)
	if round == nil {
		writeError(w, http.StatusNotFound, "ROUND_NOT_STARTED", "round has not been started")
		return
	}

	writeJSON(w, http.StatusOK, round.Status())
}

func (h *handler) cancelRound(w http.ResponseWriter, r *http.Request) {
	n, err := strconv.Atoi(r.PathValue("n"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_ROUND", "round must be an integer")
		return
	}

	round := h.eng.Round(n)
	if round == nil {
		writeError(w, http.StatusNotFound, "ROUND_NOT_STARTED", "round has not been started")
		return
	}

	round.Cancel()
	round.Wait()
	writeJSON(w, http.StatusOK, round.Status())
}

func (h *handler) getRoundResults(w http.ResponseWriter, r *http.Request) {
	n, err := strconv.Atoi(r.PathValue("n"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_ROUND", "round must be an integer")
		return
	}

	round := h.eng.Round(n)
	if round == nil {
		writeError(w, http.StatusNotFound, "ROUND_NOT_STARTED", "round has not been started")
		return
	}

	offset := 0
	limit := 100
	q := r.URL.Query()
	if v := q.Get("offset"); v != "" {
		if val, err := strconv.Atoi(v); err == nil && val >= 0 {
			offset = val
		}
	}
	if v := q.Get("limit"); v != "" {
		if val, err := strconv.Atoi(v); err == nil && val >= 0 {
			limit = val
		}
	}

	writeJSON(w, http.StatusOK, round.Results(offset, limit))
}

type releaseReq struct {
	StudentID string       `json:"studentId"`
	Round     int          `json:"round"`
	PoolID    ports.PoolID `json:"poolId"`
}

func (h *handler) releaseSeat(w http.ResponseWriter, r *http.Request) {
	var body releaseReq
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "malformed request payload")
		return
	}
	if body.StudentID == "" || body.Round <= 0 || body.PoolID == "" {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "studentId, round, and poolId are required")
		return
	}

	err := h.eng.Release(r.Context(), ports.SeatRequest{
		StudentID: body.StudentID,
		Round:     body.Round,
		PoolID:    body.PoolID,
	})
	if err != nil {
		writeStoreError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]bool{"released": true})
}

type upgradeReq struct {
	StudentID string       `json:"studentId"`
	Round     int          `json:"round"`
	OldPool   ports.PoolID `json:"oldPool"`
	NewPool   ports.PoolID `json:"newPool"`
}

func (h *handler) upgradeSeat(w http.ResponseWriter, r *http.Request) {
	var body upgradeReq
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "malformed request payload")
		return
	}
	if body.StudentID == "" || body.Round <= 0 || body.OldPool == "" || body.NewPool == "" {
		writeError(w, http.StatusBadRequest, "INVALID_REQUEST", "studentId, round, oldPool, and newPool are required")
		return
	}

	upgraded, err := h.eng.Upgrade(r.Context(), ports.UpgradeRequest{
		StudentID: body.StudentID,
		Round:     body.Round,
		OldPool:   body.OldPool,
		NewPool:   body.NewPool,
	})
	if err != nil {
		writeStoreError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]bool{"upgraded": upgraded})
}

func (h *handler) getFailedJobs(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, h.eng.Failures())
}

func writeStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ports.ErrTransient):
		writeError(w, http.StatusServiceUnavailable, "STORE_UNAVAILABLE", err.Error())
	case errors.Is(err, ports.ErrUnsupported):
		writeError(w, http.StatusNotImplemented, "UNSUPPORTED_OPERATION", err.Error())
	default:
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}
