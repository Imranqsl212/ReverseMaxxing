// SPDX-License-Identifier: MIT
// The installed runtime lives alongside older versions, independently of the library.
package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

//go:embed payload.*
var assets embed.FS

type pin struct {
	URL    string
	Size   int64
	SHA256 string
}

func vendor(u *url.URL, redirect bool) bool {
	if u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return false
	}
	switch u.Host {
	case "github.com", "files.pythonhosted.org", "raw.githubusercontent.com", "registry.npmjs.org", "www.lua.org", "runno.dev":
		return true
	case "release-assets.githubusercontent.com", "objects.githubusercontent.com", "lua.org", "www.runno.dev":
		return redirect
	}
	return false
}

var client = http.Client{Timeout: 35 * time.Minute, CheckRedirect: func(req *http.Request, via []*http.Request) error {
	if len(via) > 8 || !vendor(req.URL, true) {
		return errors.New("untrusted vendor redirect")
	}
	return nil
}}

func safe(name string) bool {
	return name != "." && fs.ValidPath(name) && filepath.IsLocal(name) && !strings.ContainsAny(name, "\\:")
}
func (p pin) valid(name string) bool {
	u, err := url.Parse(p.URL)
	digest, e := hex.DecodeString(p.SHA256)
	return safe(name) && !strings.Contains(name, "/") && err == nil && vendor(u, false) && e == nil && len(digest) == 32 && p.Size > 0 && p.Size <= 600000000
}

func writeNew(dst string, src io.Reader, executable bool) error {
	mode := os.FileMode(0600)
	if executable {
		mode = 0700
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
		return err
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, src)
	return errors.Join(err, out.Close())
}

func unpack(payload []byte, kit string) error {
	z, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		return err
	}
	for _, file := range z.File {
		if file.FileInfo().IsDir() {
			continue
		}
		if !safe(file.Name) || !file.Mode().IsRegular() {
			return fmt.Errorf("invalid setup entry %q", file.Name)
		}
		reader, err := file.Open()
		if err != nil {
			return err
		}
		err = writeNew(filepath.Join(kit, file.Name), reader, file.Mode()&0111 != 0)
		reader.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

func extractRuntime(root string) error {
	f, err := os.Open(filepath.Join(root, "verified", "python.tar.gz"))
	if err != nil {
		return err
	}
	defer f.Close()
	reader, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer reader.Close()
	t := tar.NewReader(reader)
	for {
		item, err := t.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if item.Typeflag == tar.TypeDir || item.Typeflag == tar.TypeSymlink {
			continue
		}
		if !safe(item.Name) || !strings.HasPrefix(item.Name, "python/") || item.Typeflag != tar.TypeReg {
			return errors.New("unexpected interpreter archive entry")
		}
		if strings.HasPrefix(item.Name, "python/share/") {
			continue
		}
		if err = writeNew(filepath.Join(root, item.Name), t, item.Mode&0111 != 0); err != nil {
			return err
		}
	}
}

// Bound and hash the actual private copy used by the assembler, even on cache hits.
func (p pin) copyTo(dst string, source io.Reader) error {
	h := sha256.New()
	reader := &io.LimitedReader{R: source, N: p.Size + 1}
	if err := writeNew(dst, io.TeeReader(reader, h), false); err != nil {
		return err
	}
	if reader.N != 1 || hex.EncodeToString(h.Sum(nil)) != p.SHA256 {
		return fmt.Errorf("size or SHA-256 mismatch for %s", filepath.Base(dst))
	}
	return nil
}

func (p pin) fetch(name, cache, work string, offline bool) error {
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
		return p.copyTo(dest, f)
	}
	if !os.IsNotExist(err) || offline {
		return err
	}
	response, err := client.Get(p.URL)
	if err != nil {
		return fmt.Errorf("download failed for %s", name)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: HTTP %d", name, response.StatusCode)
	}
	if err = p.copyTo(dest, response.Body); err != nil {
		return err
	}
	// Cache on a best-effort basis. An interrupted copy must never poison a later run.
	if f, err := os.Open(dest); err == nil {
		defer f.Close()
		if tmp, err := os.MkdirTemp(cache, ".part-"); err == nil {
			defer os.RemoveAll(tmp)
			part := filepath.Join(tmp, name)
			if writeNew(part, f, false) == nil {
				_ = os.Link(part, cached)
			}
		}
	}
	return nil
}

func download(kit, cache, work string, offline bool) error {
	data, err := os.ReadFile(filepath.Join(kit, "downloads.json"))
	if err != nil {
		return err
	}
	specs := map[string]pin{}
	if err = json.Unmarshal(data, &specs); err != nil {
		return err
	}
	if _, ok := specs["python.tar.gz"]; !ok {
		return errors.New("missing interpreter")
	}
	names := make([]string, 0, len(specs))
	for name := range specs {
		names = append(names, name)
	}
	sort.Slice(names, func(i, j int) bool { return specs[names[i]].Size > specs[names[j]].Size })
	var group sync.WaitGroup
	var mu sync.Mutex
	var failure error
	started, done := 0, 0
	for i := 0; i < 4; i++ {
		group.Add(1)
		go func() {
			defer group.Done()
			for {
				mu.Lock()
				if failure != nil || started >= len(names) {
					mu.Unlock()
					return
				}
				name := names[started]
				started++
				mu.Unlock()
				err := specs[name].fetch(name, cache, work, offline)
				mu.Lock()
				if err != nil {
					if failure == nil {
						failure = err
					}
				} else {
					done++
					if done%10 == 0 || done == len(names) {
						fmt.Fprintf(os.Stderr, "Verified %d/%d\n", done, len(names))
					}
				}
				mu.Unlock()
			}
		}()
	}
	group.Wait()
	return failure
}

func python(dir string) string {
	if runtime.GOOS == "windows" {
		return filepath.Join(dir, "python", "python.exe")
	}
	return filepath.Join(dir, "python", "bin", "python3.12")
}

func install(payload []byte, dest, cache string, offline bool) error {
	parent := filepath.Dir(dest)
	if err := os.MkdirAll(parent, 0700); err != nil {
		return err
	}
	if err := os.MkdirAll(cache, 0700); err != nil {
		return err
	}
	work, err := os.MkdirTemp(parent, ".setup-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(work)
	kit := filepath.Join(work, "kit")
	if err = unpack(payload, kit); err != nil {
		return err
	}
	if err = download(kit, cache, work, offline); err != nil {
		return err
	}
	if err = extractRuntime(work); err != nil {
		return err
	}
	cmd := exec.Command(python(work), "-IB", "-X", "utf8", filepath.Join(kit, "assemble.py"))
	cmd.Dir = work
	locale := "C.UTF-8"
	if runtime.GOOS == "darwin" {
		locale = "en_US.UTF-8"
	}
	cmd.Env = []string{"HOME=" + work, "TMPDIR=" + work, "TMP=" + work, "TEMP=" + work, "SOURCE_DATE_EPOCH=1704067200", "TZ=UTC", "LC_ALL=" + locale}
	if runtime.GOOS == "windows" {
		sys := os.Getenv("SystemRoot")
		cmd.Env = append(cmd.Env, "SystemRoot="+sys, "PATH="+filepath.Join(sys, "System32"), "USERPROFILE="+work)
	} else {
		cmd.Env = append(cmd.Env, "PATH=/usr/bin:/bin:/usr/sbin:/sbin")
	}
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	if err = cmd.Run(); err != nil {
		return fmt.Errorf("assembling Studio: %w", err)
	}
	// Reserve a new version. An existing or incomplete directory is always kept.
	if err = os.Mkdir(dest, 0700); err != nil {
		return err
	}
	return os.Rename(filepath.Join(work, "ReverseMaxxing.app"), filepath.Join(dest, "ReverseMaxxing.app"))
}

func run() error {
	root := flag.String("install-root", "", "parent directory for versioned installations")
	cache := flag.String("cache", "", "vendor download cache")
	offline := flag.Bool("offline", false, "only use previously verified downloads")
	installOnly := flag.Bool("install-only", false, "prepare Studio without opening it")
	check := flag.Bool("self-check", false, "test Studio with a disposable library")
	headless := flag.Bool("headless", false, "print the one-time browser URL on Windows/Linux")
	dataDir := flag.String("data-dir", "", "library location on Windows/Linux")
	flag.Parse()
	if flag.NArg() > 0 {
		return errors.New("unexpected argument")
	}
	payload, err := assets.ReadFile("payload.zip")
	if err != nil {
		return errors.New("build the installer with tools/studio/build_next.py")
	}
	if *root == "" {
		config, err := os.UserConfigDir()
		if err != nil {
			return err
		}
		if runtime.GOOS == "windows" && os.Getenv("LOCALAPPDATA") != "" {
			config = os.Getenv("LOCALAPPDATA")
		}
		*root = filepath.Join(config, "ReverseMaxxingStudio", "runtimes")
	}
	if *cache == "" {
		dir, err := os.UserCacheDir()
		if err != nil {
			return err
		}
		*cache = filepath.Join(dir, "ReverseMaxxingStudio", runtime.GOOS+"-"+runtime.GOARCH)
	}
	base, err := filepath.Abs(*root)
	if err != nil {
		return err
	}
	dest := filepath.Join(base, fmt.Sprintf("%x", sha256.Sum256(payload))[:20])
	app := filepath.Join(dest, "ReverseMaxxing.app")
	if _, err = os.Lstat(dest); os.IsNotExist(err) {
		fmt.Fprintln(os.Stderr, "Preparing ReverseMaxxing Studio for first use. Keep this window open.")
		if runtime.GOOS == "darwin" && len(os.Args) == 1 {
			_ = exec.Command("/usr/bin/osascript", "-e", `display notification "Preparing Studio for first use. Downloads and verification may take several minutes." with title "ReverseMaxxing"`).Run()
		}
		if err = install(payload, dest, *cache, *offline); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	resources := filepath.Join(app, "Contents", "Resources")
	bin := python(resources)
	args := []string{"-IB", "-X", "utf8", filepath.Join(resources, "desktop.py")}
	if runtime.GOOS == "darwin" {
		bin = filepath.Join(app, "Contents", "MacOS", "ReverseMaxxing")
		args = nil
		if *headless || *dataDir != "" {
			return errors.New("use Studio's native library dialog on macOS")
		}
	} else {
		if *headless {
			args = append(args, "--headless")
		}
		if *dataDir != "" {
			args = append(args, "--data-dir", *dataDir)
		}
	}
	if stat, err := os.Lstat(bin); err != nil || !stat.Mode().IsRegular() {
		return fmt.Errorf("incomplete installation, kept %s", dest)
	}
	if *installOnly {
		fmt.Println(app)
		return nil
	}
	if *check {
		args = append(args, "--self-check")
	}
	if runtime.GOOS == "darwin" && !*check {
		return exec.Command("/usr/bin/open", app).Run()
	}
	cmd := exec.Command(bin, args...)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	return cmd.Run()
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "Studio:", err)
		if len(os.Args) == 1 {
			switch runtime.GOOS {
			case "darwin":
				_ = exec.Command("/usr/bin/osascript", "-e", "on run argv", "-e", `display alert "ReverseMaxxing Studio" message (item 1 of argv) as critical`, "-e", "end run", err.Error()).Run()
			case "windows":
				fmt.Fprintln(os.Stderr, "Press Enter to close.")
				_, _ = fmt.Scanln()
			case "linux":
				_ = exec.Command("zenity", "--error", "--title=ReverseMaxxing Studio", "--text="+err.Error(), "--no-markup").Run()
			}
		}
		os.Exit(1)
	}
}
