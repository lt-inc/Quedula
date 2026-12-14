// Package model holds the database entities.
package model

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

type User struct {
	ID            uuid.UUID
	Email         string
	Name          *string
	PasswordHash  *string
	IsActive      bool
	LtIDSubject   *uuid.UUID
	EmailVerified bool
	CreatedAt     time.Time
}

// Platforms.
const (
	PlatformTikTok  = "tiktok"
	PlatformYouTube = "youtube"
)

// TikTokAccount is a connected publishing account. Despite the name it also holds YouTube
// channels (Platform == PlatformYouTube): TikTokUsername is then the channel id and
// TikTokNickname the channel title.
type TikTokAccount struct {
	Platform            string
	ID                  uuid.UUID
	UserID              uuid.UUID
	TikTokUsername      string
	TikTokNickname      *string
	AvatarURL           *string
	AvatarKey           *string
	AccessToken         string // Fernet-encrypted
	RefreshToken        string // Fernet-encrypted
	TokenExpiresAt      time.Time
	PrivacyLevelOptions json.RawMessage // {"options": ["PUBLIC_TO_EVERYONE", ...]}
	MaxVideoDurationSec *int
	CommentDisabled     bool
	DuetDisabled        bool
	StitchDisabled      bool
	CanPost             bool
	CanPostReason       *string
	CreatedAt           time.Time
	UpdatedAt           time.Time
}

type Video struct {
	FlowSource     string `json:"-"`
	FlowChannel    *int64 `json:"-"`
	ID             uuid.UUID
	UserID         uuid.UUID
	Title          string
	Description    *string
	Hashtags       *string
	Filename       string
	MinioObjectKey string
	FileSize       int64
	DurationSec    *int
	ThumbnailKey   *string
	Status         string // uploaded | scheduled | publishing | published | failed | unconfirmed
	CreatedAt      time.Time
}

// Schedule statuses.
const (
	StatusPending     = "pending"
	StatusPaused      = "paused"
	StatusCancelled   = "cancelled"
	StatusPublishing  = "publishing"
	StatusPublished   = "published"
	StatusFailed      = "failed"
	StatusUnconfirmed = "unconfirmed"
)

type Schedule struct {
	ID                  uuid.UUID
	VideoID             uuid.UUID
	AccountID           uuid.UUID
	UserID              uuid.UUID
	ScheduledAt         time.Time
	PrivacyLevel        string
	DisableComments     bool
	DisableDuet         bool
	DisableStitch       bool
	BrandContentToggle  bool
	BrandOrganicToggle  bool
	Caption             *string
	Status              string
	LeaseExpiresAt      *time.Time
	PublishStartedAt    *time.Time
	InitSentAt          *time.Time
	ProductVersion      uint64
	ViaAPI              bool
	MediaToken          *string
	MediaTokenExpiresAt *time.Time
	TikTokPublishID     *string
	ErrorMessage        *string
	PublishedAt         *time.Time
	CreatedAt           time.Time

	// Platform is tiktok (default) or youtube; the fields below are YouTube-only.
	Platform             string
	YouTubeTitle         *string
	YouTubeDescription   *string
	YouTubeTags          []string
	YouTubePrivacy       *string // public | unlisted | private (requested)
	YouTubeMadeForKids   bool
	YouTubeCategoryID    string
	YouTubeVideoID       *string
	YouTubeSessionURI    *string // resumable upload session (never exposed)
	YouTubeOffset        int64   // bytes confirmed by YouTube
	YouTubePrivacyActual *string // privacy YouTube reported after upload
}

// ScheduleView is a schedule joined with the titles shown in the UI.
type ScheduleView struct {
	Schedule
	VideoTitle      string
	AccountUsername string
}

// Token is a row of password_reset_tokens (also used for e-mail verification).
type Token struct {
	ID        uuid.UUID
	UserID    uuid.UUID
	TokenHash string
	ExpiresAt time.Time
	UsedAt    *time.Time
	CreatedAt time.Time
}

// EditJob is one AI-editor job (see EDITOR.md).
type EditJob struct {
	ID             uuid.UUID
	UserID         uuid.UUID
	VideoID        uuid.UUID
	OutputVideoID  *uuid.UUID
	Title          string
	Spec           json.RawMessage
	Stage          string // pre | gpu | post
	Status         string // queued | running | done | failed | cancelled
	Progress       int
	Message        *string
	Error          *string
	WorkKey        *string
	WorkerID       *string
	Attempts       int
	LeaseExpiresAt *time.Time
	CreatedAt      time.Time
	FinishedAt     *time.Time
}

// EditLook is a saved look of a user: {"color": {...}, "custom": {"vf": "...", "description": "..."}}.
type EditLook struct {
	ID          uuid.UUID
	UserID      uuid.UUID
	Name        string
	Description string
	Look        json.RawMessage
	CreatedAt   time.Time
}
