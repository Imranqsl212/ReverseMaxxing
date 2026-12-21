# Third-party notices

The [project license](LICENSE) applies to the owner's contributions. Keep the original [credits and adaptation record](NOTICE.md) with this source. Third-party materials retain their own licenses.

| Included material | Attribution and terms |
| --- | --- |
| Inter UIMix 4.001 | The Inter Project Authors · [SIL Open Font License 1.1](shared/fonts/Inter-OFL.txt) |
| JetBrains Mono UIMix 2.211 | The JetBrains Mono Project Authors · [SIL Open Font License 1.1](shared/fonts/JetBrainsMono-OFL.txt) |
| Offline lesson and website | The same subsets and full notices are embedded in the HTML lesson. The site also carries separate [Inter](docs/site/fonts/Inter-OFL.txt) and [JetBrains Mono](docs/site/fonts/JetBrainsMono-OFL.txt) texts. |

The illustrated landscape is generated from the project’s own [Pixel Lab palette and drawing code](port/independent/web/playground-lab.js). Product images show classroom examples. Recordings, artwork and instructional material are covered by the project license where owned by the project. No third-party brand assets are supplied.

Reader binaries built from this source include code from the Go toolchain. Its packaging script checks the matching license and includes it in the output archive. Build tools and external libraries must be obtained under their own terms. The [component guide](docs/THIRD-PARTY.md) lists requirements, version pins, artifact inventories and unresolved questions.

Studio Next launchers include the Go runtime and copies of the React and font notices. The Apple Silicon launcher includes a compiled Ghidra decompiler helper, its Apache 2.0 license and parser notices. See the [component guide](docs/THIRD-PARTY.md#studio-next-launchers--build-20) for the per-platform contents.

The public source does not contain the Studio app, its Python and Java runtimes, LIEF binaries, Ghidra distribution or WebAssembly editor kits. Do not redistribute evaluation bundles on the basis of this repository’s MIT license.
