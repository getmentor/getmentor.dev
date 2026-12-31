package services_test

import (
	"context"
	"testing"

	"github.com/getmentor/getmentor-api/internal/middleware"
	"github.com/getmentor/getmentor-api/internal/services"
	"github.com/stretchr/testify/assert"
)

// recordingLimiter denies every request and records the keys it was asked about.
type recordingLimiter struct{ keys []string }

func (l *recordingLimiter) AllowKey(key string) bool {
	l.keys = append(l.keys, key)
	return false
}

// The repositories are nil: a limited request must be rejected before the email is looked up.
func TestLoginRateLimit_MentorAndAdminArePerEmail(t *testing.T) {
	limiter := &recordingLimiter{}
	mentor := services.NewMentorAuthService(nil, testConfig(), limiter, &recordingHTTP{}, nil)
	admin := services.NewAdminAuthService(nil, testConfig(), limiter, &recordingHTTP{}, nil)
	ctx := context.Background()

	for _, email := range []string{"a@example.com", " A@Example.com ", "b@example.com"} {
		_, err := mentor.RequestLogin(ctx, email)
		assert.ErrorIs(t, err, services.ErrLoginRateLimited)
	}
	_, err := admin.RequestLogin(ctx, "a@example.com")
	assert.ErrorIs(t, err, services.ErrLoginRateLimited)

	assert.Equal(t, limiter.keys[0], limiter.keys[1], "case and spaces don't give a new allowance")
	assert.NotEqual(t, limiter.keys[0], limiter.keys[2], "another person has their own allowance")
	assert.NotEqual(t, limiter.keys[0], limiter.keys[3], "mentor and admin logins are limited separately")
	for _, key := range limiter.keys {
		assert.NotContains(t, key, "@", "keys hold a hash, not the email")
	}
}

func TestLoginRateLimit_OnePersonDoesNotBlockAnother(t *testing.T) {
	limiter := middleware.NewRateLimiter(0.00667, 2)
	assert.True(t, limiter.AllowKey("mentor-login:a"))
	assert.True(t, limiter.AllowKey("mentor-login:a"))
	assert.False(t, limiter.AllowKey("mentor-login:a"))
	assert.True(t, limiter.AllowKey("mentor-login:b"))
}
