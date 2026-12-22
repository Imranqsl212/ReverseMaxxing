# Try an inventory format in Deep Analysis

This exercise adds a label to the file inventory in a temporary test. **TINT is fictional. Studio ships without a TINT loader.** The exercise changes no installed settings or project files.

For a new metric over existing build comparisons, use the [report SDK](EXTENSIONS.md#public-api-v1). Its JSON definitions cannot register input formats. Recognizing a new file type requires a source change.

## Run the lesson

From the source root, run [the three tests](../tests/test_tint_header.py) with Python 3.12 and its standard library. You can use an extracted source archive. No Java, app bundle, network or sample download is needed.

```sh
python3.12 -IBS -m unittest discover -s tests -p 'test_tint_header.py' -v
```

Check for `Ran 3 tests` and `OK`. Discovery can succeed with zero tests if the file pattern is wrong.

Our prefix is 13 ASCII bytes. It starts with `TINT1#`, has six uppercase hexadecimal digits for a color, and ends with one line feed. In Python, `b"TINT1#3C91EE\n"` supplies the complete prefix. The remaining bytes are irrelevant to this label.

| Observation | Expected result |
| --- | --- |
| Built-in recognition of `sample.tint` | `resource` |
| Lesson rule with a valid prefix and no filename extension | `tint` |
| Wrong version, bad digit, misplaced header or missing line feed | `resource` |
| Valid prefix on `sample.py` | `script` |
| Reopened test store | One `tint` inventory row, no stored image digest, zero modules |

Read `lesson_identify` first. It calls the original [classifier](../port/independent/service/deep_inputs.py) and refines only the `resource` fallback. A scoped patch makes [DeepStore.chunk](../port/independent/service/deep_store.py) use that classifier during one transfer. The test simulates sufficient free space for project creation. It writes real SQLite rows in a temporary directory and reopens them after restoring the original classifier.

The example declares 4,097 bytes. A 13-byte first block fails the [transfer rule](deep-index.md#intake-rules). After 4,096 bytes the service replies `done: true` and `offset: 4096`. The inventory has enough information. Sending the last byte now fails. A client should stop on `done` even when `offset` is below the declared size.

To see which checks depend on the new rule, use a disposable copy of the exercise. Replace the body of `lesson_identify` with `return builtin_identify(block, name)`. Run the command again. Recognition and the inventory receipt should both fail. Restore the rule and rerun all three tests.

## Contribute an inventory rule

1. Choose a documented prefix and create your own tiny byte string. Add a failing case in [test_deep_inputs.py](../tests/test_deep_inputs.py) calling `inputs.identify(data, name)` directly. Cover a valid header without its filename extension and a short or invalid header with the extension.
2. For a resource subtype, put the bounded check in `deep_inputs.identify` just before its final `return "resource"`. Keep the new label outside `NATIVE`. Test precedence against existing formats and scripts. Use the temporary store pattern above to check the receipt, reopen and absence of stored bytes. Exercise the real rule without patching `identify`.
3. Run the affected tests and check the inventory in both UI languages. Follow the [contributor checklist](../CONTRIBUTING.md) and add new source paths to the sorted [source list](../tools/source-files.txt).

```sh
python3.12 -IBS -m unittest discover -s tests -p 'test_deep_inputs.py' -v
python3 -IB tools/package_source.py --check
```

## When a format needs analysis

Native images require a separate design and end-to-end tests. Before enabling a new native kind, review these boundaries.

- Read bounded headers in `inspect`. Check that each `Slice(format, architecture, offset, size)` lies inside the file. For a container, test overlapping and truncated slices. `verify_slice` must recognize each stored image independently.
- Check the [client receipt](../port/independent/web/deep-model.js), the [worker copy and loader](../port/independent/service/deep_engine.py) and the [symbol catalog](../port/independent/service/deep_engine_symbols.py). Keep candidate starts separate from functions the engine actually analyzed.
- Review [report verification](../port/independent/service/deep_reports.py) and [profile compatibility](deep-index.md#check-the-profile-before-resuming). Module identity includes the full profile, slice SHA-256, architecture and format. Test an older project on a disposable copy and preserve its results.

The [project MIT license](../LICENSE) covers the owner's original work. Keep [credits](../NOTICE.md) and [third-party notices](../THIRD_PARTY_NOTICES.md) with the source. Check the [component guide](THIRD-PARTY.md) before proposing a dependency. Submit synthetic tests and source only. Keep local runtimes, programs and project databases out of the source package.
