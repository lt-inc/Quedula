package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

const (
	minPasswordLen    = 8
	verifyTokenTTL    = 24 * time.Hour
	resetTokenTTL     = 15 * time.Minute
	oauthStateMaxAge  = 5 * time.Minute
	tiktokCallbackTTL = 45 * time.Second
)

type userOut struct {
	ID            uuid.UUID `json:"id"`
	Email         string    `json:"email"`
	Name          *string   `json:"name"`
	EmailVerified bool      `json:"email_verified"`
	LtIDLinked    bool      `json:"ltid_linked"`
	CreatedAt     time.Time `json:"created_at"`
}

func toUserOut(u *model.User) userOut {
	return userOut{ID: u.ID, Email: u.Email, Name: u.Name, EmailVerified: u.EmailVerified, LtIDLinked: u.LtIDSubject != nil, CreatedAt: u.CreatedAt}
}

func message(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"message": msg})
}

func newRawToken() (raw, hash string, err error) {
	b := make([]byte, 32)
	if _, err = rand.Read(b); err != nil {
		return "", "", err
	}
	raw = base64.RawURLEncoding.EncodeToString(b)
	return raw, hashToken(raw), nil
}

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// sendVerification stores a 24h token and e-mails the link. Delivery failures are
// logged, not surfaced: the user can request another e-mail.
func (s *Server) sendVerification(ctx context.Context, u *model.User) error {
	raw, hash, err := newRawToken()
	if err != nil {
		return err
	}
	if err := s.store.InsertToken(ctx, u.ID, hash, time.Now().Add(verifyTokenTTL)); err != nil {
		return err
	}
	link := s.cfg.FrontendURL + "/api/auth/verify-email?token=" + raw
	s.sendAsync("verification", u.Email, func(c context.Context) error { return s.mailer.SendVerification(c, u.Email, link) })
	return nil
}

// sendAsync sends an e-mail without holding up the HTTP response.
func (s *Server) sendAsync(kind, to string, send func(context.Context) error) {
	go func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(s.bg), time.Minute)
		defer cancel()
		if err := send(ctx); err != nil {
			slog.Warn("failed to send e-mail", "kind", kind, "err", err)
		}
	}()
}

type registerReq struct {
	Email    string  `json:"email"`
	Password string  `json:"password"`
	Name     *string `json:"name"`
}

func (s *Server) register(w http.ResponseWriter, r *http.Request) error {
	if s.ltid.Enabled() {
		return httpErr(http.StatusConflict, "Sign in through ltID")
	}
	var body registerReq
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	if body.Email == "" || body.Password == "" {
		return httpErr(http.StatusBadRequest, "Email and password are required")
	}
	if len(body.Password) < minPasswordLen {
		return httpErr(http.StatusBadRequest, "Password must be at least 8 characters")
	}
	if _, err := s.store.UserByEmail(r.Context(), body.Email); err == nil {
		return httpErr(http.StatusConflict, "Email already registered")
	} else if !errors.Is(err, store.ErrNotFound) {
		return err
	}
	hash, err := hashPassword(body.Password)
	if err != nil {
		return err
	}
	user, err := s.store.CreateUser(r.Context(), body.Email, body.Name, hash)
	if errors.Is(err, store.ErrConflict) {
		return httpErr(http.StatusConflict, "Email already registered")
	}
	if err != nil {
		return err
	}
	slog.Info("registered user", "user", user.ID)

	if err := s.sendVerification(r.Context(), user); err != nil {
		slog.Warn("failed to create verification token", "user", user.ID, "err", err)
	}
	if err := s.setAuthCookies(w, user.ID); err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, map[string]any{"message": "ok", "verify": true})
	return nil
}

type loginReq struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) error {
	var body loginReq
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	user, err := s.store.UserByEmail(r.Context(), body.Email)
	if errors.Is(err, store.ErrNotFound) {
		return httpErr(http.StatusUnauthorized, "Invalid email or password")
	}
	if err != nil {
		return err
	}
	if user.PasswordHash == nil || *user.PasswordHash == "" {
		return httpErr(http.StatusUnauthorized, "Account has no password set")
	}
	if !verifyPassword(body.Password, *user.PasswordHash) {
		return httpErr(http.StatusUnauthorized, "Invalid email or password")
	}
	if !user.IsActive {
		return httpErr(http.StatusForbidden, "Account is deactivated")
	}
	if s.ltid.Enabled() {
		return s.linkLtID(w, r, user)
	}
	if user.LtIDSubject != nil {
		return httpErr(http.StatusUnauthorized, "Sign in through ltID")
	}
	slog.Info("user logged in", "user", user.ID)
	if err := s.setAuthCookies(w, user.ID); err != nil {
		return err
	}
	message(w, http.StatusOK, "ok")
	return nil
}

func (s *Server) refresh(w http.ResponseWriter, r *http.Request) error {
	c, err := r.Cookie(cookieRefresh)
	if err != nil || c.Value == "" {
		return httpErr(http.StatusUnauthorized, "No refresh token")
	}
	sub, typ, version, err := s.parseToken(c.Value)
	if err != nil {
		return err
	}
	if typ != tokenTypeRefresh {
		return httpErr(http.StatusUnauthorized, "Invalid token type")
	}
	user, err := s.userFromSub(r, sub, http.StatusUnauthorized, "User not found or deactivated")
	if err != nil {
		return err
	}
	if err := s.checkSessionProduct(r.Context(), user, version); err != nil {
		return err
	}
	if err := s.setAuthCookiesVersion(w, user.ID, version); err != nil {
		return err
	}
	message(w, http.StatusOK, "ok")
	return nil
}

func (s *Server) me(w http.ResponseWriter, _ *http.Request, u *model.User) error {
	writeJSON(w, http.StatusOK, toUserOut(u))
	return nil
}

func (s *Server) logout(w http.ResponseWriter, _ *http.Request) error {
	clearAuthCookies(w)
	message(w, http.StatusOK, "ok")
	return nil
}

type profileReq struct {
	Name            *string `json:"name"`
	Email           *string `json:"email"`
	CurrentPassword *string `json:"current_password"`
}

func (s *Server) updateProfile(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body profileReq
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	email, name := u.Email, u.Name
	if body.Email != nil && *body.Email != u.Email {
		if body.CurrentPassword == nil || *body.CurrentPassword == "" {
			return httpErr(http.StatusBadRequest, "Current password is required to change email")
		}
		if u.PasswordHash == nil || !verifyPassword(*body.CurrentPassword, *u.PasswordHash) {
			return httpErr(http.StatusForbidden, "Invalid password")
		}
		if _, err := s.store.UserByEmail(r.Context(), *body.Email); err == nil {
			return httpErr(http.StatusConflict, "Email already in use")
		} else if !errors.Is(err, store.ErrNotFound) {
			return err
		}
		email = *body.Email
	}
	if body.Name != nil {
		name = body.Name
	}
	updated, err := s.store.UpdateProfile(r.Context(), u.ID, email, name)
	if errors.Is(err, store.ErrConflict) {
		return httpErr(http.StatusConflict, "Email already in use")
	}
	if err != nil {
		return err
	}
	slog.Info("updated profile", "user", u.ID)
	writeJSON(w, http.StatusOK, toUserOut(updated))
	return nil
}

type changePasswordReq struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body changePasswordReq
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	if len(body.NewPassword) < minPasswordLen {
		return httpErr(http.StatusBadRequest, "Password must be at least 8 characters")
	}
	if u.PasswordHash == nil || !verifyPassword(body.CurrentPassword, *u.PasswordHash) {
		return httpErr(http.StatusForbidden, "Current password is incorrect")
	}
	hash, err := hashPassword(body.NewPassword)
	if err != nil {
		return err
	}
	if err := s.store.SetPasswordHash(r.Context(), u.ID, hash); err != nil {
		return err
	}
	slog.Info("password changed", "user", u.ID)
	if err := s.setAuthCookiesVersion(w, u.ID, s.browserProductVersion(r)); err != nil {
		return err
	}
	message(w, http.StatusOK, "ok")
	return nil
}

type deleteAccountReq struct {
	Password          string `json:"password"`
	ConfirmationEmail string `json:"confirmation_email"`
}

func (s *Server) deleteAccount(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body deleteAccountReq
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	if u.LtIDSubject != nil {
		if !strings.EqualFold(strings.TrimSpace(body.ConfirmationEmail), u.Email) {
			return httpErr(http.StatusForbidden, "Enter your Quedula profile email to confirm")
		}
	} else if u.PasswordHash == nil || !verifyPassword(body.Password, *u.PasswordHash) {
		return httpErr(http.StatusForbidden, "Invalid password")
	}
	ctx := r.Context()
	// Read the storage keys before cascading the database rows.
	keys, err := s.store.VideoKeysByUser(ctx, u.ID)
	if err != nil {
		return err
	}
	avatars, err := s.store.AvatarKeysByUser(ctx, u.ID)
	if err != nil {
		return err
	}
	if err := s.store.DeleteUser(ctx, u.ID); err != nil {
		return publishingError(err)
	}
	for _, key := range append(keys, avatars...) {
		if err := s.storage.Delete(ctx, key); err != nil {
			slog.Warn("could not delete object", "key", key, "err", err)
		}
	}
	slog.Info("deleted account", "user", u.ID)
	clearAuthCookies(w)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

type forgotPasswordReq struct {
	Email string `json:"email"`
}

// forgotPassword always answers 200 to prevent e-mail enumeration.
func (s *Server) forgotPassword(w http.ResponseWriter, r *http.Request) error {
	var body forgotPasswordReq
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	user, err := s.store.UserByEmail(r.Context(), body.Email)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if err == nil && user.IsActive && user.PasswordHash != nil && *user.PasswordHash != "" {
		raw, hash, err := newRawToken()
		if err != nil {
			return err
		}
		if err := s.store.InsertToken(r.Context(), user.ID, hash, time.Now().Add(resetTokenTTL)); err != nil {
			return err
		}
		link := s.cfg.FrontendURL + "/reset-password?token=" + raw
		s.sendAsync("password-reset", user.Email, func(c context.Context) error {
			return s.mailer.SendPasswordReset(c, user.Email, link)
		})
	}
	message(w, http.StatusOK, "If that email is registered, a reset link has been sent.")
	return nil
}

type resetPasswordReq struct {
	Token       string `json:"token"`
	NewPassword string `json:"new_password"`
}

func (s *Server) resetPassword(w http.ResponseWriter, r *http.Request) error {
	var body resetPasswordReq
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	if len(body.NewPassword) < minPasswordLen {
		return httpErr(http.StatusBadRequest, "Password must be at least 8 characters")
	}
	invalid := httpErr(http.StatusBadRequest, "Invalid or expired reset token")
	hash := hashToken(body.Token)
	tok, err := s.store.ValidToken(r.Context(), hash)
	if errors.Is(err, store.ErrNotFound) {
		return invalid
	}
	if err != nil {
		return err
	}
	user, err := s.store.UserByID(r.Context(), tok.UserID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && !user.IsActive) {
		return invalid
	}
	if err != nil {
		return err
	}
	// Atomically redeem the token so two concurrent requests cannot both use it.
	if _, err := s.store.ConsumeToken(r.Context(), hash); errors.Is(err, store.ErrNotFound) {
		return invalid
	} else if err != nil {
		return err
	}
	pw, err := hashPassword(body.NewPassword)
	if err != nil {
		return err
	}
	if err := s.store.SetPasswordHash(r.Context(), user.ID, pw); err != nil {
		return err
	}
	slog.Info("password reset completed", "user", user.ID)
	message(w, http.StatusOK, "Password has been reset successfully.")
	return nil
}

func (s *Server) redirect(w http.ResponseWriter, r *http.Request, path string) {
	http.Redirect(w, r, s.cfg.FrontendURL+path, http.StatusTemporaryRedirect)
}

// verifyEmail redeems the link from the verification e-mail.
func (s *Server) verifyEmail(w http.ResponseWriter, r *http.Request) error {
	token := r.URL.Query().Get("token")
	if token == "" {
		s.redirect(w, r, "/verify-email?error=invalid")
		return nil
	}
	hash := hashToken(token)
	tok, err := s.store.ValidToken(r.Context(), hash)
	if errors.Is(err, store.ErrNotFound) {
		// Idempotency: an already-used verification token (TTL >= 23h, so not a
		// password-reset token) re-opened within 24h by an e-mail prefetch scanner
		// or a double click must still land on "verified".
		used, uerr := s.store.LongLivedToken(r.Context(), hash, 23*time.Hour)
		if uerr != nil && !errors.Is(uerr, store.ErrNotFound) {
			return uerr
		}
		if uerr == nil && used.UsedAt != nil && time.Since(*used.UsedAt) <= 24*time.Hour {
			if user, gerr := s.store.UserByID(r.Context(), used.UserID); gerr == nil && user.EmailVerified {
				slog.Info("e-mail verification re-hit on an already verified user", "user", user.ID)
				s.redirect(w, r, "/dashboard?verified=true")
				return nil
			}
		}
		s.redirect(w, r, "/verify-email?error=invalid")
		return nil
	}
	if err != nil {
		return err
	}
	user, err := s.store.UserByID(r.Context(), tok.UserID)
	if errors.Is(err, store.ErrNotFound) {
		s.redirect(w, r, "/verify-email?error=invalid")
		return nil
	}
	if err != nil {
		return err
	}
	if _, err := s.store.ConsumeToken(r.Context(), hash); errors.Is(err, store.ErrNotFound) {
		// Lost a race with a concurrent redemption of the same link.
		s.redirect(w, r, "/dashboard?verified=true")
		return nil
	} else if err != nil {
		return err
	}
	if err := s.store.SetEmailVerified(r.Context(), user.ID); err != nil {
		return err
	}
	slog.Info("e-mail verified", "user", user.ID)
	s.redirect(w, r, "/dashboard?verified=true")
	return nil
}

func (s *Server) resendVerification(w http.ResponseWriter, r *http.Request, u *model.User) error {
	if u.EmailVerified {
		return httpErr(http.StatusBadRequest, "Email already verified")
	}
	if err := s.sendVerification(r.Context(), u); err != nil {
		return err
	}
	message(w, http.StatusOK, "Verification email sent.")
	return nil
}

// ---- TikTok OAuth ----

func (s *Server) tiktokLogin(w http.ResponseWriter, r *http.Request, u *model.User) error {
	state, err := s.box.Encrypt(u.ID.String())
	if err != nil {
		return err
	}
	http.Redirect(w, r, s.tiktok.BuildAuthURL(state), http.StatusTemporaryRedirect)
	return nil
}

func (s *Server) tiktokCallback(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	if e := q.Get("error"); e != "" {
		slog.Error("TikTok OAuth error", "error", e, "description", q.Get("error_description"))
		s.redirect(w, r, "/dashboard?error="+url.QueryEscape(e))
		return nil
	}
	code, state := q.Get("code"), q.Get("state")
	if code == "" {
		s.redirect(w, r, "/dashboard?error=missing_code")
		return nil
	}
	if state == "" {
		s.redirect(w, r, "/dashboard?error=missing_state")
		return nil
	}
	rawID, err := s.box.DecryptWithTTL(state, oauthStateMaxAge)
	userID, perr := uuid.Parse(rawID)
	if err != nil || perr != nil {
		s.redirect(w, r, "/login?error=expired_state")
		return nil
	}
	user, err := s.currentUser(r)
	if err != nil || user.ID != userID {
		s.redirect(w, r, "/login?error=expired_state")
		return nil
	}

	ctx, cancel := context.WithTimeout(r.Context(), tiktokCallbackTTL)
	defer cancel()
	if err := s.connectAccount(ctx, user, code); err != nil {
		slog.Error("TikTok callback failed", "user", user.ID, "err", err)
		s.redirect(w, r, "/dashboard?error=callback_failed")
		return nil
	}
	s.redirect(w, r, "/dashboard?account_added=true")
	return nil
}
