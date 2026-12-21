// SPDX-License-Identifier: MIT
package main

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"
)

// Windows closes the exclusive handle even after an interrupted write. Set
// DELETE_ON_CLOSE only for a brand-new empty marker, never for a user file.
func lockWriter(name string) (func(), error) {
	const deleteOnClose = 0x04000000 // FILE_FLAG_DELETE_ON_CLOSE
	const deleteAccess = 0x00010000  // DELETE
	path, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return nil, err
	}
	handle, err := syscall.CreateFile(path, syscall.GENERIC_WRITE|deleteAccess, 0, nil,
		syscall.CREATE_NEW, syscall.FILE_ATTRIBUTE_NORMAL|deleteOnClose, 0)
	if err != nil {
		if errors.Is(err, os.ErrExist) || errors.Is(err, syscall.Errno(32)) { // ERROR_SHARING_VIOLATION
			return nil, errWriterBusy
		}
		return nil, err
	}
	return func() { syscall.CloseHandle(handle) }, nil
}

// A GUI launch has no console. Make the local fallback instructions visible
// when none of the installed browsers can open the session.
func showStartupHint(message string) {
	root := os.Getenv("SystemRoot")
	if !filepath.IsAbs(root) {
		return
	}
	proc := syscall.NewLazyDLL(filepath.Join(root, "System32", "user32.dll")).NewProc("MessageBoxW")
	text, err := syscall.UTF16PtrFromString(message)
	if err != nil || proc.Find() != nil {
		return
	}
	title, _ := syscall.UTF16PtrFromString("ReverseMaxxing Reader")
	const warning = 0x30 // MB_ICONWARNING
	proc.Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), warning)
}
