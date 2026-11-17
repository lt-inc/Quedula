package rules

import (
	"encoding/json"
	"fmt"
	"slices"

	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/tiktok"
)

// PostSettingsError carries a user-facing message.
type PostSettingsError struct{ Msg string }

func (e *PostSettingsError) Error() string { return e.Msg }

func fail(format string, args ...any) error {
	return &PostSettingsError{Msg: fmt.Sprintf(format, args...)}
}

// CreatorConstraints are the limits TikTok reports for a creator.
type CreatorConstraints struct {
	PrivacyOptions  []string
	MaxDurationSec  *int
	CommentDisabled bool
	DuetDisabled    bool
	StitchDisabled  bool
}

func FromCreatorInfo(info *tiktok.CreatorInfo) CreatorConstraints {
	return CreatorConstraints{
		PrivacyOptions:  info.PrivacyLevelOptions,
		MaxDurationSec:  info.MaxVideoDurationSec,
		CommentDisabled: info.CommentDisabled,
		DuetDisabled:    info.DuetDisabled,
		StitchDisabled:  info.StitchDisabled,
	}
}

// FromAccount rebuilds the constraints stored on the account.
func FromAccount(a *model.TikTokAccount) CreatorConstraints {
	var opts struct {
		Options []string `json:"options"`
	}
	_ = json.Unmarshal(a.PrivacyLevelOptions, &opts)
	return CreatorConstraints{
		PrivacyOptions:  opts.Options,
		MaxDurationSec:  a.MaxVideoDurationSec,
		CommentDisabled: a.CommentDisabled,
		DuetDisabled:    a.DuetDisabled,
		StitchDisabled:  a.StitchDisabled,
	}
}

// PostSettings are the user's choices for one post.
type PostSettings struct {
	PrivacyLevel     string
	DisableComment   bool
	DisableDuet      bool
	DisableStitch    bool
	BrandContent     bool
	VideoDurationSec *int
}

// ValidatePostSettings returns a *PostSettingsError with a user-facing message if the
// settings are not allowed. Used when a schedule is created/edited and again right
// before publishing.
func ValidatePostSettings(c CreatorConstraints, s PostSettings) error {
	if len(c.PrivacyOptions) == 0 {
		return fail("TikTok did not return privacy options for this account. Please try again later.")
	}
	if !slices.Contains(c.PrivacyOptions, s.PrivacyLevel) {
		return fail("Selected privacy level is not available for this TikTok account.")
	}
	if s.BrandContent && s.PrivacyLevel == "SELF_ONLY" {
		return fail("Branded content visibility cannot be set to private.")
	}
	if c.MaxDurationSec != nil {
		if s.VideoDurationSec == nil {
			return fail("Video duration is unavailable. Re-upload the video and try again.")
		}
		if *s.VideoDurationSec > *c.MaxDurationSec {
			return fail("Video duration (%ds) exceeds this account's maximum allowed duration (%ds).",
				*s.VideoDurationSec, *c.MaxDurationSec)
		}
	}
	if c.CommentDisabled && !s.DisableComment {
		return fail("Comments are turned off in this creator's TikTok settings.")
	}
	if c.DuetDisabled && !s.DisableDuet {
		return fail("Duet is turned off in this creator's TikTok settings.")
	}
	if c.StitchDisabled && !s.DisableStitch {
		return fail("Stitch is turned off in this creator's TikTok settings.")
	}
	return nil
}
