// Package mail sends transactional e-mails through the cluster SMTP relay.
package mail

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"fmt"
	"log/slog"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	"net/smtp"
	"net/textproto"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Host     string
	Port     int
	Username string
	Password string
	From     string
	StartTLS bool
}

type Mailer struct{ cfg Config }

func New(cfg Config) *Mailer { return &Mailer{cfg: cfg} }

// SendPasswordReset sends the 15-minute password reset link.
func (m *Mailer) SendPasswordReset(ctx context.Context, to, resetURL string) error {
	return m.send(ctx, to, "Reset your Quedula password",
		strings.ReplaceAll(resetText, "{{URL}}", resetURL),
		strings.ReplaceAll(resetHTML, "{{URL}}", resetURL))
}

// SendVerification sends the 24-hour e-mail verification link.
func (m *Mailer) SendVerification(ctx context.Context, to, verifyURL string) error {
	return m.send(ctx, to, "Verify your Quedula email",
		strings.ReplaceAll(verifyText, "{{URL}}", verifyURL),
		strings.ReplaceAll(verifyHTML, "{{URL}}", verifyURL))
}

func (m *Mailer) send(ctx context.Context, to, subject, text, html string) error {
	msg, err := m.build(to, subject, text, html)
	if err != nil {
		return err
	}
	if err := m.deliver(ctx, to, msg); err != nil {
		slog.Error("failed to send e-mail", "to", to, "subject", subject, "err", err)
		return err
	}
	slog.Info("e-mail sent", "to", to, "subject", subject)
	return nil
}

func (m *Mailer) build(to, subject, text, html string) ([]byte, error) {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	for _, part := range []struct{ ctype, content string }{
		{"text/plain", text}, {"text/html", html},
	} {
		h := textproto.MIMEHeader{}
		h.Set("Content-Type", part.ctype+"; charset=utf-8")
		h.Set("Content-Transfer-Encoding", "quoted-printable")
		w, err := mw.CreatePart(h)
		if err != nil {
			return nil, err
		}
		qp := quotedprintable.NewWriter(w)
		if _, err := qp.Write([]byte(part.content)); err != nil {
			return nil, err
		}
		if err := qp.Close(); err != nil {
			return nil, err
		}
	}
	if err := mw.Close(); err != nil {
		return nil, err
	}

	id := make([]byte, 16)
	_, _ = rand.Read(id)
	var msg bytes.Buffer
	fmt.Fprintf(&msg, "From: Quedula <%s>\r\n", m.cfg.From)
	fmt.Fprintf(&msg, "To: %s\r\n", to)
	fmt.Fprintf(&msg, "Subject: %s\r\n", mime.QEncoding.Encode("utf-8", subject))
	fmt.Fprintf(&msg, "Date: %s\r\n", time.Now().Format(time.RFC1123Z))
	fmt.Fprintf(&msg, "Message-ID: <%s@legendary-trio.me>\r\n", hex.EncodeToString(id))
	msg.WriteString("MIME-Version: 1.0\r\n")
	fmt.Fprintf(&msg, "Content-Type: multipart/alternative; boundary=%s\r\n\r\n", mw.Boundary())
	msg.Write(body.Bytes())
	return msg.Bytes(), nil
}

// plainAuth is PLAIN auth that, unlike net/smtp.PlainAuth, does not insist on TLS:
// the in-cluster relay may be configured without STARTTLS (SMTP_USE_TLS=false).
type plainAuth struct{ user, pass string }

func (a plainAuth) Start(*smtp.ServerInfo) (string, []byte, error) {
	return "PLAIN", []byte("\x00" + a.user + "\x00" + a.pass), nil
}
func (a plainAuth) Next(_ []byte, more bool) ([]byte, error) {
	if more {
		return nil, fmt.Errorf("unexpected server challenge")
	}
	return nil, nil
}

func (m *Mailer) deliver(ctx context.Context, to string, msg []byte) error {
	addr := net.JoinHostPort(m.cfg.Host, strconv.Itoa(m.cfg.Port))
	d := net.Dialer{Timeout: 15 * time.Second}
	conn, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		return err
	}
	_ = conn.SetDeadline(time.Now().Add(45 * time.Second))
	c, err := smtp.NewClient(conn, m.cfg.Host)
	if err != nil {
		_ = conn.Close()
		return err
	}
	defer c.Close()

	if m.cfg.StartTLS {
		// The relay uses a cluster-internal certificate; verification is skipped,
		// as in the previous implementation.
		if err := c.StartTLS(&tls.Config{ServerName: m.cfg.Host, InsecureSkipVerify: true}); err != nil { //nolint:gosec
			return err
		}
	}
	if m.cfg.Username != "" && m.cfg.Password != "" {
		if err := c.Auth(plainAuth{m.cfg.Username, m.cfg.Password}); err != nil {
			return err
		}
	}
	if err := c.Mail(m.cfg.From); err != nil {
		return err
	}
	if err := c.Rcpt(to); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(msg); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return c.Quit()
}
