package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"debug/elf"
	"debug/macho"
	"debug/pe"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"runtime"
	"runtime/debug"
	"sort"
	"strings"
)

const (
	symbolCap  = 4000
	sectionCap = 2048
)

type part struct {
	Name    string `json:"name"`
	Address string `json:"address"`
	Size    uint64 `json:"size"`
	Kind    string `json:"kind"`
}

type report struct {
	Format   string `json:"format"`
	Machine  string `json:"machine"`
	Digest   string `json:"sha256"`
	Size     int    `json:"size"`
	Sections []part `json:"sections"`
	Symbols  []part `json:"symbols"`
	Limited  bool   `json:"limited"`
}

func label(raw string) string {
	if len(raw) > 220 {
		raw = raw[:220] + "…"
	}
	safe := strings.Map(func(r rune) rune {
		if r < ' ' || r == '\x7f' || (r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069) {
			return -1
		}
		return r
	}, raw)
	if safe == "" {
		return "—"
	}
	return safe
}

func (r *report) section(s string, addr, size uint64, kind string) {
	if len(r.Sections) >= sectionCap {
		r.Limited = true
		return
	}
	r.Sections = append(r.Sections, part{label(s), fmt.Sprintf("0x%x", addr), size, kind})
}

func (r *report) symbol(s string, addr uint64) {
	if addr == 0 || s == "" {
		return
	}
	if len(r.Symbols) >= symbolCap {
		r.Limited = true
		return
	}
	r.Symbols = append(r.Symbols, part{label(s), fmt.Sprintf("0x%x", addr), 0, "symbol"})
}

func (r *report) readELF(data []byte) error {
	f, err := elf.NewFile(bytes.NewReader(data))
	if err != nil {
		return err
	}
	defer f.Close()
	r.Format = "ELF"
	r.Machine = strings.TrimPrefix(f.Machine.String(), "EM_")
	for _, s := range f.Sections {
		if s.Type == elf.SHT_NULL {
			continue
		}
		kind := "info"
		switch {
		case s.Flags&elf.SHF_EXECINSTR != 0:
			kind = "code"
		case s.Type == elf.SHT_NOBITS:
			kind = "memory"
		case s.Flags&elf.SHF_ALLOC != 0:
			kind = "data"
		}
		r.section(s.Name, s.Addr, s.Size, kind)
	}
	// Avoid materialising very large or compressed tables for a short symbol list.
	for _, s := range f.Sections {
		switch s.Type {
		case elf.SHT_SYMTAB, elf.SHT_DYNSYM, elf.SHT_STRTAB:
			if s.Size > 16<<20 || s.Flags&elf.SHF_COMPRESSED != 0 {
				r.Limited = true
				return nil
			}
		}
	}
	syms, err := f.Symbols()
	if errors.Is(err, elf.ErrNoSymbols) {
		syms, _ = f.DynamicSymbols()
	}
	for _, s := range syms {
		if s.Section != elf.SHN_UNDEF && elf.ST_TYPE(s.Info) == elf.STT_FUNC {
			r.symbol(s.Name, s.Value)
		}
		if r.Limited && len(r.Symbols) >= symbolCap {
			break
		}
	}
	return nil
}

func (r *report) readMach(data []byte) error {
	f, err := macho.NewFile(bytes.NewReader(data))
	if err != nil {
		return err
	}
	defer f.Close()
	r.Format = "Mach-O"
	r.Machine = strings.TrimPrefix(f.Cpu.String(), "Cpu")
	for _, s := range f.Sections {
		kind := "info"
		switch {
		case s.Name == "__text" || s.Flags&0x80000400 != 0:
			kind = "code"
		case s.Name == "__bss" || s.Name == "__common":
			kind = "memory"
		case s.Seg == "__TEXT" || strings.HasPrefix(s.Seg, "__DATA"):
			kind = "data"
		}
		r.section(s.Seg+"."+s.Name, s.Addr, s.Size, kind)
	}
	if f.Symtab != nil {
		for _, s := range f.Symtab.Syms {
			i := int(s.Sect) - 1
			if s.Type&0xe0 == 0 && i >= 0 && i < len(r.Sections) && r.Sections[i].Kind == "code" {
				r.symbol(s.Name, s.Value)
			}
			if r.Limited && len(r.Symbols) >= symbolCap {
				break
			}
		}
	}
	return nil
}

func (r *report) readPE(data []byte) error {
	f, err := pe.NewFile(bytes.NewReader(data))
	if err != nil {
		return err
	}
	defer f.Close()
	r.Format = "PE"
	names := map[uint16]string{pe.IMAGE_FILE_MACHINE_I386: "x86", pe.IMAGE_FILE_MACHINE_AMD64: "x86_64", pe.IMAGE_FILE_MACHINE_ARM64: "ARM64", pe.IMAGE_FILE_MACHINE_ARMNT: "ARM"}
	r.Machine = names[f.Machine]
	if r.Machine == "" {
		r.Machine = fmt.Sprintf("0x%x", f.Machine)
	}
	var base uint64
	switch opt := f.OptionalHeader.(type) {
	case *pe.OptionalHeader32:
		base = uint64(opt.ImageBase)
	case *pe.OptionalHeader64:
		base = opt.ImageBase
	default:
		return errors.New("PE optional header required")
	}
	for _, s := range f.Sections {
		kind := "info"
		switch {
		case s.Characteristics&pe.IMAGE_SCN_CNT_CODE != 0:
			kind = "code"
		case s.Characteristics&pe.IMAGE_SCN_CNT_UNINITIALIZED_DATA != 0:
			kind = "memory"
		case s.Characteristics&pe.IMAGE_SCN_CNT_INITIALIZED_DATA != 0:
			kind = "data"
		}
		size := s.VirtualSize
		if size == 0 {
			size = s.Size
		}
		r.section(s.Name, base+uint64(s.VirtualAddress), uint64(size), kind)
	}
	for _, s := range f.Symbols {
		i := int(s.SectionNumber) - 1
		if i >= 0 && i < len(r.Sections) && r.Sections[i].Kind == "code" && s.Type&0x20 != 0 {
			r.symbol(s.Name, base+uint64(f.Sections[i].VirtualAddress)+uint64(s.Value))
		}
		if r.Limited && len(r.Symbols) >= symbolCap {
			break
		}
	}
	return nil
}

func inspect(data []byte) (report, error) {
	if len(data) < 4 || len(data) > maxFile {
		return report{}, errors.New("file size outside supported range")
	}
	r := report{Size: len(data), Digest: fmt.Sprintf("%x", sha256.Sum256(data)), Sections: []part{}, Symbols: []part{}}
	var err error
	switch string(data[:4]) {
	case "\x7fELF":
		err = r.readELF(data)
	case "\xfe\xed\xfa\xce", "\xce\xfa\xed\xfe", "\xfe\xed\xfa\xcf", "\xcf\xfa\xed\xfe":
		err = r.readMach(data)
	default:
		if !bytes.HasPrefix(data, []byte("MZ")) {
			return report{}, errors.New("unknown file format")
		}
		err = r.readPE(data)
	}
	if err != nil {
		return report{}, err
	}
	sort.SliceStable(r.Symbols, func(a, b int) bool { return r.Symbols[a].Name < r.Symbols[b].Name })
	return r, nil
}

func selfTest() error {
	name, err := os.Executable()
	if err != nil {
		return err
	}
	file, err := os.Open(name)
	if err != nil {
		return err
	}
	defer file.Close()
	result, err := inWorker(context.Background(), file)
	if err != nil {
		return err
	}
	var info report
	if err = json.Unmarshal(result, &info); err != nil {
		return err
	}
	expected := map[string]string{"windows": "PE", "linux": "ELF", "darwin": "Mach-O"}
	if info.Format != expected[runtime.GOOS] || len(info.Sections) == 0 {
		return errors.New("native reader check failed")
	}
	fmt.Printf("ReverseMaxxing Reader %s · %s/%s · %s · %d sections\n", version, runtime.GOOS, runtime.GOARCH, info.Format, len(info.Sections))
	return nil
}

func init() {
	// The reader owns one worker at a time. This is a soft GC target.
	debug.SetMemoryLimit(512 << 20)
}
