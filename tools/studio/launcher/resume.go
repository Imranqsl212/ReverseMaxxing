// SPDX-License-Identifier: MIT
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Network traffic and verified input are different quantities. A retry can
// receive extra bytes, while a cache hit needs no network traffic at all.
type setupProgress struct {
	mu                        sync.Mutex
	out                       io.Writer
	total, verified, received int64
	files, done               int
	last                      time.Time
}

func (s *setupProgress) report() {
	s.last = time.Now()
	fmt.Fprintf(s.out, "Verified %d/%d files (%d%%) · received %.1f MiB from network\n",
		s.done, s.files, 100*s.verified/s.total, float64(s.received)/(1<<20))
}

func (s *setupProgress) Write(b []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.received += int64(len(b))
	if time.Since(s.last) >= time.Second {
		s.report()
	}
	return len(b), nil
}

func (s *setupProgress) complete(size int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.verified += size
	s.done++
	if s.done == s.files || s.done%10 == 0 || time.Since(s.last) >= time.Second {
		s.report()
	}
}

// Keep incomplete transfers in their own namespace. A fresh exclusive file
// per process also avoids writing through any old link or partial download.
func (p pin) resumeFile(cache string) (*os.File, error) {
	prefix := ".rmx-part-" + p.SHA256 + "-"
	entries, err := os.ReadDir(cache)
	if err != nil {
		return nil, err
	}
	var previous string
	var size int64
	for _, entry := range entries {
		if !strings.HasPrefix(entry.Name(), prefix) || !entry.Type().IsRegular() {
			continue
		}
		if info, err := entry.Info(); err == nil && info.Size() > size && info.Size() <= p.Size {
			previous, size = filepath.Join(cache, entry.Name()), info.Size()
		}
	}
	part, err := os.CreateTemp(cache, prefix)
	if err != nil || previous == "" {
		return part, err
	}
	// Only copy an untrusted prefix. Its size and SHA-256 are checked again
	// over the entire private copy before anything can reach the assembler.
	src, err := os.Open(previous)
	if err == nil {
		_, err = io.CopyN(part, src, size)
		src.Close()
		if err == nil {
			_ = os.Remove(previous)
		}
	}
	if err != nil && !os.IsNotExist(err) {
		part.Close()
		os.Remove(part.Name())
		return nil, err
	}
	return part, nil
}

func restartFile(part *os.File) error {
	if err := part.Truncate(0); err != nil {
		return err
	}
	_, err := part.Seek(0, io.SeekStart)
	return err
}

// The caller retries once for interrupted transfers and transient HTTP errors.
// An ignored Range is a full replacement. Never concatenate a full response.
func (p pin) receive(ctx context.Context, name string, part *os.File, offset int64, progress io.Writer) (bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.URL, nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Accept-Encoding", "identity")
	if offset != 0 {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-", offset))
		fmt.Fprintf(os.Stderr, "Resuming %s at byte %d of %d\n", name, offset, p.Size)
	}
	response, err := client.Do(req)
	if ctx.Err() != nil {
		if response != nil {
			response.Body.Close()
		}
		return false, ctx.Err()
	}
	if err != nil {
		return true, fmt.Errorf("download failed for %s", name)
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusOK:
		if offset != 0 {
			if err := restartFile(part); err != nil {
				return false, err
			}
			offset = 0
		}
	case http.StatusPartialContent:
		expected := fmt.Sprintf("bytes %d-%d/%d", offset, p.Size-1, p.Size)
		if offset == 0 || response.Header.Get("Content-Range") != expected {
			if err := restartFile(part); err != nil {
				return false, err
			}
			return offset != 0, fmt.Errorf("unexpected byte range for %s", name)
		}
	case http.StatusRequestedRangeNotSatisfiable:
		if err := restartFile(part); err != nil {
			return false, err
		}
		return offset != 0, fmt.Errorf("server rejected range for %s", name)
	default:
		return response.StatusCode >= 500 && response.Header.Get("Retry-After") == "",
			fmt.Errorf("%s: HTTP %d", name, response.StatusCode)
	}
	if response.ContentLength > p.Size-offset {
		return false, fmt.Errorf("oversized response for %s", name)
	}
	src := io.LimitReader(response.Body, p.Size-offset+1)
	n, err := io.Copy(part, io.TeeReader(src, progress))
	if offset+n > p.Size {
		if err := restartFile(part); err != nil {
			return false, err
		}
		return false, fmt.Errorf("oversized response for %s", name)
	}
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	var writeErr *os.PathError
	if errors.As(err, &writeErr) {
		return false, writeErr
	}
	if err != nil || offset+n < p.Size {
		return true, fmt.Errorf("interrupted download for %s", name)
	}
	return false, nil
}

func (p pin) fetchWith(ctx context.Context, name, cache, work string, offline bool, progress io.Writer) error {
	if !p.valid(name) {
		return fmt.Errorf("invalid download record %s", name)
	}
	cached, dest := filepath.Join(cache, name), filepath.Join(work, "verified", name)
	info, err := os.Lstat(cached)
	if err == nil {
		if !info.Mode().IsRegular() {
			return fmt.Errorf("not a regular cache file %s", name)
		}
		f, err := os.Open(cached)
		if err != nil {
			return err
		}
		defer f.Close()
		if err := p.copyTo(dest, f); err != nil {
			return fmt.Errorf("cannot verify cached %s. Retry with --cache pointing to a new folder: %w", name, err)
		}
		return nil
	}
	if !os.IsNotExist(err) {
		return err
	}
	if offline {
		return fmt.Errorf("%s missing from offline cache. Check --cache or rerun setup online: %w", name, err)
	}

	part, err := p.resumeFile(cache)
	if err != nil {
		return err
	}
	keep := true
	defer func() {
		info, _ := part.Stat()
		part.Close()
		if !keep || info != nil && info.Size() == 0 {
			_ = os.Remove(part.Name())
		}
	}()
	for attempt := 0; attempt < 2; attempt++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		offset, err := part.Seek(0, io.SeekEnd)
		if err != nil {
			return err
		}
		if offset < p.Size {
			retry, err := p.receive(ctx, name, part, offset, progress)
			if err != nil {
				if !retry || attempt != 0 {
					return err
				}
				fmt.Fprintf(os.Stderr, "%v. Retrying once.\n", err)
				if current, _ := part.Stat(); current != nil && current.Size() <= offset {
					select {
					case <-ctx.Done():
						return ctx.Err()
					case <-time.After(time.Second):
					}
				}
				continue
			}
		}
		if _, err := part.Seek(0, io.SeekStart); err != nil {
			return err
		}
		if err := p.copyTo(dest, part); err != nil {
			if !errors.Is(err, errIntegrity) {
				return err
			}
			keep = false
			if offset == 0 || attempt != 0 {
				return err
			}
			fmt.Fprintf(os.Stderr, "%v. Retrying without the partial file.\n", err)
			if err := restartFile(part); err != nil {
				return err
			}
			keep = true
			continue
		}
		// Publish only after checking the entire file. Link never replaces a
		// cached file another concurrent setup may have finished first.
		keep = false
		if err := os.Link(part.Name(), cached); err != nil && !os.IsExist(err) {
			fmt.Fprintf(os.Stderr, "Could not save %s to the download cache: %v\n", name, err)
		}
		return nil
	}
	return errors.New("download attempts exhausted")
}
