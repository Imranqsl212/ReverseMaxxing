// SPDX-License-Identifier: MIT
package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func sample() pin {
	return pin{"https://github.com/example/archive", 3, fmt.Sprintf("%x", sha256.Sum256([]byte("abc")))}
}
func TestPin(t *testing.T) {
	for _, name := range []string{".", "..", "/x", "a/../c", "x:y", "x\\y", "a/b"} {
		if sample().valid(name) {
			t.Fatal(name)
		}
	}
	for _, url := range []string{"http://github.com", "https://github.com.e.invalid", "https://user@github.com", "https://github.com:443"} {
		p := sample()
		p.URL = url
		if p.valid("ok") {
			t.Fatal(url)
		}
	}
}
func TestOfflineIntegrity(t *testing.T) {
	for _, s := range []string{"", "abc", "ab", "abd", "abcd"} {
		dir := t.TempDir()
		if s != "" {
			if err := os.WriteFile(filepath.Join(dir, "file"), []byte(s), 0600); err != nil {
				t.Fatal(err)
			}
		}
		err := sample().fetch("file", dir, dir, true)
		if (err == nil) != (s == "abc") {
			t.Fatal(s, err)
		}
	}
}
func TestUnpack(t *testing.T) {
	for _, name := range []string{"../escape", "/absolute", "foo\\bar", "core/app"} {
		var data bytes.Buffer
		z := zip.NewWriter(&data)
		f, err := z.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		fmt.Fprint(f, "ok")
		if err = z.Close(); err != nil {
			t.Fatal(err)
		}
		dir := t.TempDir()
		err = unpack(data.Bytes(), dir)
		if (err == nil) != (name == "core/app") {
			t.Fatal(name, err)
		}
		if unpack(data.Bytes(), dir) == nil {
			t.Fatal("overwrote a file")
		}
	}
}
func TestNoReplacement(t *testing.T) {
	root := t.TempDir()
	dest := filepath.Join(root, "previous")
	if err := os.WriteFile(dest, []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := install([]byte("broken"), dest, root, true); err == nil {
		t.Fatal("broken payload accepted")
	}
	b, err := os.ReadFile(dest)
	if err != nil || string(b) != "old" {
		t.Fatal("existing version changed")
	}
}

func (p pin) fetch(name, cache, work string, offline bool) error {
	return p.fetchWith(context.Background(), name, cache, work, offline, io.Discard)
}
