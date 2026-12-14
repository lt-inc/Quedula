package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/media"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/storage"
	"github.com/lt-inc/naebalus/be/internal/store"
)

const (
	maxTitleLen       = 150
	maxDescriptionLen = 4096
	maxHashtagsLen    = 2048
	// TikTok accepts videos up to 4 GB.
	maxUploadBytes = 4 << 30
	// Memory kept for multipart parsing; larger parts spill to temp files.
	multipartMemory = 8 << 20
)

// Formats TikTok accepts.
var allowedContentTypes = map[string]bool{"video/mp4": true, "video/quicktime": true, "video/webm": true}

type videoOut struct {
	ID             uuid.UUID `json:"id"`
	Title          string    `json:"title"`
	Description    *string   `json:"description"`
	Hashtags       *string   `json:"hashtags"`
	Filename       string    `json:"filename"`
	MinioObjectKey string    `json:"minio_object_key"`
	FileSize       int64     `json:"file_size"`
	DurationSec    *int      `json:"duration_sec"`
	ThumbnailKey   *string   `json:"thumbnail_key"`
	ThumbnailURL   string    `json:"thumbnail_url"` // always set so the frontend triggers lazy generation
	Status         string    `json:"status"`
	CreatedAt      time.Time `json:"created_at"`
}

func toVideoOut(v *model.Video) videoOut {
	return videoOut{
		ID: v.ID, Title: v.Title, Description: v.Description, Hashtags: v.Hashtags, Filename: v.Filename,
		MinioObjectKey: v.MinioObjectKey, FileSize: v.FileSize, DurationSec: v.DurationSec,
		ThumbnailKey: v.ThumbnailKey, ThumbnailURL: "/api/videos/" + v.ID.String() + "/thumbnail",
		Status: v.Status, CreatedAt: v.CreatedAt,
	}
}

func (s *Server) ownedVideo(ctx context.Context, id uuid.UUID, u *model.User) (*model.Video, error) {
	v, err := s.store.VideoByID(ctx, id)
	if err != nil {
		return nil, notFoundOr(err, http.StatusNotFound, "Video not found")
	}
	if v.UserID != u.ID {
		return nil, httpErr(http.StatusForbidden, "Forbidden")
	}
	return v, nil
}

func tooLong(field string, max int) *apiError {
	return unprocessable(fmt.Sprintf("%s must be at most %d characters", field, max))
}

// uploadVideo accepts a multipart form (file, title, description, hashtags). The file is
// streamed to disk, never held in memory.
func (s *Server) uploadVideo(w http.ResponseWriter, r *http.Request, u *model.User) error {
	limit := int64(maxUploadBytes)
	insert := s.store.InsertVideo
	if req, ok := publicPublishingRequest(r); ok && req.access.Free {
		used, err := s.store.LibraryBytes(r.Context(), u.ID)
		if err != nil {
			return err
		}
		limit = store.FreeLibraryBytes - used
		if limit <= 0 {
			return httpErr(http.StatusRequestEntityTooLarge, store.ErrLibraryFull.Error())
		}
		insert = s.store.InsertFreeAPIVideo
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit+(1<<20))
	if err := r.ParseMultipartForm(multipartMemory); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			return httpErr(http.StatusRequestEntityTooLarge, "File is too large")
		}
		return unprocessable("Invalid multipart form")
	}
	defer r.MultipartForm.RemoveAll() //nolint:errcheck

	title := r.FormValue("title")
	if title == "" {
		return unprocessable("title is required")
	}
	if utf8.RuneCountInString(title) > maxTitleLen {
		return tooLong("title", maxTitleLen)
	}
	var description, hashtags *string
	if v, ok := r.MultipartForm.Value["description"]; ok && len(v) > 0 {
		if utf8.RuneCountInString(v[0]) > maxDescriptionLen {
			return tooLong("description", maxDescriptionLen)
		}
		description = &v[0]
	}
	if v, ok := r.MultipartForm.Value["hashtags"]; ok && len(v) > 0 {
		if utf8.RuneCountInString(v[0]) > maxHashtagsLen {
			return tooLong("hashtags", maxHashtagsLen)
		}
		hashtags = &v[0]
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		return unprocessable("file is required")
	}
	defer file.Close()
	if header.Size > limit {
		return httpErr(http.StatusRequestEntityTooLarge, "File exceeds available upload space")
	}
	partType := header.Header.Get("Content-Type")
	ctype, _, _ := mime.ParseMediaType(partType)
	if !allowedContentTypes[ctype] {
		return httpErr(http.StatusUnsupportedMediaType,
			fmt.Sprintf("Unsupported content type: %s. Allowed: video/mp4, video/quicktime, video/webm", partType))
	}

	tmp, err := os.CreateTemp("", "naeb-upload-*.mp4")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)
	size, err := io.Copy(tmp, file)
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	if size == 0 {
		return httpErr(http.StatusBadRequest, "Empty file")
	}

	filename := path.Base(strings.ReplaceAll(header.Filename, "\\", "/"))
	if filename == "." || filename == "/" || filename == "" {
		filename = "video.mp4"
	}
	videoID := uuid.New()
	key := fmt.Sprintf("videos/%s/%s/%s", u.ID, uuid.New(), filename)
	ctx := r.Context()
	if _, err := s.storage.UploadFile(ctx, key, tmpPath, ctype); err != nil {
		return err
	}
	v := &model.Video{
		FlowSource: "uploads", ID: videoID, UserID: u.ID, Title: title, Description: description, Hashtags: hashtags,
		Filename: filename, MinioObjectKey: key, FileSize: size,
	}
	if err := insert(ctx, v); err != nil {
		if derr := s.storage.Delete(context.WithoutCancel(ctx), key); derr != nil {
			slog.Warn("could not clean up object after failed insert", "key", key, "err", derr)
		}
		if errors.Is(err, store.ErrLibraryFull) {
			return httpErr(http.StatusRequestEntityTooLarge, err.Error())
		}
		return err
	}
	slog.Info("video uploaded", "video", v.ID, "bytes", v.FileSize)

	// Duration and thumbnail are best-effort: the upload already succeeded.
	if sec, err := media.ProbeDuration(ctx, tmpPath); err != nil {
		slog.Warn("ffprobe failed", "video", v.ID, "err", err)
	} else if err := s.store.SetDurationIfNull(ctx, v.ID, sec); err != nil {
		slog.Warn("could not store duration", "video", v.ID, "err", err)
	}
	if jpeg, err := media.Thumbnail(ctx, tmpPath); err != nil {
		slog.Warn("thumbnail generation failed", "video", v.ID, "err", err)
	} else if _, err := s.uploadThumbnail(ctx, v.ID, jpeg); err != nil {
		slog.Warn("thumbnail upload failed", "video", v.ID, "err", err)
	}
	if fresh, err := s.store.VideoByID(ctx, v.ID); err == nil {
		v = fresh
	}
	writeJSON(w, http.StatusCreated, toVideoOut(v))
	return nil
}

func (s *Server) uploadThumbnail(ctx context.Context, videoID uuid.UUID, jpeg []byte) (string, error) {
	key := "thumbnails/" + videoID.String() + ".jpg"
	if err := s.storage.UploadBytes(ctx, key, jpeg, "image/jpeg"); err != nil {
		return "", err
	}
	if err := s.store.SetThumbnailIfNull(ctx, videoID, key); err != nil {
		return "", err
	}
	return key, nil
}

func (s *Server) listVideos(w http.ResponseWriter, r *http.Request, u *model.User) error {
	videos, err := s.store.VideosByUser(r.Context(), u.ID)
	if err != nil {
		return err
	}
	out := make([]videoOut, 0, len(videos))
	for _, v := range videos {
		out = append(out, toVideoOut(v))
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// updateVideo applies a partial update. Only fields present in the body are touched;
// an explicit null clears description/hashtags.
func (s *Server) updateVideo(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	var body map[string]json.RawMessage
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	v, err := s.ownedVideo(r.Context(), id, u)
	if err != nil {
		return err
	}
	if v.Status == model.StatusPublishing || v.Status == model.StatusPublished {
		return httpErr(http.StatusConflict, "Cannot update a video while it is publishing or published")
	}

	// optional string: absent -> keep, null -> nil, "  x " -> "x", "   " -> nil
	optional := func(field string, max int) (set bool, val *string, err error) {
		raw, ok := body[field]
		if !ok {
			return false, nil, nil
		}
		var p *string
		if err := json.Unmarshal(raw, &p); err != nil {
			return false, nil, unprocessable(field + " must be a string")
		}
		if p == nil {
			return true, nil, nil
		}
		t := strings.TrimSpace(*p)
		if utf8.RuneCountInString(t) > max {
			return false, nil, tooLong(field, max)
		}
		if t == "" {
			return true, nil, nil
		}
		return true, &t, nil
	}

	if raw, ok := body["title"]; ok {
		var p *string
		if err := json.Unmarshal(raw, &p); err != nil {
			return unprocessable("title must be a string")
		}
		if p != nil { // null leaves the title unchanged
			t := strings.TrimSpace(*p)
			if t == "" {
				return unprocessable("title must not be empty")
			}
			if utf8.RuneCountInString(t) > maxTitleLen {
				return tooLong("title", maxTitleLen)
			}
			v.Title = t
		}
	}
	if set, val, err := optional("description", maxDescriptionLen); err != nil {
		return err
	} else if set {
		v.Description = val
	}
	if set, val, err := optional("hashtags", maxHashtagsLen); err != nil {
		return err
	} else if set {
		v.Hashtags = val
	}
	if len(body) > 0 {
		if err := s.store.UpdateVideoMeta(r.Context(), v); err != nil {
			return err
		}
	}
	writeJSON(w, http.StatusOK, toVideoOut(v))
	return nil
}

// thumbnail streams the thumbnail, generating it lazily when missing.
func (s *Server) thumbnail(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	v, err := s.ownedVideo(r.Context(), id, u)
	if err != nil {
		return err
	}
	ctx := r.Context()
	if v.ThumbnailKey == nil || *v.ThumbnailKey == "" {
		if key, err := s.generateThumbnail(ctx, v); err != nil {
			slog.Warn("lazy thumbnail generation failed", "video", v.ID, "err", err)
		} else {
			v.ThumbnailKey = &key
		}
	}
	if v.ThumbnailKey == nil || *v.ThumbnailKey == "" {
		return httpErr(http.StatusNotFound, "Thumbnail not available")
	}
	_, ctype, err := s.storage.Stat(ctx, *v.ThumbnailKey)
	if errors.Is(err, storage.ErrNotFound) {
		return httpErr(http.StatusNotFound, "Thumbnail not available")
	}
	if err != nil {
		return err
	}
	rc, err := s.storage.Get(ctx, *v.ThumbnailKey, 0, 0)
	if errors.Is(err, storage.ErrNotFound) {
		return httpErr(http.StatusNotFound, "Thumbnail not available")
	}
	if err != nil {
		return err
	}
	defer rc.Close()
	if ctype == "" || ctype == "application/octet-stream" {
		ctype = "image/jpeg"
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	_, _ = io.Copy(w, rc)
	return nil
}

func (s *Server) generateThumbnail(ctx context.Context, v *model.Video) (string, error) {
	tmp, err := storage.TempFile("naeb-thumb-*.mp4")
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp)
	if err := s.storage.DownloadToFile(ctx, v.MinioObjectKey, tmp); err != nil {
		return "", err
	}
	jpeg, err := media.Thumbnail(ctx, tmp)
	if err != nil {
		return "", err
	}
	key, err := s.uploadThumbnail(ctx, v.ID, jpeg)
	if err != nil {
		return "", err
	}
	slog.Info("lazy thumbnail generated", "video", v.ID)
	return key, nil
}

// preview streams the video with Range support (for the <video> element).
func (s *Server) preview(w http.ResponseWriter, r *http.Request, u *model.User) error {
	return s.serveVideo(w, r, u, false)
}

// download streams the same bytes as an attachment, so the browser saves the file.
func (s *Server) download(w http.ResponseWriter, r *http.Request, u *model.User) error {
	return s.serveVideo(w, r, u, true)
}

func (s *Server) serveVideo(w http.ResponseWriter, r *http.Request, u *model.User, attachment bool) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	v, err := s.ownedVideo(r.Context(), id, u)
	if err != nil {
		return err
	}
	size := v.FileSize
	start, end, ranged, rerr := parseRange(r.Header.Get("Range"), size)
	if rerr != nil {
		w.Header().Set("Content-Range", "bytes */"+strconv.FormatInt(size, 10))
		w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
		return nil
	}
	status := http.StatusOK
	h := w.Header()
	h.Set("Content-Type", "video/mp4")
	h.Set("Accept-Ranges", "bytes")
	if attachment {
		// FormatMediaType encodes non-ASCII names per RFC 2231 (filename*=UTF-8''...).
		if cd := mime.FormatMediaType("attachment", map[string]string{"filename": v.Filename}); cd != "" {
			h.Set("Content-Disposition", cd)
		} else {
			h.Set("Content-Disposition", "attachment")
		}
	}
	if ranged {
		status = http.StatusPartialContent
		h.Set("Content-Range", "bytes "+strconv.FormatInt(start, 10)+"-"+strconv.FormatInt(end, 10)+"/"+strconv.FormatInt(size, 10))
	} else {
		start, end = 0, size-1
	}
	length := end - start + 1
	h.Set("Content-Length", strconv.FormatInt(length, 10))
	if size == 0 {
		w.WriteHeader(status)
		return nil
	}
	rc, err := s.storage.Get(r.Context(), v.MinioObjectKey, start, length)
	if errors.Is(err, storage.ErrNotFound) {
		return httpErr(http.StatusNotFound, "Video not found")
	}
	if err != nil {
		return err
	}
	defer rc.Close()
	w.WriteHeader(status)
	_, _ = io.Copy(w, rc)
	return nil
}

func (s *Server) deleteVideo(w http.ResponseWriter, r *http.Request, u *model.User) error {
	id, err := pathUUID(r, "id")
	if err != nil {
		return err
	}
	v, err := s.ownedVideo(r.Context(), id, u)
	if err != nil {
		return err
	}
	if err := s.store.DeleteVideo(r.Context(), v.ID); err != nil {
		return publishingError(err)
	}
	// Non-fatal if an object is already gone.
	keys := []string{v.MinioObjectKey}
	if v.ThumbnailKey != nil {
		keys = append(keys, *v.ThumbnailKey)
	}
	for _, key := range keys {
		if err := s.storage.Delete(r.Context(), key); err != nil {
			slog.Warn("could not delete object", "key", key, "err", err)
		}
	}
	slog.Info("deleted video", "video", v.ID)
	w.WriteHeader(http.StatusNoContent)
	return nil
}
