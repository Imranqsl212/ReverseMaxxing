// SPDX-License-Identifier: MIT
//go:build darwin || linux

package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"syscall"
)

const writerMarker = "ReverseMaxxing Reader course writer 2\n"

// Keep the name used by older Readers. Publish a marked lock only after
// taking its process-owned flock. A killed process releases the flock. A
// newer instance can reclaim that marker without deleting a legacy lock.
func lockWriter(name string) (func(), error) {
	f, err := os.CreateTemp(filepath.Dir(name), ".reader-writer-")
	if err != nil {
		return nil, err
	}
	defer os.Remove(f.Name())
	if _, err = f.WriteString(writerMarker); err == nil {
		err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
	}
	if err == nil {
		err = os.Link(f.Name(), name)
	}
	if err != nil {
		f.Close()
		if !errors.Is(err, os.ErrExist) {
			return nil, err
		}
		// Refuse unknown files, including an older unmarked Reader lock.
		info, err := os.Lstat(name)
		if err != nil || !info.Mode().IsRegular() || info.Size() != int64(len(writerMarker)) {
			return nil, errWriterBusy
		}
		f, err = os.OpenFile(name, os.O_RDWR|syscall.O_NOFOLLOW, 0)
		if err != nil {
			return nil, errWriterBusy
		}
		if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
			f.Close()
			return nil, errWriterBusy
		}
		marker, err := io.ReadAll(io.LimitReader(f, int64(len(writerMarker)+1)))
		if err != nil || string(marker) != writerMarker {
			f.Close()
			return nil, errWriterBusy
		}
	}
	// A previous writer may have released its name between Open and Flock.
	// Check the inode both when taking ownership and when releasing it.
	owned := func() bool {
		a, errA := f.Stat()
		b, errB := os.Lstat(name)
		return errA == nil && errB == nil && os.SameFile(a, b)
	}
	if !owned() {
		f.Close()
		return nil, errWriterBusy
	}
	return func() {
		if owned() {
			os.Remove(name)
		}
		f.Close()
	}, nil
}

// The terminal already displays fallback instructions on these hosts.
func showStartupHint(string) {}
