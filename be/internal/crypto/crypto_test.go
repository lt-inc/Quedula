package crypto

import (
	"testing"
	"time"

	"github.com/fernet/fernet-go"
)

func newKey(t *testing.T) string {
	t.Helper()
	var k fernet.Key
	if err := k.Generate(); err != nil {
		t.Fatal(err)
	}
	return k.Encode()
}

func TestRoundTrip(t *testing.T) {
	b, err := New(newKey(t))
	if err != nil {
		t.Fatal(err)
	}
	tok, err := b.Encrypt("secret-token")
	if err != nil {
		t.Fatal(err)
	}
	got, err := b.Decrypt(tok)
	if err != nil || got != "secret-token" {
		t.Fatalf("Decrypt = %q, %v", got, err)
	}
	if _, err := b.DecryptWithTTL(tok, time.Minute); err != nil {
		t.Fatalf("fresh token rejected: %v", err)
	}
}

func TestInvalidKeyAndToken(t *testing.T) {
	if _, err := New(""); err == nil {
		t.Fatal("empty key must fail")
	}
	if _, err := New("not-a-key"); err == nil {
		t.Fatal("bad key must fail")
	}
	b, _ := New(newKey(t))
	if _, err := b.Decrypt("garbage"); err == nil {
		t.Fatal("garbage token must fail")
	}
	other, _ := New(newKey(t))
	tok, _ := other.Encrypt("x")
	if _, err := b.Decrypt(tok); err == nil {
		t.Fatal("token from another key must fail")
	}
}

// Test vector from the Fernet specification (generate.json). Python's
// cryptography.fernet produces and accepts the same wire format, so this guards
// compatibility with tokens already stored in the database.
func TestDecryptsFernetSpecVector(t *testing.T) {
	const key = "cw_0x689RpI-jtRR7oE8h_eQsKImvJapLeSbXpwF4e4="
	const token = "gAAAAAAdwJ6wAAECAwQFBgcICQoLDA0ODy021cpGVWKZ_eEwCGM4BLLF_5CV9dOPmrhuVUPgJobwOz7JcbmrR64jVmpU4IwqDA=="
	b, err := New(key)
	if err != nil {
		t.Fatal(err)
	}
	got, err := b.Decrypt(token)
	if err != nil || got != "hello" {
		t.Fatalf("Decrypt(spec vector) = %q, %v", got, err)
	}
}
