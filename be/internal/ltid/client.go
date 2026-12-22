// Package ltid implements Quedula's ltID sign-in and product access client.
package ltid

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/config"
	"github.com/lt-inc/naebalus/be/internal/model"

	"github.com/golang-jwt/jwt/v5"
)

var (
	ErrBadState = errors.New("invalid oauth state")
	ErrExchange = errors.New("ltid exchange failed")
)

type Client struct {
	cfg  config.Config
	http *http.Client

	mu      sync.Mutex
	keys    map[string]ed25519.PublicKey
	fetched time.Time
}

func New(cfg config.Config) *Client {
	return &Client{cfg: cfg, http: &http.Client{Timeout: 10 * time.Second}}
}

func (c *Client) redirectURI() string { return c.cfg.FrontendURL + "/api/auth/ltid/callback" }
func (c *Client) stateKey() []byte {
	return append([]byte(c.cfg.JWTSecretKey), "|oauth-state"...)
}

// Start returns the authorize URL and the signed state cookie.
func (c *Client) Start(link, selectAccount bool) (authURL, stateToken string, err error) {
	vb, sb := make([]byte, 32), make([]byte, 16)
	_, _ = rand.Read(vb)
	_, _ = rand.Read(sb)
	verifier := base64.RawURLEncoding.EncodeToString(vb)
	state := base64.RawURLEncoding.EncodeToString(sb)
	sum := sha256.Sum256([]byte(verifier))
	claims := jwt.MapClaims{"state": state, "verifier": verifier, "link": link, "exp": time.Now().Add(10 * time.Minute).Unix()}
	stateToken, err = jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(c.stateKey())
	if err != nil {
		return "", "", err
	}
	q := url.Values{
		"client_id": {c.cfg.LtidClientID}, "redirect_uri": {c.redirectURI()}, "state": {state},
		"code_challenge": {base64.RawURLEncoding.EncodeToString(sum[:])}, "code_challenge_method": {"S256"},
	}
	if selectAccount {
		q.Set("prompt", "select_account")
	}
	return c.cfg.LtidPublicURL + "/authorize?" + q.Encode(), stateToken, nil
}

type Claims struct {
	Subject, Email string
	Link           bool
}

// Exchange trades the code for an id_token and verifies signature, issuer, audience and expiry.
func (c *Client) Exchange(ctx context.Context, code, state, stateToken string) (*Claims, error) {
	st, err := jwt.Parse(stateToken, func(*jwt.Token) (any, error) { return c.stateKey(), nil }, jwt.WithValidMethods([]string{"HS256"}))
	if err != nil || !st.Valid {
		return nil, ErrBadState
	}
	sc, _ := st.Claims.(jwt.MapClaims)
	want, _ := sc["state"].(string)
	verifier, _ := sc["verifier"].(string)
	if want == "" || verifier == "" || subtle.ConstantTimeCompare([]byte(want), []byte(state)) != 1 {
		return nil, ErrBadState
	}
	link, _ := sc["link"].(bool)
	body, _ := json.Marshal(map[string]string{"grant_type": "authorization_code", "code": code, "redirect_uri": c.redirectURI(),
		"client_id": c.cfg.LtidClientID, "client_secret": c.cfg.LtidClientSecret, "code_verifier": verifier})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.cfg.LtidInternalURL+"/api/token", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrExchange, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	var tok struct {
		IDToken string `json:"id_token"`
	}
	if resp.StatusCode != http.StatusOK || json.Unmarshal(raw, &tok) != nil || tok.IDToken == "" {
		return nil, fmt.Errorf("%w: status %d", ErrExchange, resp.StatusCode)
	}
	claims := jwt.MapClaims{}
	if _, err = jwt.ParseWithClaims(tok.IDToken, claims, c.keyFunc, jwt.WithValidMethods([]string{"EdDSA"}),
		jwt.WithIssuer(c.cfg.LtidPublicURL), jwt.WithAudience(c.cfg.LtidClientID), jwt.WithExpirationRequired()); err != nil {
		return nil, fmt.Errorf("%w: id_token: %v", ErrExchange, err)
	}
	sub, _ := claims["sub"].(string)
	email, _ := claims["email"].(string)
	verified, _ := claims["email_verified"].(bool)
	if sub == "" || email == "" || !verified {
		return nil, fmt.Errorf("%w: incomplete claims", ErrExchange)
	}
	return &Claims{Subject: sub, Email: strings.ToLower(email), Link: link}, nil
}

func (c *Client) keyFunc(t *jwt.Token) (any, error) {
	kid, _ := t.Header["kid"].(string)
	if k := c.key(kid, false); k != nil {
		return k, nil
	}
	if k := c.key(kid, true); k != nil {
		return k, nil
	}
	return nil, errors.New("unknown signing key")
}

func (c *Client) key(kid string, refresh bool) ed25519.PublicKey {
	c.mu.Lock()
	defer c.mu.Unlock()
	if (refresh && time.Since(c.fetched) > 30*time.Second) || c.keys == nil || time.Since(c.fetched) > 10*time.Minute {
		if keys, err := c.fetchJWKS(); err == nil {
			c.keys, c.fetched = keys, time.Now()
		}
	}
	return c.keys[kid]
}

func (c *Client) fetchJWKS() (map[string]ed25519.PublicKey, error) {
	resp, err := c.http.Get(c.cfg.LtidInternalURL + "/.well-known/jwks.json")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var set struct {
		Keys []struct{ Kty, Crv, Kid, X string } `json:"keys"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&set); err != nil {
		return nil, err
	}
	out := map[string]ed25519.PublicKey{}
	for _, k := range set.Keys {
		if k.Kty != "OKP" || k.Crv != "Ed25519" {
			continue
		}
		if x, err := base64.RawURLEncoding.DecodeString(k.X); err == nil && len(x) == ed25519.PublicKeySize {
			out[k.Kid] = ed25519.PublicKey(x)
		}
	}
	if len(out) == 0 {
		return nil, errors.New("no usable keys")
	}
	return out, nil
}

func (c *Client) Enabled() bool {
	return c != nil && c.cfg.LtidClientSecret != ""
}

func (c *Client) Access(ctx context.Context, subject uuid.UUID, register bool) (model.ProductAccess, error) {
	var access model.ProductAccess
	method := http.MethodGet
	if register {
		method = http.MethodPost
	}
	req, err := http.NewRequestWithContext(ctx, method, c.cfg.LtidInternalURL+"/api/internal/products/quedula/users/"+subject.String(), nil)
	if err != nil {
		return access, err
	}
	req.Header.Set("X-Client-Id", c.cfg.LtidClientID)
	req.Header.Set("Authorization", "Bearer "+c.cfg.LtidClientSecret)
	res, err := c.http.Do(req)
	if err != nil {
		return access, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return access, fmt.Errorf("ltID Quedula access: status %d", res.StatusCode)
	}
	var payload struct {
		model.ProductAccess
		UserID  uuid.UUID `json:"user_id"`
		Product string    `json:"product"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&payload); err != nil {
		return access, err
	}
	if payload.UserID != subject || payload.Product != "quedula" {
		return access, errors.New("invalid ltID access response")
	}
	effective := payload.ProductAccess.WithFreeTier(subject, time.Now())
	if !effective.Blocked && effective.TelegramBonus > 0 {
		effective.AccountLimit += effective.TelegramBonus
	}
	// Pin the operator entitlement to the verified ltID subject, never a
	// request email or API key. Keep revocation, suspension and provider checks.
	if subject.String() == "11dee160-a312-4fbb-9c2d-adfe4bf3820a" && !effective.Blocked && !effective.APIDisabled {
		effective.Unlimited = true
		effective.Free = false
		effective.AccountLimit = 1<<31 - 1
		effective.PublicationLimit = 1<<31 - 1
		effective.APIDailyLimit = 0
	}
	return effective, nil
}

func (c *Client) CheckTelegram(ctx context.Context, id uuid.UUID) (bool, int, int) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.cfg.LtidInternalURL+"/api/internal/products/quedula/users/"+id.String()+"/telegram", nil)
	if err != nil {
		return false, 0, 502
	}
	req.Header.Set("X-Client-Id", c.cfg.LtidClientID)
	req.Header.Set("Authorization", "Bearer "+c.cfg.LtidClientSecret)
	res, err := c.http.Do(req)
	if err != nil {
		return false, 0, 502
	}
	defer res.Body.Close()
	var reply struct {
		Linked bool
		Bonus  int
	}
	if res.StatusCode == 429 {
		return false, 0, 429
	}
	if res.StatusCode != 200 || json.NewDecoder(res.Body).Decode(&reply) != nil {
		return false, 0, 502
	}
	return reply.Linked, reply.Bonus, 200
}
