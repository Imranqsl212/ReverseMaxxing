# ReverseMaxxing 2.0.0 RC 1 · Credits and license notices

Copyright © 2026 Imransql212. The [MIT license](LICENSE) covers the owner's original code, teaching materials and documentation. Preserve that notice when copying the project. The fonts, libraries and development tools below retain their own terms. The links in this document refer to the corresponding source tree.

## Original work and adaptations

The owner confirmed that their ReverseMaxxing 1.5 code can be used under MIT. This includes the [project library](port/independent/service/core15.py) and its schema, adapted for Studio's additive migrations and transactions. Other adaptations include local project documents and revisions, the [listing and navigation routines](port/independent/service/listing.py), source-level teaching sessions, the call map, file information, chat and streaming protocols. [Byte map](port/independent/byte_map.c) and [Callers](port/independent/callers.c) are retained teaching sources. The build compiles the examples locally.

The [map](port/map-model.js), [course](port/independent/web/playground.js), [interactive lessons](port/independent/web/playground-lab.js), [teaching records](shared/lessons), [worksheets](port/independent/web/worksheet.js), [small Java and Rust interpreters](port/independent/web/lessons.js), [Reader host](portable), [vector mark](port/mark.svg) and [generated illustration](port/form.py) accompany the source. The lesson interpreters do not include a Java or Rust toolchain.

A review covered 93 earlier inputs. The source package uses an [explicit inventory](tools/source-files.txt) and an [exclusion list](tools/excluded.sha256) to detect known copies, even when renamed. These are file checks. Ownership decisions are separate.

| Earlier materials | Files | Treatment |
| --- | ---: | --- |
| Service and helper modules | 35 | Owner-authorized adaptations are identified above. The earlier packaged tree stays outside this distribution. |
| Application page, compiled scripts, styles and icon font | 33 | Current browser modules, vector artwork and fresh React build. No previous compiled UI or icon font. |
| Teaching materials including duplicate helpers | 12 | Reviewed C sources and newly built examples. |
| Package documentation and dependency registers | 9 | Replaced by inventories of the delivered files. |
| Font subsets and notices | 4 | Preserved unchanged under their separate font licenses. |

The earlier supplier register listed 722 entries, including development packages. Eleven had missing or unknown license fields. Three appear by name in the current Studio primary inventory. FastAPI 0.115.12, jaraco.classes 3.4.0 and keyring 25.6.0 each include their MIT text in the installed distribution. This comparison covers declared packages only.

## Credits by delivery format

- **Fonts.** The Inter Project Authors are credited in the font (2016) and the [Inter notice](shared/fonts/Inter-OFL.txt) (2020). The JetBrains Mono Project Authors are credited in the font and the [JetBrains Mono notice](shared/fonts/JetBrainsMono-OFL.txt) (2020). The UIMix WOFF2 subsets carry the [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/). The standalone lesson embeds the two font files and both complete texts.
- **Reader.** Compiled ZIPs include the Go runtime, standard library and linked vendored code from the recorded Go toolchain. Their shared BSD-style text is in `licenses/Go-LICENSE.txt`. The project license and both font notices accompany the executable. See the [platform guide](docs/PLATFORMS.md).
- **Studio for Apple Silicon.** The local bundle uses [React, React DOM and Scheduler](port/package-lock.json), Python and [installed packages](port/requirements.txt), Java, Ghidra, PyGhidra and WebAssembly editor runtimes. Runno WASI, CPython, QuickJS, Lua, LLVM and the WASI libraries have separate attribution. The build copies their notices and the [editor input manifest](tools/mac/editor.lock.json). In the application, open `Contents/Resources/THIRD-PARTY.md` for the installed notice index and `DEPENDENCIES.json` for exact files.
- **Build and test tools.** Go, Node.js, Swift, Python, Playwright and other development dependencies are obtained separately. Their versions and packaging roles are described in the [component guide](docs/THIRD-PARTY.md) and [build instructions](docs/BUILD.md).

Keep the Studio app and both Mac input kits in local review. Remaining checks include the exact LIEF wheel notices, bundled native and WebAssembly libraries, and corresponding sources. See [component evidence and limitations](docs/THIRD-PARTY.md) before redistributing any binary.
