// Package models holds the gateway's own data shapes.
package models

import "time"

// RouteRule maps a request to the external API it calls and how long its
// responses are cached. An empty API means no quota is tracked; a zero
// CacheTTL means the response is not cached.
type RouteRule struct {
	API      string
	CacheTTL time.Duration
}

// QuotaStatus is one API's usage as reported by /api/quota/status. Fields are
// in alphabetical order so the JSON matches the map it replaced, byte for byte.
type QuotaStatus struct {
	FrontDoorLimit int64  `json:"frontDoorLimit"`
	FrontDoorUsed  int64  `json:"frontDoorUsed"`
	Limit          int64  `json:"limit"`
	Used           int64  `json:"used"`
	Window         string `json:"window"`
}
