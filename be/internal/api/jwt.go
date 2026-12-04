package api

import (
	"errors"
	"net/http"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/store"
	"golang.org/x/crypto/bcrypt"
)

const (
	tokenTypeAccess  = "access"
	tokenTypeRefresh = "refresh"
	cookieAccess     = "access_token"
	cookieRefresh    = "refresh_token"
)

// bcrypt only uses the first 72 bytes of a password. The Python implementation
// silently truncated longer passwords; Go's bcrypt rejects them. Truncating here keeps
// existing hashes verifiable and makes long passwords work the same as before.
func bcryptInput(password string) []byte {
	b := []byte(password)
	if len(b) > 72 {
		b = b[:72]
	}
	return b
}

func hashPassword(password string) (string, error) {
	h, err := bcrypt.GenerateFromPassword(bcryptInput(password), bcrypt.DefaultCost)
	return string(h), err
}

func verifyPassword(password, hash string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), bcryptInput(password)) == nil
}

func (s *Server) newToken(userID uuid.UUID, typ string, ttl time.Duration, version uint64) (string, error) {
	return jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sub":             userID.String(),
		"exp":             time.Now().Add(ttl).Unix(),
		"type":            typ,
		"product_version": version,
	}).SignedString([]byte(s.cfg.JWTSecretKey))
}

// parseToken validates the signature and expiry and returns the local identity and credential version.
func (s *Server) parseToken(raw string) (string, string, uint64, error) {
	tok, err := jwt.Parse(raw, func(*jwt.Token) (any, error) { return []byte(s.cfg.JWTSecretKey), nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
	if err != nil {
		if errors.Is(err, jwt.ErrTokenExpired) {
			return "", "", 0, httpErr(http.StatusUnauthorized, "Token expired")
		}
		return "", "", 0, httpErr(http.StatusUnauthorized, "Invalid token")
	}
	claims, _ := tok.Claims.(jwt.MapClaims)
	sub, _ := claims["sub"].(string)
	typ, _ := claims["type"].(string)
	version, _ := claims["product_version"].(float64)
	return sub, typ, uint64(version), nil
}

func (s *Server) setAuthCookies(w http.ResponseWriter, userID uuid.UUID) error {
	return s.setAuthCookiesVersion(w, userID, 0)
}

func (s *Server) setAuthCookiesVersion(w http.ResponseWriter, userID uuid.UUID, version uint64) error {
	access, err := s.newToken(userID, tokenTypeAccess, time.Duration(s.cfg.JWTAccessExpireMinutes)*time.Minute, version)
	if err != nil {
		return err
	}
	refresh, err := s.newToken(userID, tokenTypeRefresh, time.Duration(s.cfg.JWTRefreshExpireDays)*24*time.Hour, version)
	if err != nil {
		return err
	}
	http.SetCookie(w, authCookie(cookieAccess, access, s.cfg.JWTAccessExpireMinutes*60))
	http.SetCookie(w, authCookie(cookieRefresh, refresh, s.cfg.JWTRefreshExpireDays*86400))
	return nil
}

func clearAuthCookies(w http.ResponseWriter) {
	http.SetCookie(w, authCookie(cookieAccess, "", -1))
	http.SetCookie(w, authCookie(cookieRefresh, "", -1))
}

func authCookie(name, value string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name: name, Value: value, Path: "/", MaxAge: maxAge,
		HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode,
	}
}

// currentUser authenticates a request by its access-token cookie.
func (s *Server) currentUser(r *http.Request) (*model.User, error) {
	c, err := r.Cookie(cookieAccess)
	if err != nil || c.Value == "" {
		return nil, httpErr(http.StatusUnauthorized, "Not authenticated")
	}
	sub, typ, version, err := s.parseToken(c.Value)
	if err != nil {
		return nil, err
	}
	if typ != tokenTypeAccess {
		return nil, httpErr(http.StatusUnauthorized, "Invalid token type")
	}
	u, err := s.userFromSub(r, sub, http.StatusForbidden, "User is deactivated")
	if err != nil {
		return nil, err
	}
	return u, s.checkSessionProduct(r.Context(), u, version)
}

func (s *Server) userFromSub(r *http.Request, sub string, inactiveStatus int, inactiveMsg string) (*model.User, error) {
	id, err := uuid.Parse(sub)
	if err != nil {
		return nil, httpErr(http.StatusUnauthorized, "Invalid token")
	}
	u, err := s.store.UserByID(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		return nil, httpErr(http.StatusUnauthorized, "User not found")
	}
	if err != nil {
		return nil, err
	}
	if !u.IsActive {
		return nil, httpErr(inactiveStatus, inactiveMsg)
	}
	return u, nil
}
