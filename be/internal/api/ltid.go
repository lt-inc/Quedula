package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
)

const (
	ltIDStateCookie = "quedula_ltid_state"
	ltIDLinkCookie  = "quedula_ltid_link"
	ltIDLinkType    = "ltid_link"
)

func (s *Server) authMethods(w http.ResponseWriter, _ *http.Request) error {
	writeJSON(w, http.StatusOK, map[string]bool{"ltid": s.ltid.Enabled()})
	return nil
}

func (s *Server) productAccess(ctx context.Context, user *model.User) (model.ProductAccess, error) {
	if !s.ltid.Enabled() || user.LtIDSubject == nil {
		return model.ProductAccess{}, httpErr(http.StatusUnauthorized, "Sign in through ltID")
	}
	access, err := s.ltid.Access(ctx, *user.LtIDSubject, false)
	if err != nil {
		return access, httpErr(http.StatusServiceUnavailable, "Account access is temporarily unavailable")
	}
	return access, nil
}

func (s *Server) checkSessionProduct(ctx context.Context, user *model.User, version uint64) error {
	if !s.ltid.Enabled() && user.LtIDSubject == nil {
		return nil
	}
	access, err := s.productAccess(ctx, user)
	if err != nil {
		return err
	}
	if !access.Allows(version) {
		return httpErr(http.StatusUnauthorized, "Sign in through ltID")
	}
	return nil
}

func (s *Server) startLtID(w http.ResponseWriter, r *http.Request) error {
	if !s.ltid.Enabled() {
		return httpErr(http.StatusNotFound, "ltID sign-in is disabled")
	}
	query := r.URL.Query()
	dest, state, err := s.ltid.Start(query.Get("link") == "1", query.Get("prompt") == "select_account")
	if err != nil {
		return err
	}
	http.SetCookie(w, authCookie(ltIDStateCookie, state, 600))
	http.Redirect(w, r, dest, http.StatusFound)
	return nil
}

func (s *Server) callbackLtID(w http.ResponseWriter, r *http.Request) error {
	if !s.ltid.Enabled() {
		return httpErr(http.StatusNotFound, "ltID sign-in is disabled")
	}
	state, err := r.Cookie(ltIDStateCookie)
	http.SetCookie(w, authCookie(ltIDStateCookie, "", -1))
	http.SetCookie(w, authCookie(ltIDLinkCookie, "", -1))
	if err != nil {
		s.redirect(w, r, "/login?error=ltid_failed")
		return nil
	}
	ctx := r.Context()
	claims, err := s.ltid.Exchange(ctx, r.URL.Query().Get("code"), r.URL.Query().Get("state"), state.Value)
	if err != nil {
		s.redirect(w, r, "/login?error=ltid_failed")
		return nil
	}
	subject, err := uuid.Parse(claims.Subject)
	if err != nil {
		return httpErr(http.StatusUnauthorized, "Invalid ltID identity")
	}
	access, err := s.ltid.Access(ctx, subject, true)
	if err != nil || access.Blocked {
		s.redirect(w, r, "/login?error=ltid_denied")
		return nil
	}
	user, err := s.store.UserByLtID(ctx, subject)
	if errors.Is(err, store.ErrNotFound) {
		_, emailErr := s.store.UserByEmail(ctx, claims.Email)
		if emailErr != nil && !errors.Is(emailErr, store.ErrNotFound) {
			return emailErr
		}
		if claims.Link || emailErr == nil {
			token, err := s.newToken(subject, ltIDLinkType, 10*time.Minute, access.CredentialVersion)
			if err != nil {
				return err
			}
			http.SetCookie(w, authCookie(ltIDLinkCookie, token, 600))
			s.redirect(w, r, "/login?ltid=link")
			return nil
		}
		user, err = s.store.CreateLtIDUser(ctx, subject, claims.Email)
		if errors.Is(err, store.ErrConflict) {
			user, err = s.store.UserByLtID(ctx, subject)
		}
	}
	if err != nil {
		return err
	}
	if !user.IsActive {
		s.redirect(w, r, "/login?error=ltid_denied")
		return nil
	}
	if err := s.setAuthCookiesVersion(w, user.ID, access.CredentialVersion); err != nil {
		return err
	}
	s.redirect(w, r, "/dashboard")
	return nil
}

// linkLtID is reached only after checking the legacy password and the ltID callback cookie.
func (s *Server) linkLtID(w http.ResponseWriter, r *http.Request, user *model.User) error {
	cookie, err := r.Cookie(ltIDLinkCookie)
	if err != nil {
		return httpErr(http.StatusUnauthorized, "Sign in through ltID first")
	}
	subject, typ, version, err := s.parseToken(cookie.Value)
	id, parseErr := uuid.Parse(subject)
	if err != nil || parseErr != nil || typ != ltIDLinkType {
		return httpErr(http.StatusUnauthorized, "Start ltID sign-in again")
	}
	access, err := s.ltid.Access(r.Context(), id, false)
	if err != nil || !access.Allows(version) {
		return httpErr(http.StatusForbidden, "ltID access has changed. Sign in again.")
	}
	if _, err := s.store.LinkLtIDUser(r.Context(), user.ID, id, *user.PasswordHash); err != nil {
		if errors.Is(err, store.ErrConflict) || errors.Is(err, store.ErrNotFound) {
			return httpErr(http.StatusConflict, "This Quedula or ltID profile is already linked or has changed")
		}
		return err
	}
	http.SetCookie(w, authCookie(ltIDLinkCookie, "", -1))
	if err := s.setAuthCookiesVersion(w, user.ID, version); err != nil {
		return err
	}
	message(w, http.StatusOK, "ok")
	return nil
}
