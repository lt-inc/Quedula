package api

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lt-inc/naebalus/be/internal/model"
)

func (s *Server) telegramBonus(w http.ResponseWriter, r *http.Request, u *model.User) error {
	if !s.ltid.Enabled() || u.LtIDSubject == nil {
		return httpErr(403, "Sign in through ltID")
	}
	linked, bonus, status := s.ltid.CheckTelegram(r.Context(), *u.LtIDSubject)
	if status != 200 {
		return httpErr(status, "Could not verify Telegram. Try again shortly.")
	}
	writeJSON(w, 200, map[string]any{"linked": linked, "bonus": bonus})
	return nil
}

func hookAddress(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 2048 || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" || (u.Port() != "" && u.Port() != "443") {
		return nil, unprocessable("Enter a public HTTPS webhook on port 443")
	}
	return u, nil
}

func (s *Server) automationSettings(w http.ResponseWriter, r *http.Request, u *model.User) error {
	ctx := r.Context()
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodGet {
		var days int
		var target, result string
		err := s.store.Pool.QueryRow(ctx, `SELECT retention_days,coalesce(hook_url,''),coalesce(last_delivery,'') FROM automation_settings WHERE user_id=$1`, u.ID).Scan(&days, &target, &result)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		host := ""
		if target != "" {
			raw, err := s.box.Decrypt(target)
			if err != nil {
				return err
			}
			parsed, err := hookAddress(raw)
			if err != nil {
				return err
			}
			host = parsed.Hostname()
		}
		writeJSON(w, 200, map[string]any{"days": days, "host": host, "delivery": result})
		return nil
	}
	var body struct {
		Days *int
		URL  *string
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	if (body.Days == nil) == (body.URL == nil) {
		return unprocessable("Change one setting at a time")
	}
	if body.Days != nil {
		days := *body.Days
		if days != 0 && days != 7 && days != 14 && days != 30 {
			return unprocessable("Choose 0, 7, 14 or 30 days")
		}
		_, err := s.store.Pool.Exec(ctx, `INSERT INTO automation_settings(user_id,retention_days) VALUES($1,$2)
 ON CONFLICT(user_id) DO UPDATE SET retention_days=$2,enabled_at=now() WHERE automation_settings.retention_days<>$2`, u.ID, days)
		if err != nil {
			return err
		}
		w.WriteHeader(204)
		return nil
	}
	var target, secret, raw string
	if *body.URL != "" {
		if _, err := hookAddress(*body.URL); err != nil {
			return err
		}
		key := make([]byte, 32)
		if _, err := rand.Read(key); err != nil {
			return err
		}
		raw = hex.EncodeToString(key)
		var err error
		if target, err = s.box.Encrypt(*body.URL); err != nil {
			return err
		}
		if secret, err = s.box.Encrypt(raw); err != nil {
			return err
		}
	}
	err := s.store.InTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO automation_settings(user_id,hook_url,hook_secret) VALUES($1,NULLIF($2,''),NULLIF($3,''))
 ON CONFLICT(user_id) DO UPDATE SET hook_url=excluded.hook_url, hook_secret=excluded.hook_secret,hook_version=gen_random_uuid(),last_delivery=NULL`, u.ID, target, secret); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "DELETE FROM webhook_events WHERE user_id=$1", u.ID)
		return err
	})
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]string{"secret": raw})
	return nil
}

// Resolve inside DialContext and dial that exact address. No redirects, proxies,
// IPv6 translation, special-purpose IPv4 ranges or private cluster destinations.
func dialWebhook(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip4", host)
	if err != nil {
		return nil, err
	}
	for _, ip := range ips {
		ip = ip.Unmap()
		if !ip.Is4() || !ip.IsGlobalUnicast() || ip.IsPrivate() {
			continue
		}
		allowed := true
		for _, block := range []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4"} {
			if netip.MustParsePrefix(block).Contains(ip) {
				allowed = false
				break
			}
		}
		if allowed {
			return (&net.Dialer{}).DialContext(ctx, "tcp4", net.JoinHostPort(ip.String(), port))
		}
	}
	return nil, errors.New("no public IPv4 address")
}

var hookClient = &http.Client{
	Timeout:       8 * time.Second,
	Transport:     &http.Transport{DialContext: dialWebhook, DisableKeepAlives: true, MaxResponseHeaderBytes: 32768},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func (s *Server) deliverWebhook(ctx context.Context) (bool, error) {
	var id, user, version uuid.UUID
	var target, secret string
	var payload []byte
	var attempt int
	err := s.store.Pool.QueryRow(ctx, `WITH next AS (
 SELECT e.id FROM webhook_events e JOIN automation_settings a USING(user_id,hook_version)
 WHERE e.due<=now() ORDER BY e.due LIMIT 1 FOR UPDATE OF e SKIP LOCKED)
 UPDATE webhook_events e SET attempts=attempts+1,due=now()+interval '1 minute'
 FROM next,automation_settings a WHERE e.id=next.id AND e.user_id=a.user_id AND e.hook_version=a.hook_version
 RETURNING e.id,e.user_id,e.hook_version,e.payload,e.attempts,a.hook_url,a.hook_secret`).Scan(&id, &user, &version, &payload, &attempt, &target, &secret)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	raw, err := s.box.Decrypt(target)
	if err != nil {
		return false, err
	}
	key, err := s.box.Decrypt(secret)
	if err != nil {
		return false, err
	}
	if _, err = hookAddress(raw); err != nil {
		return false, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, raw, bytes.NewReader(payload))
	if err != nil {
		return false, errors.New("invalid webhook request")
	}
	stamp := strconv.FormatInt(time.Now().Unix(), 10)
	mac := hmac.New(sha256.New, []byte(key))
	fmt.Fprintf(mac, "%s.%s.", stamp, id)
	mac.Write(payload)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Quedula-Id", id.String())
	req.Header.Set("X-Quedula-Timestamp", stamp)
	req.Header.Set("X-Quedula-Signature", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	result := "Network error"
	ok := false
	if resp, e := hookClient.Do(req); e == nil {
		resp.Body.Close()
		result = fmt.Sprintf("HTTP %d", resp.StatusCode)
		ok = resp.StatusCode >= 200 && resp.StatusCode < 300
	}
	err = s.store.InTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "UPDATE automation_settings SET last_delivery=$1 WHERE user_id=$2 AND hook_version=$3", result, user, version); err != nil {
			return err
		}
		if ok || attempt >= 5 {
			_, err := tx.Exec(ctx, "DELETE FROM webhook_events WHERE id=$1 AND attempts=$2", id, attempt)
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE webhook_events SET due=now()+$3*interval '1 minute' WHERE id=$1 AND attempts=$2`, id, attempt, 1<<(attempt-1))
		return err
	})
	return true, err
}

func (s *Server) RunAutomation(ctx context.Context) {
	hooks := time.NewTicker(3 * time.Second)
	cleanup := time.NewTicker(time.Minute)
	defer hooks.Stop()
	defer cleanup.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-hooks.C:
			for i := 0; i < 10; i++ {
				more, err := s.deliverWebhook(ctx)
				if err != nil {
					slog.Warn("webhook queue unavailable")
					break
				}
				if !more {
					break
				}
			}
		case <-cleanup.C:
			if err := s.store.ArchiveExpired(ctx); err != nil {
				slog.Warn("archive scan failed")
				continue
			}
			for i := 0; i < 100; i++ {
				var key string
				err := s.store.Pool.QueryRow(ctx, `UPDATE media_removals SET due=now()+interval '5 minutes'
 WHERE object_key=(SELECT object_key FROM media_removals WHERE due<=now() ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING object_key`).Scan(&key)
				if err != nil {
					break
				}
				op, cancel := context.WithTimeout(ctx, 10*time.Second)
				err = s.storage.Delete(op, key)
				cancel()
				if err == nil {
					_, _ = s.store.Pool.Exec(ctx, "DELETE FROM media_removals WHERE object_key=$1", key)
				}
			}
		}
	}
}
