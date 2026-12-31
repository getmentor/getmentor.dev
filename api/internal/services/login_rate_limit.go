package services

import (
	"errors"
	"strings"
)

// ErrLoginRateLimited means one person asked for too many login links.
var ErrLoginRateLimited = errors.New("too many login requests for this email")

// KeyedRateLimiter limits by an arbitrary key (implemented by middleware.RateLimiter).
type KeyedRateLimiter interface {
	AllowKey(key string) bool
}

// allowLoginRequest applies the per-email login limit. The per-IP limiter can't do this:
// all login requests come from the Next.js server's address. Check it before looking the
// email up, so the result doesn't reveal whether the email is known.
func allowLoginRequest(limiter KeyedRateLimiter, realm, email string) bool {
	if limiter == nil {
		return true
	}
	normalized := strings.ToLower(strings.TrimSpace(email))
	return limiter.AllowKey(realm + "-login:" + hashToken(normalized))
}
