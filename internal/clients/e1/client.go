package e1

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"os-engine/internal/clients/httpx"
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
