package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"os-engine/internal/api"
	"os-engine/internal/clients/e1"
	"os-engine/internal/clients/e3"
	"os-engine/internal/engine"
	"os-engine/internal/fakes"
	"os-engine/internal/ports"
	"os-engine/internal/snapshot"
)

func buildEngine() (*engine.Engine, error) {
	mode := strings.ToLower(strings.TrimSpace(os.Getenv("E2_MODE")))
	if mode == "" || mode == "fake" {
		store := fakes.NewStore(map[ports.PoolID]int{
			"CS": 80,
			"EE": 80,
			"ME": 80,
			"CE": 60,
		})
		store.AddStudents(250, 42)
		planner := fakes.NewPlanner(store)
		return engine.New(engine.DefaultConfig(), planner, store), nil
	}

	if mode != "live" {
		return nil, fmt.Errorf("unsupported E2_MODE %q (expected fake or live)", mode)
	}

	e1URL := strings.TrimSpace(os.Getenv("E1_BASE_URL"))
	token := strings.TrimSpace(os.Getenv("INTERNAL_API_TOKEN"))
	if e1URL == "" || token == "" {
		return nil, errors.New("E1_BASE_URL and INTERNAL_API_TOKEN are required in live mode")
	}

	e3URL := strings.TrimSpace(os.Getenv("E3_BASE_URL"))
	year := 2026
	if rawYear := strings.TrimSpace(os.Getenv("ACADEMIC_YEAR")); rawYear != "" {
		parsed, err := strconv.Atoi(rawYear)
		if err != nil {
			return nil, fmt.Errorf("invalid ACADEMIC_YEAR %q: %w", rawYear, err)
		}
		year = parsed
	}

	e1Client := e1.New(e1URL, token, year, nil)
	e3Client := e3.New(e3URL, nil)
	loader := snapshot.NewLoader(e1Client, e3Client)

	eng := engine.New(engine.DefaultConfig(), loader, e1Client)
	eng.SetRoundLoader(loader)
	return eng, nil
}

func parseCORSOrigins() []string {
	raw := strings.TrimSpace(os.Getenv("CORS_ORIGINS"))
	if raw == "" {
		return []string{"*"}
	}
	var origins []string
	for _, part := range strings.Split(raw, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			origins = append(origins, trimmed)
		}
	}
	return origins
}

func main() {
	eng, err := buildEngine()
	if err != nil {
		fmt.Fprintf(os.Stderr, "startup error: %v\n", err)
		os.Exit(1)
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	addr := ":" + port

	srv := &http.Server{
		Addr:    addr,
		Handler: api.RouterWithCORS(eng, parseCORSOrigins()),
	}

	go func() {
		fmt.Printf("E2 server listening on %s\n", addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			fmt.Fprintf(os.Stderr, "server error: %v\n", err)
			os.Exit(1)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	<-sig

	fmt.Println("\nShutting down E2 server gracefully...")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := srv.Shutdown(ctx); err != nil {
		fmt.Fprintf(os.Stderr, "shutdown error: %v\n", err)
		os.Exit(1)
	}
	fmt.Println("Server stopped")
}
