package e1

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"os-engine/internal/clients/httpx"
	"os-engine/internal/ports"
)

type Client struct {
	baseURL      string
	token        string
	academicYear int
	http         *http.Client

	mu       sync.Mutex
	roundIDs map[int]string
}

func New(baseURL, internalToken string, academicYear int, httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 15 * time.Second}
	}
	return &Client{
		baseURL:      strings.TrimRight(baseURL, "/"),
		token:        internalToken,
		academicYear: academicYear,
		http:         httpClient,
		roundIDs:     make(map[int]string),
	}
}

type roundList struct {
	Items []struct {
		ID          string `json:"_id"`
		RoundNumber int    `json:"roundNumber"`
	} `json:"items"`
}

type e1ErrorBody struct {
	Error struct {
		Code      string `json:"code"`
		Message   string `json:"message"`
		RequestID string `json:"requestId"`
	} `json:"error"`
}

func (c *Client) authHeaders(requestID string) map[string]string {
	h := map[string]string{}
	if c.token != "" {
		h["Authorization"] = "Bearer " + c.token
	}
	if requestID != "" {
		h["X-Request-Id"] = requestID
	}
	return h
}

func (c *Client) ResolveRoundID(ctx context.Context, roundNumber int) (string, error) {
	c.mu.Lock()
	id := c.roundIDs[roundNumber]
	c.mu.Unlock()
	if id != "" {
		return id, nil
	}

	endpoint := fmt.Sprintf("%s/api/v1/rounds?academicYear=%d&limit=100", c.baseURL, c.academicYear)
	var list roundList
	if err := httpx.DoJSON(ctx, c.http, http.MethodGet, endpoint, nil, nil, &list); err != nil {
		return "", err
	}

	c.mu.Lock()
	for _, item := range list.Items {
		c.roundIDs[item.RoundNumber] = item.ID
	}
	id = c.roundIDs[roundNumber]
	c.mu.Unlock()

	if id == "" {
		return "", fmt.Errorf("round %d not found for academic year %d", roundNumber, c.academicYear)
	}
	return id, nil
}

func parseErrorCode(err error) (int, string) {
	var se *httpx.StatusError
	if !errors.As(err, &se) {
		return 0, ""
	}
	var body e1ErrorBody
	if json.Unmarshal(se.Body, &body) == nil {
		return se.StatusCode, body.Error.Code
	}
	return se.StatusCode, ""
}

type processResponse struct {
	Student    string `json:"student"`
	Outcome    string `json:"outcome"`
	Allocation string `json:"allocation"`
}

type pendingResponse struct {
	Items []struct {
		ID   string `json:"_id"`
		Rank int    `json:"rank"`
	} `json:"items"`
	HasMore       bool `json:"hasMore"`
	NextAfterRank *int `json:"nextAfterRank"`
}

func (c *Client) ProcessStudent(ctx context.Context, r ports.Request) (ports.Result, error) {
	roundID, err := c.ResolveRoundID(ctx, r.Round)
	if err != nil {
		return ports.Result{}, fmt.Errorf("%w: %v", ports.ErrTransient, err)
	}

	endpoint := fmt.Sprintf("%s/internal/v1/rounds/%s/students/%s/process",
		c.baseURL, url.PathEscape(roundID), url.PathEscape(r.StudentID))

	payload := map[string]string{}
	if r.ProposedPool != "" {
		payload["proposedSeatMatrixId"] = string(r.ProposedPool)
	}

	var resp processResponse
	if err := httpx.DoJSON(ctx, c.http, http.MethodPost, endpoint, c.authHeaders(r.RequestID), payload, &resp); err != nil {
		return ports.Result{}, mapStoreError(err)
	}

	return ports.Result{
		StudentID: r.StudentID,
		Outcome:   ports.Outcome(resp.Outcome),
		PoolID:    r.ProposedPool,
	}, nil
}

func (c *Client) PendingStudents(ctx context.Context, round int) ([]ports.Job, error) {
	roundID, err := c.ResolveRoundID(ctx, round)
	if err != nil {
		return nil, err
	}

	var jobs []ports.Job
	afterRank := 0
	for {
		endpoint := fmt.Sprintf("%s/internal/v1/rounds/%s/pending-students?afterRank=%d&limit=100",
			c.baseURL, url.PathEscape(roundID), afterRank)
		var page pendingResponse
		if err := httpx.DoJSON(ctx, c.http, http.MethodGet, endpoint, c.authHeaders(""), nil, &page); err != nil {
			return nil, mapStoreError(err)
		}
		for _, item := range page.Items {
			jobs = append(jobs, ports.Job{
				Rank:      item.Rank,
				StudentID: item.ID,
				Round:     round,
			})
		}
		if !page.HasMore || page.NextAfterRank == nil {
			break
		}
		afterRank = *page.NextAfterRank
	}
	return jobs, nil
}

func mapStoreError(err error) error {
	status, code := parseErrorCode(err)
	switch code {
	case "RANK_ORDER_REQUIRED":
		return fmt.Errorf("%w: %v", ports.ErrRankOrder, err)
	case "STALE_DECISION":
		return fmt.Errorf("%w: %v", ports.ErrStale, err)
	case "SEAT_CONFLICT":
		return fmt.Errorf("%w: %v", ports.ErrTransient, err)
	}
	if status == 0 || status == http.StatusTooManyRequests || status >= 500 {
		return fmt.Errorf("%w: %v", ports.ErrTransient, err)
	}
	return err
}

func (c *Client) Release(ctx context.Context, r ports.SeatRequest) error {
	return fmt.Errorf("%w: seat release must be submitted via E1 /api/v1/me/allocations/:id/decisions", ports.ErrUnsupported)
}

func (c *Client) Upgrade(ctx context.Context, r ports.UpgradeRequest) (bool, error) {
	return false, fmt.Errorf("%w: seat upgrade must be submitted via E1 /api/v1/me/allocations/:id/decisions", ports.ErrUnsupported)
}

func (c *Client) FetchSnapshot(ctx context.Context, round int) (json.RawMessage, error) {
	roundID, err := c.ResolveRoundID(ctx, round)
	if err != nil {
		return nil, err
	}
	endpoint := fmt.Sprintf("%s/internal/v1/rounds/%s/snapshot", c.baseURL, url.PathEscape(roundID))
	var raw json.RawMessage
	if err := httpx.DoJSON(ctx, c.http, http.MethodGet, endpoint, c.authHeaders(""), nil, &raw); err != nil {
		return nil, mapStoreError(err)
	}
	return raw, nil
}
