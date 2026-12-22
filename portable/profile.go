// SPDX-License-Identifier: MIT
package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
)

// The optional course profile is deliberately separate from files and projects.
// Its only persisted information is a bounded set of lesson IDs and numbers.
const profileLimit = 4096
const maxRevision = 1<<53 - 1

type count uint64

func (n *count) UnmarshalJSON(raw []byte) error {
	v, err := strconv.ParseUint(string(raw), 10, 53)
	if err == nil {
		*n = count(v)
	}
	return err
}

type courseNumbers struct {
	Format    string  `json:"format"`
	Lesson    string  `json:"lesson"`
	Exercise  count   `json:"exercise"`
	Completed []count `json:"completed"`
	Attempts  []count `json:"attempts"`
	Inputs    []count `json:"inputs"`
}

type courseSnapshot struct {
	Revision count          `json:"revision"`
	Progress *courseNumbers `json:"progress"`
}

type courseProfile struct {
	mu  sync.Mutex
	dir string // overridden only by tests with an empty temporary directory
}

var lessonBounds = map[string][][2]count{
	"receipt": {{1, 9}, {1, 999}, {0, 99}},
	"branch":  {{1, 9}, {2, 9}, {20, 999}},
	"types":   {{1, 99}, {0, 99}},
	"calls":   {{1, 9}, {0, 9}, {50, 999}},
	"loop":    {{0, 9}, {0, 9}, {0, 9}, {0, 9}},
	"format":  {{1, 99}, {1, 99}, {0, 23}, {0, 59}},
}

func (p *courseNumbers) valid() bool {
	if p == nil || p.Format != "rmx.playground/1" || p.Exercise > 2 || p.Completed == nil ||
		p.Inputs == nil || len(p.Attempts) != 18 || len(p.Completed) > 18 {
		return false
	}
	bounds, ok := lessonBounds[p.Lesson]
	if !ok || (len(p.Inputs) != 0 && len(p.Inputs) != len(bounds)) {
		return false
	}
	for i, value := range p.Inputs {
		if value < bounds[i][0] || value > bounds[i][1] {
			return false
		}
	}
	var seen [18]bool
	for _, value := range p.Completed {
		if value >= 18 || seen[value] {
			return false
		}
		seen[value] = true
	}
	for _, value := range p.Attempts {
		if value > 9999 {
			return false
		}
	}
	return true
}

var errProfile = errors.New("invalid course progress")
var errRevision = errors.New("newer course progress exists")
var errReplaced = errors.New("stored course was replaced")
var errWriterBusy = errors.New("course writer busy")

// Opting out removes the whole record, so the next course can have the
// same revision as an older one. Also compare the last observed contents.
// No extra version identifier is stored on disk or in a lesson export.
func courseTag(state courseSnapshot) string {
	data, _ := json.Marshal(state) // fixed schema of numbers, strings and arrays
	return fmt.Sprintf("\"%x\"", sha256.Sum256(data))
}

func readCourse(src io.Reader) (courseSnapshot, error) {
	data, err := io.ReadAll(io.LimitReader(src, profileLimit+1))
	if err != nil || len(data) > profileLimit || !json.Valid(data) {
		return courseSnapshot{}, errProfile
	}
	// Zero is a valid exercise index and initial revision. Reject missing
	// fields explicitly instead of treating a broken document as lesson one.
	var fields struct {
		Revision *count `json:"revision"`
		Progress struct {
			Exercise *count `json:"exercise"`
		} `json:"progress"`
	}
	if json.Unmarshal(data, &fields) != nil || fields.Revision == nil || fields.Progress.Exercise == nil {
		return courseSnapshot{}, errProfile
	}
	var value courseSnapshot
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&value) != nil || !value.Progress.valid() {
		return courseSnapshot{}, errProfile
	}
	return value, nil
}

func currentCourse(name string) (courseSnapshot, error) {
	f, err := os.Open(name)
	if errors.Is(err, os.ErrNotExist) {
		return courseSnapshot{}, nil
	}
	if err != nil {
		return courseSnapshot{}, err
	}
	defer f.Close()
	state, err := readCourse(f)
	if err != nil || state.Revision == 0 {
		return courseSnapshot{}, errProfile
	}
	return state, nil
}

// Readers see either the old document or a completely written replacement.
// Use an exclusive lock while comparing revisions across Reader processes.
func storeCourse(name string, change courseSnapshot, forget bool, expected string) (courseSnapshot, error) {
	dir := filepath.Dir(name)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return courseSnapshot{}, err
	}
	release, err := lockWriter(name + ".lock")
	if err != nil {
		return courseSnapshot{}, err
	}
	defer release()
	prior, err := currentCourse(name)
	if err != nil {
		return courseSnapshot{}, err
	}
	if prior.Revision != change.Revision {
		return courseSnapshot{}, errRevision
	}
	if expected != "" && expected != courseTag(prior) {
		return courseSnapshot{}, errReplaced
	}
	if forget {
		if prior.Progress != nil {
			err = os.Remove(name)
		}
		return courseSnapshot{}, err
	}
	if !change.Progress.valid() || change.Revision >= maxRevision {
		return courseSnapshot{}, errProfile
	}
	change.Revision++
	f, err := os.CreateTemp(dir, ".lesson-")
	if err != nil {
		return courseSnapshot{}, err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(change)
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(f.Name(), name)
	}
	return change, err
}

// Reader hosts bind a different loopback port on each start. A two-byte
// preference in the user config directory survives that origin change without
// persisting project information or enabling course storage.
func languageChoice(dir string, src io.Reader) (string, error) {
	request, err := io.ReadAll(io.LimitReader(src, 3))
	if err != nil {
		return "", err
	}
	name := filepath.Join(dir, "language-v1.txt")
	if len(request) == 0 {
		f, err := os.Open(name)
		if errors.Is(err, os.ErrNotExist) {
			return "en", nil
		}
		if err != nil {
			return "", err
		}
		defer f.Close()
		value, err := io.ReadAll(io.LimitReader(f, 3))
		if err != nil || string(value) != "ru" && string(value) != "en" {
			return "", errProfile
		}
		return string(value), nil
	}
	value := string(request)
	if value != "en" && value != "ru" {
		return "", errProfile
	}
	if err = os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	f, err := os.CreateTemp(dir, ".language-")
	if err != nil {
		return "", err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(request); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(f.Name(), name)
	}
	return value, err
}

func (p *courseProfile) serve(w http.ResponseWriter, r *http.Request, action string) {
	var change courseSnapshot
	switch action {
	case "language":
		// Read or save this preference separately from personal progress.
	case "open":
		if r.ContentLength != 0 {
			http.Error(w, "Ожидался запрос без данных.", 422)
			return
		}
	case "save":
		value, err := readCourse(r.Body)
		if err != nil {
			http.Error(w, "Проверьте данные урока.", 422)
			return
		}
		change = value
	case "forget":
		raw, err := io.ReadAll(io.LimitReader(r.Body, 32))
		if err != nil || json.Unmarshal(raw, &change.Revision) != nil || change.Revision == 0 {
			http.Error(w, "Укажите текущую версию.", 422)
			return
		}
	default:
		http.NotFound(w, r)
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.dir == "" {
		root, err := os.UserConfigDir()
		if err != nil {
			http.Error(w, "Папка настроек недоступна.", 503)
			return
		}
		p.dir = filepath.Join(root, "ReverseMaxxing Reader")
	}
	if action == "language" {
		value, err := languageChoice(p.dir, r.Body)
		if err != nil {
			http.Error(w, "Display language unavailable", 503)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		io.WriteString(w, value)
		return
	}
	name := filepath.Join(p.dir, "progress-v1.json")
	var result courseSnapshot
	var err error
	if action == "open" {
		result, err = currentCourse(name)
	} else {
		result, err = storeCourse(name, change, action == "forget", r.Header.Get("If-Match"))
	}
	if errors.Is(err, errRevision) {
		http.Error(w, "Прогресс изменён в другом окне.", 409)
		return
	}
	if errors.Is(err, errReplaced) {
		http.Error(w, "Course changed. Review your progress before saving.", http.StatusPreconditionFailed)
		return
	}
	if errors.Is(err, errWriterBusy) {
		http.Error(w, "Progress is locked. Retry or export a lesson copy.", http.StatusLocked)
		return
	}
	if err != nil {
		http.Error(w, "Личный прогресс недоступен. Можно сохранить занятие в JSON.", 503)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("ETag", courseTag(result))
	json.NewEncoder(w).Encode(result)
}
