// SPDX-License-Identifier: MIT
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type fakeTransport func(*http.Request) (*http.Response, error)

func (f fakeTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func useTransport(t *testing.T, f fakeTransport) {
	previous := client.Transport
	client.Transport = f
	t.Cleanup(func() { client.Transport = previous })
}

func response(status int, body, span string) *http.Response {
	h := make(http.Header)
	if span != "" {
		h.Set("Content-Range", span)
	}
	return &http.Response{StatusCode: status, Header: h, ContentLength: -1, Body: io.NopCloser(strings.NewReader(body))}
}

// Reproduce a dropped connection first. A new setup directory represents a new
// launch. The cache is the only state available between the two processes.
func TestInterruptedSetup(t *testing.T) {
	cache := filepath.Join(t.TempDir(), "Мой кэш")
	if err := os.Mkdir(cache, 0700); err != nil {
		t.Fatal(err)
	}
	first, calls := true, 0
	useTransport(t, func(req *http.Request) (*http.Response, error) {
		calls++
		if first {
			if calls == 1 {
				return response(200, "ab", ""), nil
			}
			return nil, errors.New("offline")
		}
		if req.Header.Get("Range") != "bytes=2-" {
			t.Fatalf("wanted the remaining byte only, got Range %q", req.Header.Get("Range"))
		}
		return response(206, "c", "bytes 2-2/3"), nil
	})
	if err := sample().fetch("file", cache, t.TempDir(), false); err == nil {
		t.Fatal("accepted an incomplete file")
	}
	if _, err := os.Stat(filepath.Join(cache, "file")); !os.IsNotExist(err) {
		t.Fatal("partial data published to cache")
	}
	first = false
	before := calls
	if err := sample().fetch("file", cache, t.TempDir(), true); err == nil || before != calls {
		t.Fatal("offline setup used network or unverified data")
	}
	for _, offline := range []bool{false, true} {
		work := t.TempDir()
		if err := sample().fetch("file", cache, work, offline); err != nil {
			t.Fatal(err)
		}
		if data, err := os.ReadFile(filepath.Join(work, "verified", "file")); err != nil || !bytes.Equal(data, []byte("abc")) {
			t.Fatalf("wrong data %q %v", data, err)
		}
	}
	if before+1 != calls {
		t.Fatal("unexpected additional request")
	}
}

func TestResumeFallbacks(t *testing.T) {
	for _, caseData := range []struct {
		name, prefix string
		status       int
		body, span   string
		fullRetries  int
	}{
		{"server ignores Range", "a", 200, "abc", "", 0},
		{"damaged prefix", "x", 206, "bc", "bytes 1-2/3", 1},
		{"wrong range", "a", 206, "bc", "bytes 0-1/3", 1},
		{"range no longer valid", "a", 416, "", "", 1},
		{"complete after forced exit", "abc", 0, "", "", 0},
		{"corrupt complete partial", "xxx", 0, "", "", 1},
	} {
		t.Run(caseData.name, func(t *testing.T) {
			owned := sample()
			cache, work := t.TempDir(), t.TempDir()
			partial := filepath.Join(cache, ".rmx-part-"+owned.SHA256+"-old")
			if err := os.WriteFile(partial, []byte(caseData.prefix), 0600); err != nil {
				t.Fatal(err)
			}
			calls := 0
			useTransport(t, func(r *http.Request) (*http.Response, error) {
				if r.Header.Get("Accept-Encoding") != "identity" {
					t.Error("unexpected content encoding")
				}
				if r.Header.Get("Range") == "" {
					calls++
					return response(200, "abc", ""), nil
				}
				if r.Header.Get("Range") != "bytes=1-" {
					t.Fatal(r.Header.Get("Range"))
				}
				return response(caseData.status, caseData.body, caseData.span), nil
			})
			if err := owned.fetch("file", cache, work, false); err != nil {
				t.Fatal(err)
			}
			items, err := os.ReadDir(cache)
			if err != nil || len(items) != 1 || items[0].Name() != "file" || calls != caseData.fullRetries {
				t.Fatalf("unexpected cache %v full requests %d err %v", items, calls, err)
			}
			data, err := os.ReadFile(filepath.Join(cache, "file"))
			if err != nil || string(data) != "abc" {
				t.Fatal("corrupt cache")
			}
		})
	}
}

func TestRejectInvalidTransfer(t *testing.T) {
	for _, r := range []*http.Response{
		response(200, "abcd", ""), response(200, "xyz", ""), response(206, "abc", "bytes 0-2/3"),
		response(404, "abc", ""), response(400, "", ""),
	} {
		cache, work := t.TempDir(), t.TempDir()
		calls := 0
		useTransport(t, func(req *http.Request) (*http.Response, error) { calls++; return r, nil })
		if err := sample().fetch("file", cache, work, false); err == nil || calls != 1 {
			t.Fatalf("invalid status %d or body accepted or retried, calls=%d", r.StatusCode, calls)
		}
		if _, err := os.Stat(filepath.Join(work, "verified", "file")); !os.IsNotExist(err) {
			t.Fatal("invalid data in assembler inputs")
		}
		items, err := os.ReadDir(cache)
		if err != nil || len(items) != 0 {
			t.Fatalf("invalid cache %v %v", items, err)
		}
	}
}

func TestRetryProgress(t *testing.T) {
	state := bytes.Buffer{}
	s := &setupProgress{out: &state, files: 2, total: 6}
	cache := t.TempDir()
	calls := 0
	useTransport(t, func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			return response(200, "a", ""), nil
		}
		if calls > 2 || r.Header.Get("Range") != "bytes=1-" {
			t.Fatal("expected a single ranged retry")
		}
		return response(206, "bc", "bytes 1-2/3"), nil
	})
	for _, offline := range []bool{false, true} {
		if err := sample().fetchWith(context.Background(), "file", cache, t.TempDir(), offline, s); err != nil {
			t.Fatal(err)
		}
		s.complete(3)
	}
	if s.received != 3 || s.verified != 6 || calls != 2 || !strings.Contains(state.String(), "2/2 files (100%)") {
		t.Fatal("cache read and transferred bytes must be distinct", state.String())
	}
}

func TestFailureCancelsOtherTransfers(t *testing.T) {
	specs := map[string]pin{"python.tar.gz": sample(), "second": {URL: "https://github.com/example/second", Size: 3, SHA256: sample().SHA256}}
	kit, cache, work := t.TempDir(), t.TempDir(), t.TempDir()
	pins, err := json.Marshal(specs)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(kit, "downloads.json"), pins, 0600); err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	waiting := make(chan struct{})
	useTransport(t, func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/example/second" {
			close(started)
			<-r.Context().Done()
			close(waiting)
			return nil, r.Context().Err()
		}
		select {
		case <-started:
			return response(403, "", ""), nil
		case <-r.Context().Done():
			return nil, r.Context().Err()
		}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := download(ctx, kit, cache, work, false); err == nil || !strings.Contains(err.Error(), "HTTP 403") || ctx.Err() != nil {
		t.Fatalf("did not cancel sibling immediately: %v", err)
	}
	select {
	case <-waiting:
	default:
		t.Fatal("sibling never stopped")
	}
	items, err := os.ReadDir(cache)
	if err != nil || len(items) != 0 {
		t.Fatalf("empty temporary files left %v %v", items, err)
	}
}

func TestSpaceAdvice(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Новый диск")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := requireSpace(dir, "--cache", 1); err != nil {
		t.Fatal(err)
	}
	if err := requireSpace(dir, "--cache", ^uint64(0)); err == nil || !strings.Contains(err.Error(), "--cache") || !strings.Contains(err.Error(), "5 GiB") {
		t.Fatal(err)
	}
}
