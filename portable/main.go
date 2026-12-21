// ReverseMaxxing Reader is a local desktop host for the portable workspace.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
)

//go:embed web
var assets embed.FS

const version = "2.0.0 RC 2 · build 21"
const maxFile = 128 << 20
const idle = 5 * time.Minute

var content = map[string]string{
	"":                   "text/html; charset=utf-8",
	"reader.js":          "text/javascript; charset=utf-8",
	"build-review.js":    "text/javascript; charset=utf-8",
	"review-dialog.js":   "text/javascript; charset=utf-8",
	"language.js":        "text/javascript; charset=utf-8",
	"history.js":         "text/javascript; charset=utf-8",
	"course.js":          "text/javascript; charset=utf-8",
	"lab.js":             "text/javascript; charset=utf-8",
	"lab.css":            "text/css; charset=utf-8",
	"lesson-worker.js":   "text/javascript; charset=utf-8",
	"lessons.js":         "text/javascript; charset=utf-8",
	"worksheet.js":       "text/javascript; charset=utf-8",
	"playground.js":      "text/javascript; charset=utf-8",
	"playground.css":     "text/css; charset=utf-8",
	"playground-lab.js":  "text/javascript; charset=utf-8",
	"playground-lab.css": "text/css; charset=utf-8",
	"project.js":         "text/javascript; charset=utf-8",
	"reader.css":         "text/css; charset=utf-8",
	"demo.html":          "text/html; charset=utf-8",
	"mark.svg":           "image/svg+xml",
	"inter.woff2":        "font/woff2",
	"mono.woff2":         "font/woff2",
}

type desktop struct {
	origin, prefix string
	last           atomic.Int64
	busy           chan struct{}
	shutdown       chan struct{}
	parse          func(context.Context, io.Reader) ([]byte, error)
	profile        courseProfile
}

func newDesktop(address string) (*desktop, error) {
	var buf [24]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return nil, err
	}
	d := &desktop{
		origin:   "http://" + address,
		prefix:   "/" + hex.EncodeToString(buf[:]) + "/",
		busy:     make(chan struct{}, 1),
		shutdown: make(chan struct{}, 1),
		parse:    inWorker,
	}
	d.touch()
	return d, nil
}

func (d *desktop) touch() { d.last.Store(time.Now().Unix()) }

func (d *desktop) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	if "http://"+r.Host != d.origin || !strings.HasPrefix(r.URL.Path, d.prefix) ||
		(r.Header.Get("Origin") != "" && r.Header.Get("Origin") != d.origin) {
		http.NotFound(w, r)
		return
	}
	resource := strings.TrimPrefix(r.URL.Path, d.prefix)
	if r.Method == http.MethodGet {
		t, ok := content[resource]
		if !ok {
			http.NotFound(w, r)
			return
		}
		if resource == "" {
			resource = "index.html"
		}
		data, err := assets.ReadFile("web/" + resource)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		if resource == "index.html" {
			// Clearing the private address when the app exits must not reload
			// styles or ask a stopped service for the favicon. Only packaged
			// content enters the page, and the prefix is generated per launch.
			data = bytes.ReplaceAll(data, []byte(`rel="stylesheet" href="`), []byte(`rel="stylesheet" href="`+d.prefix))
			if icon, err := assets.ReadFile("web/mark.svg"); err == nil {
				src := `"data:image/svg+xml;base64,` + base64.StdEncoding.EncodeToString(icon) + `"`
				data = bytes.ReplaceAll(data, []byte(`"mark.svg"`), []byte(src))
			}
		}
		if resource == "demo.html" {
			// The embedded, self-contained demo has its own inline styles and scripts.
			w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src data: blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'")
		} else if resource == "lesson-worker.js" {
			// The worker only needs to import the packaged language interpreter.
			w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; worker-src 'none'; connect-src 'none'; base-uri 'none'")
		} else {
			w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src data:; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; frame-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
		}
		d.touch()
		w.Header().Set("Content-Type", t)
		w.Write(data)
		return
	}
	if r.Method != http.MethodPost || r.Header.Get("Origin") != d.origin ||
		r.Header.Get("X-RMX-Reader") != "1" {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	if resource == "pulse" {
		d.touch()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if resource == "end-session" && r.ContentLength == 0 {
		w.WriteHeader(http.StatusNoContent)
		select {
		case d.shutdown <- struct{}{}:
		default:
		}
		return
	}
	if strings.HasPrefix(resource, "profile/") {
		d.touch()
		d.profile.serve(w, r, strings.TrimPrefix(resource, "profile/"))
		return
	}
	if resource != "read" {
		http.NotFound(w, r)
		return
	}
	if r.ContentLength <= 0 || r.ContentLength > maxFile {
		http.Error(w, "Размер файла должен быть от 1 байта до 128 МиБ.", http.StatusRequestEntityTooLarge)
		return
	}
	select {
	case d.busy <- struct{}{}:
		defer func() { <-d.busy }()
	default:
		http.Error(w, "Дождитесь завершения чтения.", http.StatusTooManyRequests)
		return
	}
	d.touch()
	result, err := d.parse(r.Context(), http.MaxBytesReader(w, r.Body, maxFile))
	if err != nil {
		http.Error(w, "Не удалось прочитать файл. Поддерживаются PE, ELF и Mach-O одной архитектуры.", http.StatusUnprocessableEntity)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(result)
}

// Isolate the standard library file parsers from the UI and limit their lifetime.
// Start only our own executable. Input stays in pipes and is never given a path.
func inWorker(ctx context.Context, input io.Reader) ([]byte, error) {
	current, err := os.Executable()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, current, "--read-structure")
	cmd.Stdin = input
	return cmd.Output()
}

func worker() error {
	data, err := io.ReadAll(io.LimitReader(os.Stdin, maxFile+1))
	if err != nil || len(data) > maxFile {
		return errors.New("input limit")
	}
	report, err := inspect(data)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(report)
}

func launch(url string) error {
	// A URL generated by newDesktop is the only argument coming from the session.
	var options []*exec.Cmd
	if runtime.GOOS == "windows" {
		for _, dir := range []string{"ProgramFiles(x86)", "ProgramFiles", "LocalAppData"} {
			if root := os.Getenv(dir); root != "" {
				for _, app := range []string{"Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe", "BraveSoftware/Brave-Browser/Application/brave.exe"} {
					options = append(options, exec.Command(filepath.Join(root, filepath.FromSlash(app)), "--app="+url))
				}
			}
		}
		options = append(options, exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "rundll32.exe"), "url.dll,FileProtocolHandler", url))
	} else if runtime.GOOS == "darwin" {
		options = append(options, exec.Command("/usr/bin/open", url))
	} else {
		for _, browser := range []string{"chromium", "google-chrome", "google-chrome-stable", "microsoft-edge", "chromium-browser", "brave-browser"} {
			options = append(options, exec.Command(browser, "--app="+url))
		}
		options = append(options, exec.Command("xdg-open", url))
	}
	return firstBrowser(options)
}

// A missing graphical session or a broken browser wrapper can fail just
// after Start. Try the next installed browser only after a definite failure.
func firstBrowser(options []*exec.Cmd) error {
	for _, cmd := range options {
		if cmd.Start() != nil {
			continue
		}
		done := make(chan error, 1)
		go func() { done <- cmd.Wait() }()
		select {
		case err := <-done:
			if err == nil {
				return nil
			}
		case <-time.After(time.Second):
			return nil
		}
	}
	return errors.New("No browser opened. Open the address below on this computer and keep it private.\nБраузер не открылся. Откройте адрес ниже на этом компьютере. Не передавайте его другим.")
}

func serve(headless bool) error {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer listener.Close()
	d, err := newDesktop(listener.Addr().String())
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: d, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 40 * time.Second, WriteTimeout: 45 * time.Second, IdleTimeout: 50 * time.Second, MaxHeaderBytes: 8192}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
	defer cancel()
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		tick := time.NewTicker(15 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
			case <-d.shutdown:
			case <-tick.C:
				if time.Since(time.Unix(d.last.Load(), 0)) <= idle {
					continue
				}
			}
			// Flush the closing response before exiting. A bounded wait also
			// lets already-started local writes finish during normal shutdown.
			deadline, stop := context.WithTimeout(context.Background(), 3*time.Second)
			if srv.Shutdown(deadline) != nil {
				srv.Close()
			}
			stop()
			return
		}
	}()
	address := d.origin + d.prefix
	if headless {
		fmt.Println(address)
	} else {
		go func() {
			if err := launch(address); err != nil {
				fmt.Fprintln(os.Stderr, err)
				fmt.Println(address)
				showStartupHint(err.Error() + "\n\n" + address)
			}
		}()
	}
	if err = srv.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-stopped
	return nil
}

func run() error {
	headless := flag.Bool("headless", false, "print the private local address without opening a browser")
	printVersion := flag.Bool("version", false, "show Reader release and architecture")
	self := flag.Bool("self-test", false, "validate embedded files and inspect this executable locally")
	child := flag.Bool("read-structure", false, "internal worker")
	flag.Parse()
	if *child {
		return worker()
	}
	if *printVersion {
		fmt.Printf("ReverseMaxxing Reader %s · %s/%s\n", version, runtime.GOOS, runtime.GOARCH)
		return nil
	}
	for name := range content {
		if name == "" {
			name = "index.html"
		}
		f, err := assets.Open("web/" + name)
		if err != nil {
			return fmt.Errorf("missing packaged asset %s. Run python3 portable/build.py", name)
		}
		f.Close()
	}
	if *self {
		return selfTest()
	}
	return serve(*headless)
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		if len(os.Args) == 1 {
			showStartupHint("Reader could not start. Extract the complete archive, check local access and try again.\nНе удалось запустить Reader. Распакуйте архив целиком и проверьте локальный доступ.")
		}
		os.Exit(1)
	}
}
