package rules

import (
	"errors"
	"strings"
	"testing"

	"github.com/lt-inc/naebalus/be/internal/tiktok"
)

func sp(s string) *string { return &s }
func ip(i int) *int       { return &i }

func TestBuildCaptionJoinsNonEmptyParts(t *testing.T) {
	if got := BuildCaption(sp("Title "), nil, sp(" #a #b")); got != "Title\n#a #b" {
		t.Errorf("got %q", got)
	}
	if got := BuildCaption(sp(""), sp(""), sp("")); got != "" {
		t.Errorf("got %q", got)
	}
	if got := BuildCaption(sp("T"), sp("Desc"), sp("#x")); got != "T\nDesc\n#x" {
		t.Errorf("got %q", got)
	}
}

func TestUTF16LengthCountsSurrogatePairs(t *testing.T) {
	if UTF16Length("abc") != 3 {
		t.Error("abc must be 3")
	}
	if UTF16Length("😀") != 2 {
		t.Error("one emoji is 2 UTF-16 code units, as TikTok counts")
	}
}

func TestNormalizeCaptionLimits(t *testing.T) {
	if got, err := NormalizeCaption("  hi  "); err != nil || got != "hi" {
		t.Errorf("got %q, %v", got, err)
	}
	ok := strings.Repeat("a", MaxCaptionUTF16)
	if got, err := NormalizeCaption(ok); err != nil || got != ok {
		t.Errorf("limit-sized caption rejected: %v", err)
	}
	if _, err := NormalizeCaption(strings.Repeat("a", MaxCaptionUTF16+1)); err == nil {
		t.Error("over-limit caption accepted")
	}
	if _, err := NormalizeCaption(strings.Repeat("😀", MaxCaptionUTF16/2+1)); err == nil {
		t.Error("over-limit emoji caption accepted")
	}
}

var info = &tiktok.CreatorInfo{
	PrivacyLevelOptions: []string{"PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"},
	MaxVideoDurationSec: ip(60),
	DuetDisabled:        true,
}

func base() PostSettings {
	return PostSettings{PrivacyLevel: "PUBLIC_TO_EVERYONE", DisableDuet: true, VideoDurationSec: ip(30)}
}

func TestValidSettingsPass(t *testing.T) {
	if err := ValidatePostSettings(FromCreatorInfo(info), base()); err != nil {
		t.Fatal(err)
	}
}

func TestInvalidSettingsRejected(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*PostSettings)
		want   string
	}{
		{"privacy not offered", func(s *PostSettings) { s.PrivacyLevel = "FOLLOWER_OF_CREATOR" }, "not available"},
		{"branded + private", func(s *PostSettings) { s.PrivacyLevel = "SELF_ONLY"; s.BrandContent = true }, "cannot be set to private"},
		{"too long", func(s *PostSettings) { s.VideoDurationSec = ip(61) }, "exceeds"},
		{"unknown duration", func(s *PostSettings) { s.VideoDurationSec = nil }, "unavailable"},
		{"duet forced off", func(s *PostSettings) { s.DisableDuet = false }, "Duet"},
	}
	for _, tc := range cases {
		s := base()
		tc.mutate(&s)
		err := ValidatePostSettings(FromCreatorInfo(info), s)
		var pe *PostSettingsError
		if !errors.As(err, &pe) || !strings.Contains(pe.Msg, tc.want) {
			t.Errorf("%s: got %v, want message containing %q", tc.name, err, tc.want)
		}
	}
}

func TestEmptyPrivacyOptionsRejected(t *testing.T) {
	err := ValidatePostSettings(CreatorConstraints{}, PostSettings{
		PrivacyLevel: "SELF_ONLY", DisableComment: true, DisableDuet: true, DisableStitch: true, VideoDurationSec: ip(10),
	})
	if err == nil {
		t.Fatal("expected error")
	}
}

func TestBrandedContentPublicIsAllowed(t *testing.T) {
	s := base()
	s.BrandContent = true
	if err := ValidatePostSettings(FromCreatorInfo(info), s); err != nil {
		t.Fatal(err)
	}
}
