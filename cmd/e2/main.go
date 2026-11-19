package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"os-engine/internal/api"
	"os-engine/internal/engine"
	"os-engine/internal/fakes"
	"os-engine/internal/ports"
)

func main() {
	store := fakes.NewStore(map[ports.PoolID]int{
		"CS": 80,
		"EE": 80,
		"ME": 80,
		"CE": 60,
	})
	store.AddStudents(250, 42)

	planner := fakes.NewPlanner(store)
	eng := engine.New(engine.DefaultConfig(), planner, store)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	addr := ":" + port

	srv := &http.Server{
		Addr:    addr,
		Handler: api.Router(eng),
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
