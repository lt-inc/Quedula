package rules

import (
	"strings"
	"testing"
)

func TestValidateYouTube(t *testing.T) {
	ok := YouTubeMeta{Title: "Hi", Description: "d", Tags: []string{"a b", "c"}, Privacy: "unlisted", CategoryID: "22"}
	if err := ValidateYouTube(ok); err != nil {
		t.Fatalf("valid rejected: %v", err)
	}
	bad := map[string]YouTubeMeta{
		"empty title":    {Title: " ", Privacy: "public"},
		"long title":     {Title: strings.Repeat("я", 101), Privacy: "public"},
		"angle title":    {Title: "a<b", Privacy: "public"},
		"long desc":      {Title: "t", Description: strings.Repeat("я", 2501), Privacy: "public"},
		"angle desc":     {Title: "t", Description: "x>", Privacy: "public"},
		"bad privacy":    {Title: "t", Privacy: "friends"},
		"bad category":   {Title: "t", Privacy: "public", CategoryID: "x"},
		"too many chars": {Title: "t", Privacy: "public", Tags: []string{strings.Repeat("a", 300), strings.Repeat("b", 300)}},
	}
	for name, m := range bad {
		if err := ValidateYouTube(m); err == nil {
			t.Errorf("%s accepted", name)
		}
	}
	// 100 multi-byte characters are fine for the title; 5000 bytes exactly for the description.
	if err := ValidateYouTube(YouTubeMeta{Title: strings.Repeat("я", 100), Description: strings.Repeat("a", 5000), Privacy: "private"}); err != nil {
		t.Errorf("limits rejected: %v", err)
	}
}
