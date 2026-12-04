package rules

import (
	"errors"
	"strings"
	"unicode/utf8"
)

// YouTube limits (videos.insert).
const (
	YouTubeMaxTitleChars  = 100
	YouTubeMaxDescription = 5000 // bytes
	YouTubeMaxTagsChars   = 500
	YouTubeMaxTags        = 30
)

// YouTubePrivacies are the accepted privacyStatus values.
var YouTubePrivacies = map[string]bool{"public": true, "unlisted": true, "private": true}

// YouTubeMeta is the user-supplied metadata of a YouTube post.
type YouTubeMeta struct {
	Title       string
	Description string
	Tags        []string
	Privacy     string
	CategoryID  string
}

// NormalizeYouTubeTags trims tags, drops empty ones and a leading '#'.
func NormalizeYouTubeTags(in []string) []string {
	out := make([]string, 0, len(in))
	for _, t := range in {
		t = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(t), "#"))
		if t != "" {
			out = append(out, t)
		}
	}
	return out
}

// ValidateYouTube checks the metadata against YouTube's API limits.
func ValidateYouTube(m YouTubeMeta) error {
	title := strings.TrimSpace(m.Title)
	switch {
	case title == "":
		return errors.New("YouTube title is required.")
	case utf8.RuneCountInString(title) > YouTubeMaxTitleChars:
		return errors.New("YouTube title must be at most 100 characters.")
	case strings.ContainsAny(m.Title, "<>"):
		return errors.New("YouTube title cannot contain < or >.")
	case len(m.Description) > YouTubeMaxDescription:
		return errors.New("YouTube description must be at most 5000 bytes.")
	case strings.ContainsAny(m.Description, "<>"):
		return errors.New("YouTube description cannot contain < or >.")
	case !YouTubePrivacies[m.Privacy]:
		return errors.New("youtube_privacy must be one of public, unlisted, private.")
	}
	if len(m.Tags) > YouTubeMaxTags {
		return errors.New("Too many YouTube tags.")
	}
	total := 0
	for _, t := range m.Tags {
		if strings.ContainsAny(t, "<>,") {
			return errors.New("YouTube tags cannot contain < > or commas.")
		}
		n := utf8.RuneCountInString(t)
		if strings.ContainsAny(t, " ") {
			n += 2 // YouTube counts the quotes added around tags with spaces
		}
		total += n + 1
	}
	if total > YouTubeMaxTagsChars {
		return errors.New("YouTube tags are too long (500 characters in total).")
	}
	if m.CategoryID != "" {
		if len(m.CategoryID) > 4 || strings.Trim(m.CategoryID, "0123456789") != "" {
			return errors.New("youtube_category_id must be a numeric YouTube category id.")
		}
	}
	return nil
}
