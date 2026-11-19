package api

import (
	"encoding/json"
	"net/http"

	"os-engine/internal/engine"
)

type response struct {
	Success bool      `json:"success"`
	Data    any       `json:"data"`
	Error   *apiError `json:"error"`
}

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(response{
		Success: true,
		Data:    data,
		Error:   nil,
	})
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(response{
		Success: false,
		Data:    nil,
		Error: &apiError{
			Code:    code,
			Message: message,
		},
	})
}

func Router(eng *engine.Engine) http.Handler {
	h := newHandler(eng)
	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", h.health)
	mux.HandleFunc("POST /api/v1/rounds/{n}/start", h.startRound)
	mux.HandleFunc("GET /api/v1/rounds/{n}", h.getRound)
	mux.HandleFunc("POST /api/v1/rounds/{n}/cancel", h.cancelRound)
	mux.HandleFunc("GET /api/v1/rounds/{n}/results", h.getRoundResults)
	mux.HandleFunc("POST /api/v1/seats/release", h.releaseSeat)
	mux.HandleFunc("POST /api/v1/seats/upgrade", h.upgradeSeat)
	mux.HandleFunc("GET /api/v1/jobs/failed", h.getFailedJobs)

	return mux
}
