// Package rules holds the TikTok post-content rules: caption limits and the
// validation of post settings against the creator's current constraints.
package rules

import (
	"fmt"
	"strings"
	"unicode/utf16"
)

// MaxCaptionUTF16 is TikTok's limit for post_info.title, in UTF-16 code units.
const MaxCaptionUTF16 = 2200

func UTF16Length(s string) int { return len(utf16.Encode([]rune(s))) }

// BuildCaption is the default caption from video metadata. It must stay in sync
// with buildCaption() in fe/src/lib/caption.ts.
func BuildCaption(title, description, hashtags *string) string {
	var parts []string
	for _, p := range []*string{title, description, hashtags} {
		if p == nil {
			continue
		}
		if t := strings.TrimSpace(*p); t != "" {
			parts = append(parts, t)
		}
	}
	return strings.Join(parts, "\n")
}

// NormalizeCaption trims the caption and enforces the TikTok length limit.
func NormalizeCaption(caption string) (string, error) {
	caption = strings.TrimSpace(caption)
	if UTF16Length(caption) > MaxCaptionUTF16 {
		return "", fmt.Errorf("Caption is too long: maximum is %d characters", MaxCaptionUTF16)
	}
	return caption, nil
}
