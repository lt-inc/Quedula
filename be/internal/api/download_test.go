package api

import (
	"mime"
	"testing"
)

// Content-Disposition must survive non-ASCII file names (RFC 2231) and round-trip.
func TestAttachmentFilenameRoundTrip(t *testing.T) {
	for _, name := range []string{"IMG_0868_edited.mp4", "мой ролик 1.mp4", `we"ird;name.mp4`} {
		cd := mime.FormatMediaType("attachment", map[string]string{"filename": name})
		if cd == "" {
			t.Fatalf("%q: empty Content-Disposition", name)
		}
		typ, params, err := mime.ParseMediaType(cd)
		if err != nil || typ != "attachment" || params["filename"] != name {
			t.Fatalf("%q: got %q %v %v", name, typ, params, err)
		}
	}
}
