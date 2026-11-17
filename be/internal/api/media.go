package api

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/lt-inc/naebalus/be/internal/storage"
	"github.com/lt-inc/naebalus/be/internal/store"
)

// media serves the public link TikTok pulls the video from (PULL_FROM_URL):
// {MEDIA_PUBLIC_BASE_URL}{token}. The URL prefix must be verified in the TikTok
// developer portal and served directly (no redirects). Each link is a random
// per-publication token that only works while the post is being published and until
// it expires.
func (s *Server) media(w http.ResponseWriter, r *http.Request) error {
	key, err := s.store.MediaObjectKey(r.Context(), r.PathValue("token"))
	if errors.Is(err, store.ErrNotFound) {
		return httpErr(http.StatusNotFound, "Not found")
	}
	if err != nil {
		return err
	}
	size, ctype, err := s.storage.Stat(r.Context(), key)
	if errors.Is(err, storage.ErrNotFound) {
		return httpErr(http.StatusNotFound, "Not found")
	}
	if err != nil {
		return err
	}

	h := w.Header()
	h.Set("Accept-Ranges", "bytes")
	h.Set("Cache-Control", "no-store")
	start, end, ranged, rerr := parseRange(r.Header.Get("Range"), size)
	if rerr != nil {
		h.Set("Content-Range", "bytes */"+strconv.FormatInt(size, 10))
		w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
		return nil
	}
	status := http.StatusOK
	if ranged {
		status = http.StatusPartialContent
		h.Set("Content-Range", "bytes "+strconv.FormatInt(start, 10)+"-"+strconv.FormatInt(end, 10)+"/"+strconv.FormatInt(size, 10))
	} else {
		start, end = 0, size-1
	}
	length := end - start + 1
	h.Set("Content-Type", ctype)
	h.Set("Content-Length", strconv.FormatInt(length, 10))

	if r.Method == http.MethodHead {
		w.WriteHeader(status)
		return nil
	}
	if size == 0 {
		w.WriteHeader(status)
		return nil
	}
	rc, err := s.storage.Get(r.Context(), key, start, length)
	if errors.Is(err, storage.ErrNotFound) {
		return httpErr(http.StatusNotFound, "Not found")
	}
	if err != nil {
		return err
	}
	defer rc.Close()
	slog.Info("serving media for TikTok pull", "bytes", length, "ranged", ranged)
	w.WriteHeader(status)
	_, _ = io.Copy(w, rc)
	return nil
}
