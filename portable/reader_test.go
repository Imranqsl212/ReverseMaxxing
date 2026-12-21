package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"debug/elf"
	"debug/macho"
	"debug/pe"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"testing"
	"time"
)

// Start the same short-lived parser worker when running as a Go test executable.
func TestMain(m *testing.M) {
	if len(os.Args) == 2 {
		switch os.Args[1] {
		case "--test-browser-failed":
			os.Exit(1)
		case "--test-browser-ok":
			os.Exit(0)
		case "--test-interrupted-course":
			// TestProfileWriterInterruption starts this child in a new,
			// isolated temporary directory. Exit without normal cleanup.
			if _, err := lockWriter("progress-v1.json.lock"); err != nil {
				os.Exit(2)
			}
			os.Exit(0)
		}
	}
	if len(os.Args) == 2 && os.Args[1] == "--read-structure" {
		if worker() != nil {
			os.Exit(1)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestBrowserFallback(t *testing.T) {
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	failure := func() *exec.Cmd { return exec.Command(self, "--test-browser-failed") }
	ok := exec.Command(self, "--test-browser-ok")
	extra := failure()
	if err := firstBrowser([]*exec.Cmd{failure(), ok, extra}); err != nil {
		t.Fatal(err)
	}
	if ok.Process == nil || extra.Process != nil {
		t.Fatal("expected to stop at the first available browser")
	}
	if err := firstBrowser([]*exec.Cmd{failure()}); err == nil {
		t.Fatal("expected fallback instructions when no browser succeeded")
	}
}

func TestOwnExecutable(t *testing.T) {
	if err := selfTest(); err != nil {
		t.Fatal(err)
	}
}

// Build three small, in-memory teaching examples from standard Go header types.
// Each describes a "total" symbol. None contains machine instructions or an entry point.
func lessonHeaders(t *testing.T, format string) []byte {
	t.Helper()
	var out bytes.Buffer
	put := func(records ...any) {
		for _, record := range records {
			if err := binary.Write(&out, binary.LittleEndian, record); err != nil {
				t.Fatal(err)
			}
		}
	}
	const names = "\x00total\x00"
	switch format {
	case "ELF":
		const table = names + ".text\x00.strtab\x00.symtab\x00"
		const symbolsAt = 64 + 4*64 // header and four section descriptors
		header := elf.Header64{Type: uint16(elf.ET_REL), Machine: uint16(elf.EM_X86_64), Version: 1, Ehsize: 64, Shoff: 64, Shentsize: 64, Shnum: 4, Shstrndx: 2}
		copy(header.Ident[:], "\x7fELF\x02\x01\x01")
		put(header, elf.Section64{},
			elf.Section64{Name: 7, Type: uint32(elf.SHT_NOBITS), Flags: uint64(elf.SHF_EXECINSTR), Size: 16},
			elf.Section64{Name: 13, Type: uint32(elf.SHT_STRTAB), Off: symbolsAt + 2*elf.Sym64Size, Size: uint64(len(table))},
			elf.Section64{Name: 21, Type: uint32(elf.SHT_SYMTAB), Off: symbolsAt, Size: 2 * elf.Sym64Size, Link: 2, Entsize: elf.Sym64Size},
			elf.Sym64{}, elf.Sym64{Name: 1, Info: byte(elf.STT_FUNC), Shndx: 1, Value: 4}, []byte(table))
	case "Mach-O":
		segment := macho.Segment64{Cmd: macho.LoadCmdSegment64, Nsect: 1, Memsz: 16}
		section := macho.Section64{Size: 16}
		copy(section.Name[:], "__text")
		copy(section.Seg[:], "__TEXT")
		segment.Len = uint32(binary.Size(segment) + binary.Size(section))
		symbols := macho.SymtabCmd{Cmd: macho.LoadCmdSymtab, Nsyms: 1, Strsize: uint32(len(names))}
		symbols.Len = uint32(binary.Size(symbols))
		header := macho.FileHeader{Magic: macho.Magic64, Cpu: macho.CpuArm64, Type: macho.TypeObj, Ncmd: 2, Cmdsz: segment.Len + symbols.Len}
		symbols.Symoff = 32 + header.Cmdsz
		symbols.Stroff = symbols.Symoff + uint32(binary.Size(macho.Nlist64{}))
		put(header, uint32(0), segment, section, symbols, macho.Nlist64{Name: 1, Type: 0x0e, Sect: 1, Value: 4}, []byte(names))
	case "PE":
		var prefix [68]byte
		copy(prefix[:], "MZ")
		prefix[60] = 64
		copy(prefix[64:], "PE")
		optional := pe.OptionalHeader64{Magic: 0x20b, NumberOfRvaAndSizes: 16}
		header := pe.FileHeader{Machine: pe.IMAGE_FILE_MACHINE_AMD64, NumberOfSections: 1, NumberOfSymbols: 1, SizeOfOptionalHeader: uint16(binary.Size(optional))}
		section := pe.SectionHeader32{Characteristics: pe.IMAGE_SCN_CNT_CODE, VirtualSize: 16}
		copy(section.Name[:], ".text")
		header.PointerToSymbolTable = uint32(len(prefix) + binary.Size(header) + binary.Size(optional) + binary.Size(section))
		symbol := pe.COFFSymbol{SectionNumber: 1, Type: 0x20, Value: 4}
		copy(symbol.Name[:], "total")
		put(prefix, header, optional, section, symbol, uint32(4))
	default:
		t.Fatal("unknown lesson format")
	}
	return out.Bytes()
}

func TestLessonHeaders(t *testing.T) {
	for _, format := range []string{"ELF", "PE", "Mach-O"} {
		t.Run(format, func(t *testing.T) {
			raw := lessonHeaders(t, format)
			result, err := inspect(raw)
			if err != nil {
				t.Fatal(err)
			}
			if result.Format != format || result.Digest != fmt.Sprintf("%x", sha256.Sum256(raw)) || result.Size != len(raw) {
				t.Fatal("incorrect file identity", result)
			}
			if len(result.Sections) == 0 || result.Sections[0].Kind != "code" || result.Sections[0].Size != 16 {
				t.Fatal("incorrect lesson section", result.Sections)
			}
			if len(result.Symbols) != 1 || result.Symbols[0].Name != "total" || result.Symbols[0].Address != "0x4" {
				t.Fatal("incorrect lesson symbol", result.Symbols)
			}
		})
	}
}

func TestUnsupportedAndEmpty(t *testing.T) {
	for _, sample := range []string{"", "hello", "MZ00", "\x7fELF", "\xcf\xfa\xed\xfe", "\xca\xfe\xba\xbe"} {
		if _, err := inspect([]byte(sample)); err == nil {
			t.Fatal("Expected rejection")
		}
	}
}

func TestInterruptedReadReleasesWorker(t *testing.T) {
	d, err := newDesktop("127.0.0.1:18111")
	if err != nil {
		t.Fatal(err)
	}
	entered := make(chan struct{})
	d.parse = func(ctx context.Context, _ io.Reader) ([]byte, error) {
		close(entered)
		<-ctx.Done()
		return nil, ctx.Err()
	}
	request := func(ctx context.Context) int {
		req := httptest.NewRequestWithContext(ctx, "POST", d.origin+d.prefix+"read", strings.NewReader("example"))
		req.Header.Set("X-RMX-Reader", "1")
		req.Header.Set("Origin", d.origin)
		out := httptest.NewRecorder()
		d.ServeHTTP(out, req)
		return out.Code
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	done := make(chan struct{})
	go func() {
		request(ctx)
		close(done)
	}()
	select {
	case <-entered:
	case <-ctx.Done():
		t.Fatal("local read never started")
	}
	if request(t.Context()) != http.StatusTooManyRequests {
		t.Fatal("a second worker started during a read")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("interrupted read still active")
	}
	d.parse = func(context.Context, io.Reader) ([]byte, error) { return []byte("{}"), nil }
	if request(t.Context()) != http.StatusOK {
		t.Fatal("interrupted read prevented the next request")
	}
}

func TestLocalSession(t *testing.T) {
	d, err := newDesktop("127.0.0.1:18111")
	if err != nil {
		t.Fatal(err)
	}
	test := func(method, path, origin, host string, reader bool, body []byte, status int) *httptest.ResponseRecorder {
		t.Helper()
		rq := httptest.NewRequest(method, d.origin+path, bytes.NewReader(body))
		if origin != "" {
			rq.Header.Set("Origin", origin)
		}
		if host != "" {
			rq.Host = host
		}
		if reader {
			rq.Header.Set("X-RMX-Reader", "1")
		}
		reply := httptest.NewRecorder()
		d.ServeHTTP(reply, rq)
		if reply.Code != status || reply.Header().Get("Cache-Control") != "no-store" || reply.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("Expected %d, got %d", status, reply.Code)
		}
		return reply
	}
	home := test("GET", d.prefix, "", "", false, nil, http.StatusOK)
	if !strings.Contains(home.Body.String(), `title="ReverseMaxxing Reader `+version+`"`) {
		t.Fatal("Reader footer and executable release numbers differ")
	}
	if !strings.Contains(home.Body.String(), "ReverseMaxxing Reader") || !strings.Contains(home.Header().Get("Content-Security-Policy"), "connect-src 'self'") {
		t.Fatal("Missing workspace or origin policy")
	}
	if !strings.Contains(home.Header().Get("Content-Security-Policy"), "worker-src 'self'") {
		t.Fatal("The local lesson worker must be allowed")
	}
	if !strings.Contains(home.Body.String(), `rel="stylesheet" href="`+d.prefix+`reader.css"`) {
		t.Fatal("The closing screen must retain styles without a new request")
	}
	if _, err := assets.ReadFile("web/mark.svg"); err == nil && !strings.Contains(home.Body.String(), `rel="icon" href="data:image/svg+xml;base64,`) {
		t.Fatal("The closing screen must not request an icon after shutdown")
	}
	for _, name := range []string{"lab.css", "lab.js", "lesson-worker.js", "build-review.js", "review-dialog.js"} {
		asset := test("GET", d.prefix+name, "", "", false, nil, 200)
		if asset.Header().Get("Content-Type") != content[name] || asset.Body.Len() == 0 {
			t.Fatal("Missing browser resource", name)
		}
		if name == "lesson-worker.js" && !strings.Contains(asset.Header().Get("Content-Security-Policy"), "connect-src 'none'") {
			t.Fatal("The interpreter needs no network access")
		}
	}
	test("POST", d.prefix+"lesson-worker.js", d.origin, "", true, []byte("lesson"), 404)
	test("GET", "/", "", "", false, nil, 404)
	test("GET", d.prefix+"reader.js", "", "", false, nil, 200)
	test("GET", d.prefix+"unknown", "", "", false, nil, 404)
	test("GET", d.prefix, "", "localhost:18111", false, nil, 404)
	test("POST", d.prefix+"pulse", d.origin, "", true, nil, 204)
	test("POST", d.prefix+"pulse", d.origin, "", false, nil, 403)
	test("POST", d.prefix+"read", "", "", true, nil, 403)
	test("POST", d.prefix+"read", "https://invalid.example", "", true, nil, 404)
	test("POST", d.prefix+"read", d.origin, "", true, nil, 413)
	test("POST", d.prefix+"read", d.origin, "", true, []byte("unknown"), 422)
	current, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(current)
	if err != nil {
		t.Fatal(err)
	}
	data := test("POST", d.prefix+"read", d.origin, "", true, raw, 200)
	var result report
	if err = json.Unmarshal(data.Body.Bytes(), &result); err != nil || result.Size != len(raw) ||
		result.Format != map[string]string{"windows": "PE", "linux": "ELF", "darwin": "Mach-O"}[runtime.GOOS] {
		t.Fatal("metadata failed", err)
	}
	test("POST", d.prefix+"end-session", d.origin, "", true, nil, http.StatusNoContent)
	select {
	case <-d.shutdown:
	default:
		t.Fatal("explicit end of session not delivered")
	}
}
