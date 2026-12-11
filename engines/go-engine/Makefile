.PHONY: run demo test

run:
	go run ./cmd/e2

demo:
	go run ./cmd/demo

test:
	go vet ./...
	go test -race ./...
