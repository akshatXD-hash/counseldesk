package e3

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"os-engine/internal/clients/httpx"
	"os-engine/internal/ports"
)

const DefaultBaseURL = "https://dsa-engine.onrender.com"

type Client struct {
	baseURL string
	http    *http.Client
}

func New(baseURL string, httpClient *http.Client) *Client {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = DefaultBaseURL
	}
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 60 * time.Second}
	}
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/"),
		http:    httpClient,
	}
}

type envelope[T any] struct {
	Success bool      `json:"success"`
	Data    T         `json:"data"`
	Error   *apiError `json:"error"`
}

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type proposalData struct {
	PoolID string `json:"poolId"`
}

func (c *Client) RoundJobs(ctx context.Context, round int) ([]ports.Job, error) {
	endpoint := fmt.Sprintf("%s/api/v1/rounds/%d/jobs", c.baseURL, round)
	var env envelope[[]ports.Job]
	if err := c.get(ctx, endpoint, &env); err != nil {
		return nil, err
	}
	for i := range env.Data {
		env.Data[i].Round = round
	}
	return env.Data, nil
}

func (c *Client) Propose(ctx context.Context, j ports.Job) (ports.PoolID, error) {
	round := j.Round
	if round <= 0 {
		round = 1
	}
	endpoint := fmt.Sprintf("%s/api/v1/rounds/%d/proposals/%s", c.baseURL, round, url.PathEscape(j.StudentID))
	var env envelope[proposalData]
	if err := c.get(ctx, endpoint, &env); err != nil {
		var se *httpx.StatusError
		if errors.As(err, &se) && (se.StatusCode == http.StatusNotFound || se.StatusCode >= 500) {
			return "", nil
		}
		if errors.Is(err, context.DeadlineExceeded) {
			return "", ports.ErrTransient
		}
		return "", nil
	}
	return ports.PoolID(env.Data.PoolID), nil
}

func (c *Client) LoadContext(ctx context.Context, round int, payload any) error {
	endpoint := fmt.Sprintf("%s/api/v1/rounds/%d/context", c.baseURL, round)
	var env envelope[json.RawMessage]
	return c.do(ctx, http.MethodPut, endpoint, payload, &env)
}

func (c *Client) get(ctx context.Context, endpoint string, out any) error {
	return c.do(ctx, http.MethodGet, endpoint, nil, out)
}

func (c *Client) do(ctx context.Context, method, endpoint string, body, out any) error {
	err := httpx.DoJSON(ctx, c.http, method, endpoint, nil, body, out)
	if err != nil {
		var se *httpx.StatusError
		if errors.As(err, &se) {
			var errEnv envelope[json.RawMessage]
			if json.Unmarshal(se.Body, &errEnv) == nil && errEnv.Error != nil {
				return fmt.Errorf("%w (%s: %s)", se, errEnv.Error.Code, errEnv.Error.Message)
			}
		}
		return err
	}
	return nil
}
