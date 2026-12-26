# Deep Analysis index and migration

Deep Analysis keeps a local, resumable index for sets of native modules. Open a saved project to inspect its existing results. Choose the next step by **what changed**.

| Situation | Action | What you keep |
| --- | --- | --- |
| Same files and compatible engine profile | Open the project. Use **Continue** if available. | The same project, committed work, selection and annotations |
| Same files, new profile or different JVM heap | Use **Recheck stored modules** or **Change profile**. | The source project and a separate revision based on verified local images |
| Files added, replaced or removed | Use **New build**. Select the entire new set and optionally choose a **Previous build**. | The previous project, reusable module results and eligible inherited notes |
| Only a JSON report remains | Import the matching files and use **Check a saved report**. | An inventory check. Restoring the original work requires the original data directory. |

This guide covers the local Preview 22 service. The saved call path panel and stronger freshness checks arrived in `dd9a926` and `0e7aae9` respectively. The [older Studio library instructions](MIGRATION.md) cover a separate store.

## Preserve the original

Quit Studio before taking an independent copy of the entire Studio data directory. Keep the original input folder too. The service uses the data root selected by the launcher through `RMX_DATA_DIR`.

| Relative path | Contents |
| --- | --- |
| `deep-v1/index.sqlite3` | Projects, file inventory, analysis pages, relationships, annotations and progress |
| `deep-v1/index.sqlite3-wal`, `deep-v1/index.sqlite3-shm` | SQLite side files when present. Keep the directory together. |
| `deep-v1/objects/<sha256>` | Retained native images, including individual slices of universal binaries |
| `deep-v1/upload/<project>-<index>.part` | In-progress file transfers |

Copying only the live database can lose committed work and omits the image bytes needed for verification and further analysis. Leave object names, SQLite versions and side files intact. The legacy `port/migrate.py` inventory excludes `deep-v1`. Reader project exchange and Deep JSON reports also omit this store. For recovery, preserve the original and open a separate complete copy with a compatible Studio build.

## Check the profile before resuming

Use the project status from `GET /api/deep/{pid}`. Check `profile`, `profiles.standard`, `profiles.compact`, `compatible`, `memory`, `heap_mib`, `ready` and `resumable`. A product version or display name alone cannot identify a compatible analysis.

| Project profile family | Source revision | Distinguishing change |
| --- | --- | --- |
| `studio-deep/1` | `e2aafec` | Initial paged function and body index |
| `studio-deep/2` | `c91774b` | Revised body quality and thunk observations |
| `studio-deep/3` | `f6bd6aa` | Supplemental High P-code calls tied to their instruction's block and a workflow for rechecking stored modules |

All three use SQLite schema **1**. The store accepts `user_version` 0 or 1, creates missing tables and indexes and sets version 1. Other values stop opening. This step preserves the individual project profiles. The directory suffix in `deep-v1`, the worker identifier `deep-2`, the project profile and the report format version each have a separate purpose.

The full standard profile is `studio-deep/3/<engine-id>`. Compact adds `/compact-900m-v1`. The service requires an exact match with one of the two current profiles to start or resume work. An incompatible project in a readable store can still show its saved observations. Keep it available for comparison.

**Engine memory** is fixed for each project. Standard uses a JVM heap limit of 1,800 MiB and four active processors. Compact uses 900 MiB and two. Total process memory can exceed either heap limit. The UI and HTTP API default to `auto`. Auto prefers the compatible profile of a ready previous build if selected. Otherwise it chooses compact on a Mac detected with at most 8 GiB of RAM and standard elsewhere.

## Recheck stored modules

1. Finish the import and pause any running analysis. Select a ready project containing at least one stored native image.
2. Open **Recheck stored modules** for an incompatible project or **Change profile** for a compatible one. Choose a different **New profile and JVM heap limit**.
3. Select **Verify and open**. The service checks the source profile, membership and image identities, then reads the local bytes to check size, format, architecture and SHA-256. The original input folder can stay offline. **Stop check** requests cancellation.
4. Check the destination's profile, module count and status. A newly created revision opens paused. Choose **Continue** to run analysis. Return to the source project for its notes, history, selection, saved place and questions.

The check reserves 8 GiB of free disk space plus 32 MiB, three times the largest image size, 1,024 bytes per module and 512 bytes per inventory file. It checks space twice. If a stored image is missing or changed, preserve both the source project and the originals. Import a known complete set through **New build** when the stored images cannot be verified.

For an API client, post to `/api/deep/{pid}/revision` with `expected` set to the **full source profile** and `memory` set to `standard` or `compact`. The response has `id`, `base`, `profile`, `modules` and `created`. The request itself leaves the active project unchanged. The Studio panel opens the returned ID.

The [revision fixture](../tests/test_deep_revisions.py) uses this source profile. For a real project copy the exact value from its status.

```json
{"expected":"studio-deep/2/sample-1","memory":"standard"}
```

The service rechecks the source state and file identities before publishing the revision in one transaction. It carries over inventory, aliases and slice offsets, and keys modules under the target profile. Matching target modules may already have results. Source observations and annotations stay with the source. A failure before commit leaves no new revision. If the connection drops, repeat the same request. The same source and target reopen the same destination with `created=false`, preserving any subsequent work there.

## Import and compare changed files

Open **Deep Analysis**. Use **Choose files** or **Choose folder**, then **Add files** or **Add folder** as needed. Set **Project name** and **Previous build**. **Independent project** omits the parent relationship. Expand **Files** to adjust **Engine memory**. Press **Deep Analysis** to start. Include unchanged dependencies in each build.

Try the [Thumbnail example](../examples/thumbnail/README.md). Import the two libraries in `thumbnail-run/images/A` together. In **New build**, import both libraries in `thumbnail-run/images/B` and choose A as the previous build. Keep the same profile. Under **Compare two builds**, find `export_image` and use **Inspect evidence** to follow the import into `thumbnail_width`. The editor bytes match. The sizing library changes. The independent example probe returns 2 in A and 3 in B for a width of 10. The [CreasePrint example](../examples/creaseprint/README.md) adds a mask and a comparison across a similar boundary.

A module ID combines the full profile, slice SHA-256, architecture and format. Multiple file paths can refer to the same module. `reused` means a matching module already existed. Inspect its progress separately. Module observations can be shared across projects. Import bindings, groups and notes have project scope.

A location needs the **project ID, module ID and relative virtual address** (RVA). Keep RVAs as hexadecimal strings such as `"0x10"`. An absolute address or matching RVA alone can lead to the wrong build.

Use `compare?other=…` for a page. Supply both `module` and `rva` for a specific pair. A distinct `support` project can provide another body for detailed comparison. Check `projects.current`, `projects.other` and `projects.support` in the response.

- A page can show `review` with `provider_hint.local_status="stable"` when an unchanged caller reaches a different provider through a verified import thunk. The hint has scope `single-call-thunk`. Check `provider_check.limit` when present.
- Detailed dependency checks have scope `two-calls-and-endpoint-thunk`. A bounded check can miss a dependency. Static differences, missing symbols and matching local bodies alone cannot establish runtime behavior.

### Intake rules

- The selection holds 1–100,000 unique relative file paths and integer byte sizes. The combined size must be positive and below 2⁵³ bytes. The request manifest is limited to 16 MiB.
- Before import, **Check space** refreshes an authenticated, read-only snapshot of the local index volume. This check sends no file names or sizes. Studio estimates the space needed to start as 8 GiB of reserve plus 16 MiB plus the smaller of the selected size and 4,096 bytes per file. The separate working estimate counts the selection plus three times the largest file. Inventory-only resources can reduce copying, and index growth can require more space. Starting the import always checks the current free space again.
- The service recognizes native ELF objects, programs and shared libraries, PE32 and PE32+ images, and thin or universal Mach-O images. Individual native slices are checked and stored. Header recognition alone gives no guarantee that the engine can analyze an image.
- The full file is still transferred to private staging. For slices up to 1 MiB, Studio hashes a single block. For larger slices, the `modules_by_size` index signals when to check for a duplicate before writing. A match still requires hashing the staged slice and verifying the stored object. A different large image of the same size may require an extra read. A size match alone never reuses bytes, annotations or analysis. The disk reserve is unchanged.
- Empty files, resources, scripts, managed files and containers can remain inventory entries. A prefix often suffices. Managed PE detection can require a transfer. Archives stay packed. Rejected native images appear as `unsupported` with a reason.
- For HTTP intake, send `name`, `files` (objects with `path` and `size`), optional `base` and `memory` to `POST /api/deep`. For each nonempty file send binary blocks to `chunks/{index}?offset=…` with a zero-based file index. Start at byte zero with at least the smaller of 4,096 bytes and the file size. Respect the returned `chunk` limit of 4 MiB, then follow `offset` until `done`. Call `start` once every transfer has finished.

To try a new inventory label, follow the [file format exercise](adding-a-format.md). The tests use a fictional color header. The supported native formats stay the same.

## Progress and recovery

| Status | Meaning and next action |
| --- | --- |
| `uploading` | The selection exists. Native transfers may still be pending. A cancelled incomplete import requires a new selection in Studio. |
| `queued`, `running` | The runner can commit work. **Pause** or **Stop** retains committed pages. |
| `paused`, `cancelled`, `error` | Read the reason. Use **Continue** when `resumable` is true. Resume clears blocked flags for a retry. |
| `partial` | Inspect blocked modules, unfinished relationships, unsupported files and individual outcomes. Some partial projects have no pending work. |
| `complete` | At least one module, all module stages complete, detected bodies successful, no unsupported inputs or incomplete modules, linking and grouping finished. |

After Studio closes during analysis, opening the local store marks interrupted running and queued projects paused. The Home preview alone only reads the recent project. Further engine work requires an explicit action. Selecting a pending function can raise its priority.

### What survives a stop

| Operation | Saved progress |
| --- | --- |
| Intake | Each accepted block updates the file offset or completes the inventory entry. Native images are published after their bytes are flushed. |
| Catalog and ranges | Each page records its rows and progress. These stages can supply early results while engine bodies are pending. |
| Engine | Each page of `open`, `functions`, `edges` or `bodies` is obtained outside the write transaction. Commit checks the running state, previous job, stage, cursor and snapshot. Observations, counts, job outcome and continuation are stored together. |
| Linking | A page commits the project's bindings, counts and link cursor. New functions or edges can invalidate existing relationships. |
| Grouping | The runner prepares temporary assignments and publishes the replacement in one transaction. Manual group labels remain separate. |
| Annotations and questions | A selection, note, place or saved answer uses its own write. Looking up an answer leaves the saved version untouched. |

Late pages cannot overwrite committed results. An engine timeout leaves the requested page pending and records a blocked job. Inspect `jobs` for recorded transitions, page counts, outcomes, reasons and timings. Engine page duration is in milliseconds. The job list omits ordinary reads and annotation edits.

### Read the counts

- `ready` concerns import. `indexed` means every module in a nonempty ready set has progressed beyond function enumeration without an incomplete flag.
- `remaining = known - successful - partial - errors - skipped` counts detected functions only. Zero remaining can coexist with errors or unsupported inputs.
- `external_placeholders` counts a subset of partial bodies. These are one-byte thunks in uninitialized Ghidra EXTERNAL memory, with a direct external binding and an empty, unclipped listing. Their diagnostic C text is preserved. A null count means at least one partial body lacks the provenance check. Older saved bodies remain unchanged.
- Byte coverage uses the union of attributed executable ranges. A gap can contain data or padding. Even a complete project can have unresolved import bindings, missing debug information and unfinished optional indexes.

For older edges, `transfer="flow"` can preserve a known destination without identifying the original instruction. A stored origin of `Ghidra call instruction` is presented as `Ghidra call flow` with the old value in `recorded_origin`. Inspect `transfer`, `status`, candidates and conflicts separately.

### Additional indexes

| Index or observation | Scope and limits |
| --- | --- |
| `deep-catalog-1` | Loader dependencies, exports, imports and candidate starts can appear before full function analysis. |
| `deep-ranges/1/Capstone-<version>` | ELF64 x86-64 and arm64 require a complete start catalog, supported `.eh_frame_hdr` metadata and Capstone. |
| Decoder summary with `/wide-2` | New passes prioritize the original 16 KiB window before following more distant branches inside the verified frame. Each frame is bounded by 512 KiB, 131,072 instructions and 16,384 traversal blocks. After 2,048 direct calls or 256 import observations, additional sites are checked in chunks of up to 256 and committed in the same transaction. Existing passes resume with their saved limits. Mixed traversal policies disable reference count comparisons. |
| Range profile with `/plt-1` | Imported call sites cover direct calls through verified stubs in decoded ELF x86-64 frames. A legacy direct-call pass keeps its profile and cursor. Missing sites remain a limitation. Even an `indexed` API call search returns `partial=true`. |
| `elf64-checked-frame/1` | A checked ELF x86-64 fragment requires a paused, compatible project and an idle runner. The cached rendering is partial and leaves project progress unchanged. |
| `mach-cxx/1/arm64-itanium-class-si` | Mach-O arm64 class evidence covers limited Itanium metadata. Results remain partial or unavailable. |

The optional `declarations/1` index reads committed bodies in steps of 1–64, default 32. Use `enabled=false` to disable it. A `caught-up` step covers the bodies available so far. Check progress and reasons for pauses, changed snapshots, limits or low space. Query `kind=functions`, `types`, `uses` or `fields`.

A `type_key` with scope `shape` groups a recorded structure within a module version. Incomplete or ambiguous shapes can stay local to one `body`. Keep engine types, observed accesses and proposed interpretations distinct. Request `function?module=…&rva=…&refine=false` to suppress optional refinements for that read.

### Nearby exported names

Open a module's loader catalog and choose **Exports**. The optional layout groups neighboring exported addresses that share words in their names. Check the leading word, the number of names that contain it and the exceptions. Select a declaration to see its original name, version, library and address. A jump to a candidate start is available only for an exact address match in the same module.

The layout is independent of the call graph, subsystem annotations and connected components. Link order, generated wrappers and inlining can separate related code or mix unrelated routines. Treat each interval as a suggestion. A nearby name cannot establish a call, a source file or a shared behavior.

* Each window covers up to 2,048 consecutive declarations. Counts and aliases apply within that window. One representative per nonnegative relative address uses the earliest catalog row. The raw list retains all declarations.
* While the engine is loading, a preliminary view uses names at exact catalog starts. After the engine has indexed functions, the view uses its named, exported functions except thunks. The engine can change the result. Review the source and the count of eligible addresses.
* The [partitioner](../port/independent/service/deep_layout.py) orders positions numerically, scores repeated word vectors and favors contiguous intervals with low variance. It limits each interval to 128 positions and breaks across gaps larger than 256 KiB. At least two names and a quarter of the interval must share one word. Unassigned positions remain in the original list.
* The read-only `export-layout` endpoint binds each result to the project, module, image digest, window, source and catalog observations. Changing one of them invalidates previous region IDs and cursors. Reopen the map from the new catalog.

## Find the same call in both directions

In a supported ELF preview, open **Direct calls in ranges → Outgoing**. Choose **Find in incoming** beside an instruction. The destination opens with one matching call, even if the same caller invokes it repeatedly. Select the source RVA to revisit that instruction. **Show all incoming calls** opens the first page of callers.

Each outgoing item returned by `GET /ranges` can carry an opaque `incoming_cursor`. Use it as `cursor` with the same project and module, the destination as `rva` and `direction=in`. The cursor restricts the incoming index query to that one record in this snapshot. Compare its source, site, target, instruction address, bytes, text, kind and decoder before showing a match. A stale cursor, an error or a mismatch leaves the call unconfirmed. With an older service that omits this field, use the normal incoming pages. These partial results are independent of the engine graph and do not establish execution.

## Reopen and check saved evidence

**Search by action.** In Questions, choose **By action**. Type a phrase such as *window size* or *размер окна*. A local English and Russian vocabulary suggests visible filters. Edit them before searching. Pick 1–3 sites on one page and click **Show nearby names**. For multiple matches, use **Choose this site**. Select 2–6 additional names and click **Check these calls**.

A client can send one to three groups of short words to `action-calls`. A search for window size can use the following JSON.

```json
{"groups":[["window","screen","display"],["size","resolution","dimension"]],"limit":24}
```

Every group needs one literal substring in the **same imported symbol**, ignoring ASCII case. The service accepts one to four distinct words per group, each 3–24 lowercase ASCII letters or digits with a leading letter. This finds candidates only. A library name, a version string or another call cannot supply a missing term. Keep `groups` and the optional `module` unchanged for each subsequent page. Choose a specific call site before checking a path. An empty page can reflect limited coverage or missing names.

**Notes.** Saving a note requires its latest integer revision. A new import with a previous build inherits current notes only on identical modules at their recorded RVAs. Edit history stays with its project. A verified inherited note can include `origin_project` after checking up to 16 ancestors and archived revisions. If an earlier revision is missing, the origin can remain unknown. Saving an inherited note creates a local revision and clears its inherited marker. Check the provider before adopting an old conclusion.

**Places.** Selection and a saved instruction location are separate. A place binds the module, digest, function RVA, site and fingerprint. Use the current `expected` token to replace or forget it. A conflict calls for a refresh before retrying.

Studio keeps a separate last selection for each project. Opening A, jumping to B and returning to A can leave several saves queued. Only a newer position in the same project can supersede an unsent position. Switching back to A without choosing a new location keeps both selections. Navigation history in the current window has a separate lifetime.

**Back** and **Forward** restore the link direction and the selected line or instruction. Studio checks the module digest, function RVA and instruction bytes first. For a source line it also compares the text and mapped addresses. History keeps at most 4,096 characters and 32 instruction references per selection. Larger selections remain temporary. If the graph revision or first page cursor changes, Studio starts at the first page of links. For a supported ELF preview with a checked unwind range, use **Remember place** to reopen an instruction after restarting. The regular project selection records the module or function.

**Function questions.** Ask about a path, return, rounding or field with `question`. Save the reviewed request through `questions` with the answer token as `expected`. **Saved questions** shows **Evidence changed · check again** when tracked dependencies differ. These can include the function, note revision, group assignment, path bindings or search counts. Opening the question requests current evidence. The private list returns the token reconstructed from the saved request, dependency version and receipt. **Saved locally** requires a matching answer. If the evidence differs, review `scope_key` and `limit_keys` before saving again. The portable report omits this token.

Progress in the same phase can change the answer. **Saved snapshot** marks an answer displayed before the latest batch. The batch may concern an unrelated function. Use **Check again** to compare the new answer with the saved receipt. **Save if still current** asks the service to validate the displayed evidence before writing. A conflict preserves the previous record. Completing a batch leaves a stopped question stopped.

**Read the widths separately.** A single High P-code load can represent several machine instructions. For example, a two-byte read and a one-byte read can feed a three-byte value. The linked instruction shows one part of the computation. The width of a later expression can also exceed the destination register width. Inspect both the instruction and the use before deciding whether a source declaration is plausible.

**High P-code input** describes the width and sign used by a particular operation. Follow its link to the corresponding instruction. A 16-bit operand in a lifted comparison can map to an instruction comparing two 32-bit registers. Look for masking or extension before the comparison. The original parameter could have a different width or contain several fields.

**Follow one parameter.** When the inspector shows an observed address use with a matching High P-code load or store, choose **Find reads and writes**. The question keeps the module, function and parameter and leaves the offset open. Two parameters at the same offset get separate results. A structure passed by value can also be accessed via an address. The operation alone cannot recover its original declaration.

**Call paths.** The API at `1174b2a` can save a selected call and 2–6 distinct additional names. Supply `module`, `symbol`, `anchors` and the exact `selection` with `owner`, `site` and `thunk` to `call-context`. Send that request as `query` and the returned token as `expected` to `call-checks`. The service recomputes the answer. A changed token or revision can produce HTTP 409. Reopening checks the digest and exact indexed call. An unavailable site requires a new lookup.

Use **Save path check** and reopen it through **Saved questions** → **Saved call paths**. Reopening restores the names and location, even for an entry already on screen. A stale entry reads **Index changed · check again** and displays **The index changed since the last save.** when opened. The detail includes the current index revision for this check. A revision change retires the displayed path and its links. Choose **Check these calls** to evaluate the current path before saving.

The `stale` flag compares recorded dependency versions. Call checks include the project's catalog state and the selected module's range and import progress. Since `0e7aae9`, `call-check/2` also tracks skipped and limited ranges. Older `call-check/1` receipts therefore show as stale even under the same project profile. A fresh flag means tracked inputs match. Each call receipt has scope `selected-static-path`, `partial=true`, `runtime="unknown"` and `global_unique=null`. A matching path establishes neither execution nor uniqueness.

Saving the same question updates its receipt in that project. For a selected call, changing the order of the same additional names retains the saved ID. Export a report before refreshing a result if you need to compare its earlier public observations.

**Returning from an instruction.** For a search by action, Back looks up the same page and keeps up to three selected sites in history. The selected site must still match the project, module, digest, function, instruction, thunk and name. If another selected site is no longer on the page, check the remaining selection. **Compare sites** reloads the nearby names on request. **Check these calls** tests the selected path again. Restoring the names never reuses a path answer.

### Check argument calculations on a selected path

After checking an x86-64 ELF call path, choose **Check argument calculations**. The client requests the current unwind preview for each distinct witness range, at most two sequential reads. A range must still match the module, image digest, fingerprint and decoder. Each named call must match its instruction bytes, import stub and single candidate export. A changed or incomplete match stops the check. An empty result means that this narrow calculation pattern could not be verified.

The supported pattern reads a signed 32-bit stack value, converts to binary32, multiplies by a read-only binary32 constant and truncates to an integer argument in the same straight-line segment as the selected call. The links open the corresponding instructions. An earlier pointer is shown only when the earlier call, branches and intervening calls agree with this path. This does not prove a write, a runtime input or the identity of an object. The number checker is an illustration with explicit rounding assumptions. It runs locally and does not execute the imported program.

In **Check number**, enter one or two int32 values. Each result shows the inclusive input range that produces it under the stated rounding mode, with the nearest examples outside that range. The calculation uses monotonicity of the fixed-factor expression. It checks each side separately, including a negative multiplier and out-of-range neighbors. With two different inputs that give the same result, follow an argument link to the first step at which they coincide. This can be the initial float32 conversion, multiplication or truncation.

Cancelling the check leaves the path available. The additional listing, calculations and trial inputs stay out of saved path records and exported reports. Recheck them on demand after reopening.

## Export and verify

**Export report** produces `rmx-deep-manifest-v1` JSON. It records the profile, summary, selected location, inventory digest over sorted image identities (SHA-256, architecture and format), up to 10,000 module observations, up to 20 incoming and 20 outgoing references for the selection and up to 20 saved receipts of each kind. Check the clipping and `more_*` flags. Whole sections can be omitted to meet the 16 MiB limit.

The report excludes file contents, source, pseudocode, names, paths, note text, private question text and conversations. Treat remaining digests, locations and relationships as potentially sensitive. Keep exports local.

Open the target project and choose **Check a saved report** → **Choose report**. Verification checks the inventory digest and rereads the matching local image bytes. Read `matches` and `profile_matches` separately, then inspect `missing`, `extra`, `unavailable` and `changed`. Matching images can use different profiles. Verification covers retained native images. It cannot validate every original folder entry, replay a conclusion or restore annotations.

With the same images, local bytes and analysis profile, review **Differences in counts**. Expand the panel if it is closed. The left column comes from the selected file. The right column is a snapshot taken when this check began. A background job may since have advanced. Counts in the file remain unverified claims. Two sets of identical counts can describe different observations.

New v1 reports add `summary.early` for loader information. The verifier accepts older files without this section. It returns comparable counters as pairs of decimal strings in the optional `progress` field. Invalid or missing groups are omitted. The body outcomes must sum to the number of known functions, and the assigned and unassigned byte counts must sum to the size of the executable ranges.

Read `early.range_modules` and `early.import_modules` before interpreting direct and imported calls. A zero denominator means the counter is unavailable. Studio displays a dash in that case. `early.foreign_modules` counts modules whose saved range observations require another decoder profile. The loader catalog may still be usable. Range comparisons require the same decoder profile and observations on both sides. Opening the report preserves the old index. To inspect an earlier pass, use the corresponding offline decoder build on a project copy.

## Local API map

The [authenticated Studio router](../port/independent/service/deep_api.py) uses `/api/deep`. List projects with `GET /api/deep`, preview the active project with `GET /api/deep/recent`, check space with `GET /api/deep/capacity`, and create a selection with `POST /api/deep`. The space check returns `free` as a decimal string to preserve exact bytes. The policy fields `reserve`, `overhead`, `probe` and `copies` are positive integers. The table gives paths relative to `/api/deep/{pid}`.

| Method | Paths |
| --- | --- |
| GET | project status at the base path, `/modules`, `/files`, `/jobs` |
| GET | `/catalog`, `/export-layout`, `/starts`, `/missing`, `/ranges`, `/api-calls`, `/preview`, `/classes` |
| GET | `/functions`, `/function`, `/history`, `/declarations`, `/groups` |
| GET | `/edges`, `/call`, `/route`, `/trace`, `/questions`, `/call-checks`, `/call-checks/{qid}`, `/compare`, `/report` |
| POST | `/chunks/{index}`, `/activate`, `/revision`, `/start`, `/pause`, `/resume`, `/cancel` |
| POST | `/select`, `/note`, `/place`, `/forget-place`, `/declarations` |
| POST | `/label`, `/labels`, `/fragment`, `/frame-route`, `/question`, `/questions`, `/action-calls`, `/call-context`, `/call-checks`, `/verify` |

For paged lookups, keep the same project and filters and send the opaque `next` value as `cursor`. Refresh from the first page if the snapshot changes. Jobs use a numeric `after` value from `next` and `direction=asc` or `desc`.

See the tests for [revisions](../tests/test_deep_revisions.py), [page commits](../tests/test_deep_store.py), [legacy ranges](../tests/test_deep_range_imports.py), [note origins](../tests/test_deep_note_origin.py), [questions](../tests/test_deep_questions.py), [saved calls](../tests/test_deep_call_context.py) and [API behavior](../tests/test_deep_api.py).
