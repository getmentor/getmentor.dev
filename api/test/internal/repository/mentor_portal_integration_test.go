package repository_test

import (
	"context"
	"testing"

	"github.com/getmentor/getmentor-api/config"
	"github.com/getmentor/getmentor-api/internal/models"
	"github.com/getmentor/getmentor-api/internal/repository"
	"github.com/getmentor/getmentor-api/internal/services"
	"github.com/getmentor/getmentor-api/pkg/logger"
	"github.com/getmentor/getmentor-api/pkg/metrics"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestClientRequests_IncompleteRowDoesNotBreakTheList(t *testing.T) {
	pool := integrationPool(t)
	ctx := context.Background()
	mentorID := insertMentor(t, pool, uniqueEmail("mentor"))
	insertRequest(t, pool, &mentorID, "mentee@example.com", "pending")
	_, err := pool.Exec(ctx, `INSERT INTO client_requests (mentor_id, status) VALUES ($1, 'pending')`, mentorID)
	require.NoError(t, err)

	requests, err := repository.NewClientRequestRepository(pool).GetByMentor(ctx, mentorID, []models.RequestStatus{models.StatusPending})
	require.NoError(t, err)
	assert.Len(t, requests, 2)
}

func TestSaveProfile_EmptyCalendarURLRemovesTheLink(t *testing.T) {
	pool := integrationPool(t)
	require.NoError(t, logger.Initialize(logger.Config{Level: "error", Environment: "test", ServiceName: "getmentor-api-test"}))
	metrics.Init("test")
	ctx := context.Background()
	mentorID := insertMentor(t, pool, uniqueEmail("mentor"))
	// insertMentor leaves these NULL, which loading a mentor doesn't accept
	_, err := pool.Exec(ctx, `UPDATE mentors SET experience = '', price = '', sort_order = 0 WHERE id = $1`, mentorID)
	require.NoError(t, err)
	svc := services.NewProfileService(repository.NewMentorRepository(pool, nil, nil, true), nil, &config.Config{}, nil, nil)
	calendar := func() (url string) {
		require.NoError(t, pool.QueryRow(ctx, `SELECT COALESCE(calendar_url, '') FROM mentors WHERE id = $1`, mentorID).Scan(&url))
		return url
	}

	req := &models.SaveProfileRequest{Name: "Test Mentor", CalendarURL: "https://calendly.com/x"}
	require.NoError(t, svc.SaveProfileByMentorId(ctx, mentorID, req))
	assert.Equal(t, "https://calendly.com/x", calendar())

	req.CalendarURL = ""
	require.NoError(t, svc.SaveProfileByMentorId(ctx, mentorID, req))
	assert.Empty(t, calendar())
}
