// SPDX-License-Identifier: MIT
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func profileCaller(t *testing.T, folder string) func(string, string, int) courseSnapshot {
	return profileWindow(t, folder, false)
}

func profileWindow(t *testing.T, folder string, conditional bool) func(string, string, int) courseSnapshot {
	t.Helper()
	desktop, err := newDesktop("127.0.0.1:18221")
	if err != nil {
		t.Fatal(err)
	}
	desktop.profile.dir = folder
	tag := ""
	return func(action, content string, expected int) courseSnapshot {
		t.Helper()
		req := httptest.NewRequest("POST", desktop.origin+desktop.prefix+"profile/"+action, bytes.NewBufferString(content))
		req.Header.Set("Origin", desktop.origin)
		req.Header.Set("X-RMX-Reader", "1")
		if conditional && tag != "" && (action == "save" || action == "forget") {
			req.Header.Set("If-Match", tag)
		}
		response := httptest.NewRecorder()
		desktop.ServeHTTP(response, req)
		if response.Code != expected || response.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("expected %d, got %d", expected, response.Code)
		}
		var snapshot courseSnapshot
		if expected == 200 {
			tag = response.Header().Get("ETag")
			if conditional && tag == "" {
				t.Fatal("missing course identity")
			}
			if err := json.Unmarshal(response.Body.Bytes(), &snapshot); err != nil {
				t.Fatal(err)
			}
		}
		return snapshot
	}
}

func TestRecreatedCourse(t *testing.T) {
	dir := t.TempDir()
	owner := profileWindow(t, dir, true)
	prior := profileWindow(t, dir, true)
	owner("save", lessonDoc(t, 0), 200)
	old := prior("open", "", 200)
	owner("forget", "1", 200)
	replacement := strings.Replace(lessonDoc(t, 0), "[6,75,0]", "[8,75,0]", 1)
	current := owner("save", replacement, 200)
	if old.Revision != current.Revision || old.Progress.Inputs[0] == current.Progress.Inputs[0] {
		t.Fatal("expected distinct courses at one revision")
	}
	prior("save", lessonDoc(t, old.Revision), 412)
	prior("forget", "1", 412)
	restored := prior("open", "", 200)
	if restored.Progress.Inputs[0] != 8 {
		t.Fatal("a stale writer changed the new course")
	}
	prior("save", lessonDoc(t, restored.Revision), 200)
	// The earlier revision-only contract is still accepted.
	profileCaller(t, dir)("forget", "2", 200)
}

func lessonDoc(t *testing.T, revision count) string {
	t.Helper()
	value := courseSnapshot{revision, &courseNumbers{"rmx.playground/1", "receipt", 1, []count{0}, make([]count, 18), []count{6, 75, 0}}}
	value.Progress.Attempts[0] = 1
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestCourseOptInAndRestart(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "профиль")
	call := profileCaller(t, dir)
	if call("open", "", 200).Progress != nil {
		t.Fatal("unexpected course")
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatal("read created a profile")
	}
	first := call("save", lessonDoc(t, 0), 200)
	if first.Revision != 1 || first.Progress.Inputs[0] != 6 {
		t.Fatal("wrong response")
	}
	second := profileCaller(t, dir)
	if state := second("open", "", 200); state.Revision != 1 || state.Progress.Exercise != 1 {
		t.Fatal("restart lost progress")
	}
	second("save", lessonDoc(t, 1), 200)
	call("save", lessonDoc(t, 1), 409)
	call("forget", "1", 409)
	if s := second("open", "", 200); s.Revision != 2 {
		t.Fatal("conflict replaced progress")
	}
	second("forget", "2", 200)
	if call("open", "", 200).Progress != nil {
		t.Fatal("reset left progress behind")
	}
	list, err := os.ReadDir(dir)
	if err != nil || len(list) > 0 {
		t.Fatal("temporary files left behind")
	}
}

func TestProfileWriterInterruption(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Practice 🎫")
	call := profileCaller(t, dir)
	first := call("save", lessonDoc(t, 0), 200)
	name := filepath.Join(dir, "progress-v1.json")
	lock := name + ".lock"
	before, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	release, err := lockWriter(lock)
	if err != nil {
		t.Fatal(err)
	}
	call("save", lessonDoc(t, first.Revision), 423)
	call("forget", "1", 423)
	release()
	after, err := os.ReadFile(name)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("a busy writer must not change the stored course")
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	child := exec.Command(exe, "--test-interrupted-course")
	child.Dir = dir
	if err := child.Run(); err != nil {
		t.Fatal(err)
	}
	second := profileCaller(t, dir)
	if state := second("open", "", 200); state.Revision != 1 {
		t.Fatal("interrupted writer changed a committed revision")
	}
	if state := second("save", lessonDoc(t, first.Revision), 200); state.Revision != 2 {
		t.Fatal("a terminated writer blocked the next save")
	}
	second("forget", "2", 200)
	if entries, err := os.ReadDir(dir); err != nil || len(entries) > 0 {
		t.Fatal("the profile should now be empty")
	}
}

func TestProfilePreservesUnknownMarker(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "progress-v1.json.lock")
	if err := os.WriteFile(marker, []byte("other writer"), 0600); err != nil {
		t.Fatal(err)
	}
	profileCaller(t, dir)("save", lessonDoc(t, 0), 423)
	got, err := os.ReadFile(marker)
	if err != nil || string(got) != "other writer" {
		t.Fatal("an unknown marker was changed")
	}
}

func TestProfileCannotWrite(t *testing.T) {
	dir := t.TempDir()
	block := filepath.Join(dir, "occupied")
	if err := os.WriteFile(block, []byte("preserve"), 0600); err != nil {
		t.Fatal(err)
	}
	call := profileCaller(t, block)
	call("save", lessonDoc(t, 0), 503)
	got, err := os.ReadFile(block)
	if err != nil || string(got) != "preserve" {
		t.Fatal("a failed write changed an existing file")
	}
}

func TestReadOnlyProfile(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("requires unprivileged POSIX directory permissions")
	}
	dir := t.TempDir()
	call := profileCaller(t, dir)
	first := call("save", lessonDoc(t, 0), 200)
	name := filepath.Join(dir, "progress-v1.json")
	before, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0500); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(dir, 0700)
	call("save", lessonDoc(t, first.Revision), 503)
	call("forget", "1", 503)
	after, err := os.ReadFile(name)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("read-only profile was changed")
	}
	if current := profileCaller(t, dir)("open", "", 200); current.Revision != first.Revision {
		t.Fatal("read-only profile could not be reopened")
	}
}

func TestLanguagePreference(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Reader настройка")
	request := func(value, want string, status int) {
		t.Helper()
		desktop, err := newDesktop("127.0.0.1:18321")
		if err != nil {
			t.Fatal(err)
		}
		desktop.profile.dir = dir
		req := httptest.NewRequest("POST", desktop.origin+desktop.prefix+"profile/language", strings.NewReader(value))
		req.Header.Set("Origin", desktop.origin)
		req.Header.Set("X-RMX-Reader", "1")
		response := httptest.NewRecorder()
		desktop.ServeHTTP(response, req)
		if response.Code != status || status == 200 && response.Body.String() != want {
			t.Fatalf("language request returned %d, %q", response.Code, response.Body.String())
		}
	}
	request("", "en", 200)
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("first launch must not create configuration")
	}
	request("ru", "ru", 200)
	request("", "ru", 200)
	request("english", "", 503)
	request("", "ru", 200)
	request("en", "en", 200)
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 || entries[0].Name() != "language-v1.txt" {
		t.Fatal("switching languages must not enable progress storage")
	}
	dir = filepath.Join(dir, "language-v1.txt", "unavailable")
	request("ru", "", 503)
}

func TestInvalidCourseNotSaved(t *testing.T) {
	folder := t.TempDir()
	call := profileCaller(t, folder)
	sample := lessonDoc(t, 0)
	for i, bad := range []string{
		sample + "[]", strings.Repeat(" ", profileLimit) + sample, "{}",
		strings.Replace(sample, "\"exercise\":1,", "", 1),
		strings.Replace(sample, "\"revision\":0,", "", 1),
		strings.Replace(sample, "receipt", "text", 1),
		strings.Replace(sample, "[6,75,0]", "[0,75,0]", 1),
		strings.Replace(sample, "[6,75,0]", "[2,75,null]", 1),
		strings.Replace(sample, "[6,75,0]", "[6,75]", 1),
		strings.Replace(sample, "[0]", "[0,0]", 1),
		strings.Replace(sample, "[0]", "[18]", 1),
		strings.Replace(sample, "[0]", "[true]", 1),
		strings.Replace(sample, "[0]", "[0.1]", 1),
		strings.Replace(sample, "[1,0,", "[10000,0,", 1),
		strings.Replace(sample, "[1,0,", "[0,", 1),
		strings.Replace(sample, "{", "{\"answer\":\"380\",", 1),
	} {
		t.Run(fmt.Sprint(i), func(t *testing.T) { call("save", bad, 422) })
	}
	call("open", "1", 422)
	call("forget", "", 422)
	call("other", "", 404)
	if call("open", "", 200).Progress != nil {
		t.Fatal("invalid payload persisted")
	}
}

func TestUnreadableCourseIsPreserved(t *testing.T) {
	folder := t.TempDir()
	name := filepath.Join(folder, "progress-v1.json")
	if err := os.WriteFile(name, []byte("unknown profile"), 0600); err != nil {
		t.Fatal(err)
	}
	call := profileCaller(t, folder)
	call("open", "", 503)
	call("save", lessonDoc(t, 0), 503)
	if raw, err := os.ReadFile(name); err != nil || string(raw) != "unknown profile" {
		t.Fatal("existing profile was replaced")
	}
}
