// Package crypto wraps Fernet, which is what the Python service used to encrypt
// TikTok tokens at rest and to sign the OAuth state. Tokens already stored in the
// database stay readable: fernet-go is wire-compatible with python-cryptography.
package crypto

import (
	"errors"
	"fmt"
	"time"

	"github.com/fernet/fernet-go"
)

type Box struct {
	keys []*fernet.Key
}

// New parses a Fernet key (url-safe base64 of 32 bytes).
func New(key string) (*Box, error) {
	if key == "" {
		return nil, errors.New("ENCRYPTION_KEY is not set")
	}
	keys, err := fernet.DecodeKeys(key)
	if err != nil {
		return nil, fmt.Errorf("ENCRYPTION_KEY is invalid: expected 32 url-safe base64-encoded bytes: %w", err)
	}
	return &Box{keys: keys}, nil
}

func (b *Box) Encrypt(plain string) (string, error) {
	tok, err := fernet.EncryptAndSign([]byte(plain), b.keys[0])
	if err != nil {
		return "", err
	}
	return string(tok), nil
}

// Decrypt decrypts a token without an age limit (stored OAuth tokens).
func (b *Box) Decrypt(token string) (string, error) {
	msg := fernet.VerifyAndDecrypt([]byte(token), 0, b.keys)
	if msg == nil {
		return "", errors.New("invalid fernet token")
	}
	return string(msg), nil
}

// DecryptWithTTL decrypts a token and rejects it when older than ttl.
func (b *Box) DecryptWithTTL(token string, ttl time.Duration) (string, error) {
	msg := fernet.VerifyAndDecrypt([]byte(token), ttl, b.keys)
	if msg == nil {
		return "", errors.New("invalid or expired fernet token")
	}
	return string(msg), nil
}
