# dupguard · real-time repetition guard for DeepSeek Harness

[中文](README.md) | English

This fork monitors tool-call arguments and long runs of invisible characters. Thresholds depend on the length of the repeating unit. On a hit, the resident plugin stops generation and injects recovery guidance into the current session. Settings provides controls and recent records.

## Compatibility

Verified with DSH 0.3.0-rc.1 through source review and automated checks. Desktop testing is pending.

## Install

Use DSH 0.3.0-rc.1 and Node.js `^24.22.3 || >=26.13.1`. For a Web profile, run

```sh
dsh plugin --profile web add github:iBobby-DSH-Plugins/dsh-dupguard
```

For Desktop, add `https://github.com/iBobby-DSH-Plugins/dsh-dupguard.git` in Plugin Manager. Restart the host and open Repetition Guard in Settings. This fork does not register a decision popup or session header controls.

## This repository: a fork tuned for one machine's incidents

This repository forks [zqh260619/dsh-dupguard](https://github.com/zqh260619/dsh-dupguard) (MIT; upstream attribution and licence preserved). See [README.md](README.md) for the rationale and replay data in Chinese.

Differences from upstream defaults: tool-call arguments are monitored (`monitorToolArguments: true`), whitespace is not stripped (`stripWhitespace: false`), `ignoredChars` adds `=`, repeat counts follow the length table `1:100, 2:51, 3:34, 4:26, 5:21, 6:18, 7:15, 8:14, 12:12, 32:10, 64:8, 128:6, 256:5` (max unit 256), the decision card and popup notices are off (`stopDecision: false`, `notifyOnStop: false`, with the `shell.overlay` popup removed), automatic next-step recovery injection is on (`autoContinueOnStop: true`, injecting concise JS replacement guidance on every stop — adding `.padStart`/`.padEnd` only for space repeats — plus 3 complete `run_code` examples once per uncompacted context and again after context compaction), and a new invisible-character run guard (`whitespaceRun: 200`, 0 disables) cuts any block that ends with 200 consecutive spaces, tabs, newlines or zero-width characters — whitespace floods with no repeating unit are invisible to unit-based detection. The decision-card stage now judges whitespace hits by the invisible-character share of its window instead of exact unit counts. All defaults live in `FORK_DEFAULTS` at the top of `lib/engine.js`; set `DSH_DUPGUARD_UPSTREAM_DEFAULTS=1` to get the upstream defaults back.

On a full replay of this machine's 637 session logs through the real engine (158,542 blocks): 26 of 28 real degeneration events are cut, the 2 misses are short self-recovering blips, and 0 of the remaining blocks are cut. Do not install together with upstream `dsh-dupguard`. Run `npm test`; `npm run e2e:mock -- --dsh-home <isolated home> --profile <profile with this fork>` exercises a real host.

## Configuration

The resident plugin uses `FORK_DEFAULTS` in `lib/engine.js`. Adjust detection in Settings. Legacy notice options in the table describe engine configuration only. The dynamic entry has no settings panel or automatic recovery.

| Option | Default | Description |
| --- | --- | --- |
| `threshold` | `10` | Trigger threshold with `>=` semantics (simple mode stops on the 10th repetition). Range 2–1000. **Shown on the settings page in simple mode only**; under `table`/`module` it is only the fallback value |
| `thresholdMode` | `'table'` | `simple` fixed threshold / `table` per-length table / `module` **advanced mode (experimental; a safety confirmation pops up when it is selected)** (settings-page dropdown). `simple` builds no table and takes the original fast path |
| `thresholdByLength` | `FORK_DEFAULTS` | Per-length table for `table` mode: the settings page shows a **three-column table** (start, read-only / end / count, 1–16 rows; the first start is 1 and each later start = the previous end + 1), stored as `"<end>:<count>[, …]"`, e.g. `1:40, 2:30, 8:12`. **The last row's end = the maximum detection length**; the old `*:<count>` form is still accepted (migrated to the last row) |
| `advancedThresholdFile` | `''` | **Experimental**: path to the JavaScript file used by `module` mode; it exports `repeatCount(length) -> count` (synchronous). The file runs inside the host process, and selecting advanced mode pops a safety confirmation; see "Advanced" |
| `minUnitLength` | `1` | Minimum repeat unit length, range 1–4096. **In table mode this is a derived value**: it equals the table start (fixed at 1) and is written back to the document by the plugin; you cannot type it in |
| `maxUnitLength` | `256` | Maximum repeat unit length, range 1–8192. **In table mode this is a derived value**: it equals the last row's "end" and is written back by the plugin; you cannot type it in |
| `detectionWindow` | automatic | **Derived value (read-only)**: computed by the plugin and written back to the document; hand-written values are ignored. Formula in "Detection window (derived automatically)" |
| `skipCodeBlocks` | `true` | Master switch for code-region tiering. **⚠ Hidden on the settings page: `false` ≡ `codeBlockMultiplier: 1`**, so express it with the multiplier instead; the key in old configs still behaves as before, and **changing the multiplier clears it automatically** |
| `codeBlockMultiplier` | `4` | Threshold multiplier **applied uniformly inside code regions (fenced / inline / indented)**; labelled "code threshold multiplier" on the settings page. Three tiers: **≥2** judges at "threshold × multiplier" (the higher, the fewer false kills, and the later a runaway loop is caught); **1** is as strict as outside code; **0** disables detection inside regions entirely (and does not stitch regions to their surroundings). Range 0–100 |
| `stripWhitespace` | `false` | Remove whitespace / newlines before detection, so separated repetition such as `x x x` or `x\nx\nx` is recognised |
| `ignoredChars` | `['-', '\|', '=']` | Per-character ignore list (Markdown table separator rows are not counted). Entries must be **single characters** (by Unicode code point); multi-character or empty entries are dropped at runtime with a warning. **On the settings page this field shares one input box with the next one** |
| `ignoredSubstrings` | `[]` | **Substring ignore list (multi-character)**: whole-literal matching (case-sensitive, no regular expressions); a match is **removed as a whole first**, then whitespace stripping and the per-character rules apply, with longer substrings taking priority. Each entry ≤ 64 code points, at most 64 entries. **Cost**: to match across deltas, each block keeps (longest substring − 1) characters out of detection. **On the settings page this field shares one input box with the previous one**: one code point that is not whitespace ⇒ goes to `ignoredChars`; anything else (multi-character substrings, single whitespace characters) ⇒ goes to `ignoredSubstrings`; separate multiple entries with spaces / commas (`- \|` adds two entries, `-\|` is one substring) |
| `monitorReasoning` | `true` | Also monitor reasoning text; set to `false` to detect visible output only |
| `monitorReasoningFillers` | `false` | Master switch for the reasoning filler-word alert; off by default; warning only, never stops |
| `reasoningFillerPatterns` | `hmm, wait, hold on, actually, alternatively, let me` | Only these literals are checked; comma/newline/semicolon separated, at most 16 patterns of 64 code points, case-insensitive; English patterns use word boundaries (`wait` does not match `await`); empty disables detection |
| `reasoningFillerThresholdPerK` | `15` | Frequency threshold (occurrences per 1k chars); reuses `detectionWindow`, evaluates after at least 200 chars; reaching it only shows a warning suggesting context compression or a new session |
| `monitorToolArguments` | `true` | Also monitor tool-call arguments (repeated characters are common in JSON / base64; on by default) |
| `fixStandingMountConflict` | `true` | standing-mount conflict patch (on by default; **the defect was reproduced on `0.1.1-rc.1` / `0.1.2-rc.1`**, later versions were not tested one by one; code constant only, see "Limitations") |
| `notifyOnStop` | `false` | Whether to raise a global notice on stop (see the next section). Turning it off only hides notices; stopping behaviour is unchanged |
| `systemNotify` | `false` | Whether to **also send a system notification** on stop or filler-word alerts (browser Notification → Windows notification area / macOS Notification Center). Only fires while the DSH page is **not in the foreground** (tab in the background, window minimised, or window unfocused); the title and body are fixed text (no workspace path, session name, pattern or repeated content); the first time you turn it on the browser asks for permission. Requires the DSH web page to be open (a background tab is enough) |
| `persistStopLog` | `true` | Whether to write **stops** to `~/.dsh/dupgard/stops.jsonl`, **allow-to-continue** choices to `allows.jsonl`, **filler alerts** to `fillers.jsonl`, and the **latest session density** to `session-density.json` in the same directory (logs rotate after 2MB; **npm/resident build only**, one switch controls all four). **Redacted by default** for logs (no repeated content / session title / workspace path / filler patterns); set `DSH_DUPGUARD_STOP_LOG_REDACT=0` to record full content; the density cache stores only density and configured filler words and is not affected by field redaction. `DSH_DUPGUARD_STOP_LOG=off` is the higher-priority master switch. See "Stop, allow-continue and filler-alert records" |
| `stopLogFullContent` | `false` | Whether to record the full repeated text, session title, workspace path, allow-lists and filler patterns in the logs; use only for debugging. `DSH_DUPGUARD_STOP_LOG_REDACT` takes precedence (`1` forces redaction, `0` forces full content). The settings-page recent records viewer also cleans old full records according to the current mode |
| `stopDecision` | `false` | Master switch for the threshold decision card. With the notice channel available, hitting the threshold only raises a notice (**output keeps streaming**); you choose stop now / allow to continue. Off → legacy "stop at threshold" |
| `pauseDecisionOutput` | `false` | **Pause display** (optional; npm build + notice channel): the chunk containing the hit is held until you decide; server-side compute is not paused. For large-chunk / bursty local models |
| `localNoForcedStop` | `true` | **No forced stop for local models**: when the provider is in the local list below, only the decision card is shown and **nothing stops automatically**; you can still use "Stop now". Turn it off to auto-stop local models at threshold × multiplier. Without a notice channel, a hit never stops either |
| `localProviderIds` | `'ollama,llama.cpp,llamacpp,llama-cpp,lmstudio,lm-studio,localai,vllm,sglang,mlx,tabby,koboldcpp,text-generation-webui'` | Comma/space separated local provider ids (covers common local inference servers by default); used to tell local / no-API-cost calls apart. Add your custom provider id if needed |
| `decisionTimeoutMs` | `4000` | Minimum reaction time (ms, 1000–15000, step 500): an automatic stop cannot happen earlier; output does not pause by default (with pause-display on, the hit chunk waits for your decision) |
| `stopAtMultiplier` | `2` | Auto-stop multiplier (2–10): stops only when the actual repeats reach threshold × this value **and** the minimum reaction time has passed; if the repetition breaks first, the decision is cancelled |
| `continuePrompt` | `'请从中断处继续，不要重复之前的内容。'` | User message text injected into the session when the user clicks "send continue prompt" in the notice (≤ 500 code points; empty falls back to the default) |

## Advanced

**Semantics of per-length counts**: detection evaluates `need(p)` for **each candidate period p**, and a periodic text is also a legitimate repetition at
**integer multiples of its period**. Therefore **raising only the count for length 1 usually does nothing** (the same `aaaa…` also matches at p=2, 3, …); to genuinely relax short strings you must raise
every small period that can match, e.g. `1:40, 2:40, 3:40, *:10` (39 identical characters do not trigger, 40 do); conversely, long units only need
fewer counts to take effect on their own (if the module returns "length ≥ 20 → 3", a 20-character unit repeating 3 times opens the decision card; without a channel it stops).

**Priority and fallback chain**: `module` loads successfully ⇒ use the module; `module` fails ⇒ **base `threshold`** (one warning, no silent fallback to the table);
`table` looks up each item ⇒ if uncovered use `*` ⇒ otherwise `threshold`.

**Per-length table mode**: the candidate range is decided entirely by the table — **the minimum unit length is fixed at 1 and the maximum unit length = the last row's end**, both derived values
(written back to the document, shown only in the diagnostics line at the bottom of the settings page); the only number editable in that tab is "threshold multiplier inside code blocks". Only when you need more tiers (> 16 rows),
non-monotonic rules or a formula (e.g. `max(3, ceil(200/p))`) must you switch to a module.

**Module mode (experimental)**: the argument is the **cleaned** unit length (Unicode code points) and it returns the required number of consecutive repeats
(integer 2–1000; < 2 or non-integer ⇒ no detection at that length); it must return synchronously. At host start and on settings change it prints a "count policy" summary
(mode, number of covered lengths, count range, longest span) — use it to confirm that the module is really in effect.

> **Settings as an experimental feature**: the dropdown shows `高级模式（实验性）` (advanced mode, experimental). **Switching to advanced mode from any other mode pops a risk confirmation**
> (the same pattern as DSH's "full permissions" dialog): you must tick "I understand the risks and want to continue" before "enable advanced mode" is clickable;
> cancelling keeps the previous mode and writes no settings. Re-selecting while already in advanced mode does not pop it again; leaving and re-entering does.

> ⚠ **Safety note**: the module file is **executed inside the DSH host process** and has the same permissions as DSH — it can read and write files, make network requests or execute
> arbitrary code; the plugin **cannot validate the file contents**, so only point it at sources you fully trust. Any extension works: `.js` / `.cjs` are safest;
> `.mjs` relies on the runtime's `require(ESM)` support (**built in for Node ≥ 20.19 / ≥ 22.12**; older versions fall back and warn);
> **other extensions (such as `.txt`) are also loaded as CommonJS by Node**; `.json` is data only and parsed as JSON, so it cannot export a function.
> Keep it synchronous, cheap and free of side effects: the plugin only clamps the return value, and falls back to the base threshold if loading or calling fails.

**Functional equivalences** (once you know them, you need not agonise over which one to use):

| Equivalence | Explanation |
| --- | --- |
| `skipCodeBlocks: false` ≡ `codeBlockMultiplier: 1` | Both mean "inside blocks is as strict as outside". The toggle is hidden; express it via the multiplier (**0** = no detection inside blocks / **1** = tiering off / **≥2** = relaxed to "threshold × multiplier"), and changing the multiplier clears the old key automatically |
| Single-row table `N:C` ≡ simple mode `threshold: C` + `maxUnitLength: N` | A single-row table's candidate range is just 1..N with a constant count C, and the derived window is the same |
| Constant module `() => C` ≡ simple mode (threshold C) | The module merely expresses the count as a function |
| Step module ≡ per-length table | Tables are capped at 16 rows and must cover contiguously; only more tiers, non-monotonic rules or formulas force a module |
| Single-character `ignoredSubstrings` entry ≡ `ignoredChars` entry | For a single non-whitespace character both **detect the same result** (removal works per character, so the order does not matter), which is why **the settings page offers one input box**: one code point and non-whitespace goes to the character list, everything else to the substring list; the character list is a convenience that is on by default, the substring list additionally supports multi-character substrings |
| `*:<count>` in `thresholdByLength` | Compatibility for hand-edited configs only: the settings page only produces contiguous tables (never `*`) |
| Hand-written `detectionWindow` value | Overwritten by the derived value (the host does not read it); the settings page no longer offers an input |

**Which one to use**: one threshold is enough → **simple mode**; a few tiers and no code → **per-length table**; a formula / non-monotonic rule / long plateau →
**advanced mode (experimental, requires the safety confirmation)**.

**Trial-run it in an isolated environment first (strongly recommended)**: the advanced-mode module runs **inside the host process, with the host's permissions**, so before putting it into a real profile
trial-run it with the sandbox that ships with this repo — it loads the module in a restricted child process, reuses the plugin's real counting code and prints the effective count for every length:

```powershell
npm run sandbox:module -- <your module file>        # file writes / child processes denied, infinite loops cut by a timeout, network unrestricted (see below)
npm run sandbox:selftest                            # verifies the expected verdicts of six built-in samples (CI runs it too)
```

The full "three-layer isolation" recipe (sandbox trial run → dedicated profile + throwaway workspace → separate `DSH_HOME` / WSL) is kept in local-only advanced-mode notes and is not published with the repository; the **dedicated profile (`advtest`) and throwaway workspace are already provisioned** — start it with `powershell -File tools\run-advtest.ps1`
(the script clears variables such as `DSH_PROFILE_DIR` inherited from the current DSH session — otherwise the plugin reads the settings of **another profile**, which in practice overwrote the mode to `table`).
Measured effective parameters: `模式=module｜覆盖长度 1000 种｜次数区间 3–20｜最长跨度 3000 字符` (mode = module, 1000 lengths covered, counts 3–20, longest span 3000 characters — exactly the sample module's return values ⇒ the module really was loaded by the host and drove the policy).

**Code-region detection (fenced / inline / indented, all alike)**: all three region kinds use the same
threshold `threshold × codeBlockMultiplier`, with priority **fenced > indented > inline**:

> **What about "long non-faulty repetition" inside code blocks (box drawing, separators, ASCII art)?** Use `codeBlockMultiplier`, **do not** add characters to the ignore list —
> the ignore list is **global** (it would also hide real faults such as "the model spinning on symbols"), whereas the multiplier only affects code regions. Measured (`npm run audit:false-positives`
> wraps real repository sources in fences and replays the detector): the default config false-kills 2 of 260 files (a `─` box-drawing run and a stretch of `a`); adding **any** symbol character
> (`= * / . # _ ~ + 0 1`) to the ignore list **reduced nothing at all**; raising the code multiplier from 3 to **4** (today's default; in-code threshold 30→40) brought it down to **0**.

| Region | Enters | Exits / boundary |
|---|---|---|
| **Fenced code block** | line start ≤3 spaces + ≥3 consecutive backticks or `~` (followed by an info string) | a run line of the same character, at least as long as the opener (whitespace only after it); **if unclosed, it extends to the end of the block** |
| **Indented code block** | line start indented ≥4 (a tab counts as 4, `\r` is not counted) **and the previous line is blank**, and the previous non-blank line is not a list-item / block-quote start | the first line that is non-blank and indented <4; blank lines inside the block do not end it. **Indentation after a list item and paragraph continuation lines do not count as code** (a conservative rule that avoids misjudgement) |
| **Inline code** | opened by 1–64 backticks (1, 2, … up to 64 all work) | it must be closed **on the same line** by a backtick run of **equal length**; a newline / more than 256 characters retained / end of block without closure ⇒ **the opener counts as plain text** and the content is detected as usual |

- with multiplier `0`, nothing inside the three region kinds is judged, and **region boundaries clear the detection buffer** (text on either side is not stitched into artificial repetition) —
  that is the price of "no false kills however long the code is"; the default `4` still catches runaway loops at "threshold × 4";
- backticks / indentation inside a fence do not open another region; a ```` ``` ```` indented by 4 spaces is not a fence either (it stays inside the indented code block);
- **CRLF-compatible line endings**: `\r` counts as whitespace (not part of indentation), so fence closing lines, blank lines and indented code blocks in `\r\n` documents are judged correctly line by line;
- inline regions need **bounded retention** (at most 256 characters after the opener are withheld from emission), so single-line inline code longer than 256 characters is judged as plain text
  (a known limitation, see below); an unclosed backtick warns once in the host log;
- if an old config explicitly set `skipCodeBlocks: false`, the settings page shows a one-time hint below the multiplier row (equivalent to multiplier 1).

## Detection window (derived automatically)

`detectionWindow` is computed by the plugin from the current parameters and equals exactly the "strictest repetition span" (**the formula appears only in this section**):

```text
required   = max(plainSpan, policySpan)
plainSpan  = max(threshold, threshold × codeBlockMultiplier) × maxUnitLength
policySpan = max over p of ( p × need(p) × code-region multiplier )
value      = clamp(required, 64, 1048576)
```

- simple mode uses `plainSpan`; policy modes (`table` / `module`) use `policySpan` — **the base threshold is not added on top** (the base threshold only applies when the table does not cover
  a length and there is no `*`, and its contribution is already counted in the policy table);
- with multiplier `0` (no detection inside blocks) it counts as 1;
- policy-mode example: `1:20,2:15,10:10,20:5,*:3` + max unit 1000 + multiplier 0 → **3000** (`*:3 × 1000`),
  not `10 × 1000 = 10000`;
- the result is clamped to **64–1048576**; when clamping happens the settings page separately shows `⚠ 自动窗口需要 N 字符，已达上限 …` (the auto window needs N characters, which exceeds the cap), in which case lower the threshold / code multiplier /
  maximum unit length (or the policy span) — the window itself is not an adjustable option;
- the three derived values are `detectionWindow`, and in table mode `minUnitLength` (= 1) and `maxUnitLength` (= the last row's end); every time settings take effect they are
  **written back to the settings document**, so the config file and the UI show the same, actually effective values;
- the settings page offers no input box and no dedicated row (an uneditable placeholder only makes the UI noisier); the numbers are folded into the diagnostics line at the bottom: `table` mode shows
  `自动派生：检测窗口 9000 · 最大重复单元长度 1000（末行决定）` (auto-derived: detection window 9000 · max repeat unit length 1000, decided by the last row), while `module` mode shows the window value the host wrote back to the document.

## How it works

1. **Intercept**: listen to the `llm/stream` waterfall event (wrapping every streaming model call) and return a wrapped `AsyncIterable`; chunks are accumulated by `chunk.index`,
   so interleaved multi-block output does not interfere.
2. **Cleaning / ignore lists**: first remove whole substrings from the substring list (longest first; tails spanning deltas are covered by the flush at block end) → then strip whitespace (can be disabled) →
   finally remove ignored characters one by one. With the substring list enabled, each block keeps at most (longest substring − 1) characters out of detection.
3. **Tail detection**: run **tail-consecutive-repetition detection** on the cleaned buffer — a trigger happens when the text ends with a run of at least `need(p)` consecutive repeats
   of a unit whose length is `minUnitLength`..`maxUnitLength`. A repetition loop shows up as **a consecutive repetition at the tail** of the streamed output, so tail detection catches it while it happens,
   and it also avoids the false positives of whole-window word-frequency counting (such as the frequent Chinese particle "的").
4. The guard stops the stream on a hit by default. It closes open blocks, emits a stop finish, and returns the upstream iterator without aborting the agent's step signal. The resident plugin can then steer the next step.

## What gets stopped

Outside code, the default table stops a repeated single character at 100 copies and a two-character unit at 51 copies. The independent invisible-character guard stops a run of 200 invisible characters, even if they do not form a repeated unit. The same checks apply to monitored tool arguments.

## Stop, allow-continue and filler-alert records (persistent log, npm build only)

The npm/resident build writes three JSONL files (stops and allows share the same fields/format; filler alerts have their own fields):

- `stops.jsonl`: every **actual stop**;
- `allows.jsonl`: every **Allow to continue** choice on a decision card (`decision` is `allowed`);
- `fillers.jsonl`: every reasoning filler-word alert that reached the threshold (`kind` is `filler`).

Default locations:

| File | Windows | macOS / Linux |
| --- | --- | --- |
| Stops | `%USERPROFILE%\.dsh\dupgard\stops.jsonl` | `~/.dsh/dupgard/stops.jsonl` |
| Allow-continue | `%USERPROFILE%\.dsh\dupgard\allows.jsonl` | `~/.dsh/dupgard/allows.jsonl` |
| Filler alerts | `%USERPROFILE%\.dsh\dupgard\fillers.jsonl` | `~/.dsh/dupgard/fillers.jsonl` |

- With `DSH_HOME` set all go under `$DSH_HOME/dupgard/`; the web and desktop profiles share them.
  - `DSH_DUPGUARD_STOP_LOG=<path>` changes the stop log location; allow-continue, filler logs and the density cache are always `allows.jsonl` / `fillers.jsonl` / `session-density.json` in that file's directory. `DSH_DUPGUARD_STOP_LOG=off` disables all four (`0` / `false` / `no` also work).
  - The settings page has a **Record stop / allow / filler logs** switch (`persistStopLog`, on by default), **controlling all three log files and the density cache**; `DSH_DUPGUARD_STOP_LOG` is the **higher-priority master switch**. The **full-content** switch below it (`stopLogFullContent`) uses the same risk dialog as advanced mode (warning, acknowledgement checkbox, cancel/confirm); when off, recent records show only summaries.
- The same tab shows the latest records from `stops.jsonl`, `allows.jsonl` and `fillers.jsonl` (up to 10 each); all three sections are **collapsed by default** and expand on click, keeping the page compact; when logging is off it says so, and redacted mode hides sensitive fields even if an old record was written in full. Invalid lines/read failures produce a health hint; **Clear logs** removes active logs, `.1` rotations and same-name `.bak-*` backups.
  - **Privacy (redacted by default)**: logs stay local (on POSIX the directory/file are created as `0700`/`0600`); by default they do not store repeated content, session title, workspace path, allow-list entries or filler patterns — only lengths/counts/parameter numbers. Enable "Record full content (privacy risk)" with confirmation in the settings page or set `DSH_DUPGUARD_STOP_LOG_REDACT=0` only while debugging (clear logs before sharing or screenshots). `session-density.json` separately stores configured filler words and the latest density, never answer text. See [Privacy, safety and scope](#privacy-safety-and-scope).
- Each file rotates to `.1` after **2MB**.
- Every record carries `schemaVersion: 2` and an `eventId`; a decision's stop and allow share one ID, and a filler alert shares its ID with its outcome record. Dismissals and priority replacements append a `filler-outcome` record without modifying the detection line.
- Independent of the notice toggle: with `notifyOnStop` off no notice pops, but actual stops and filler alerts are still recorded. An allow-continue record is written only when a decision card appeared and Allow succeeded. Write failures degrade silently and **never affect stopping, decisions or alerts**.
- **The dynamic plugin build `plugin/host.js` does not write logs**: a dynamic Cordis code body cannot `require('fs')`; use the npm/resident install for persistence.

Fields per line (in the default redacted mode `unit` / `sessionTitle` / `workspacePath` / `workspaceTitle` / filler `hits` are `null`, and `params` omits allow-lists and the advanced-module path):

| Field | Meaning |
| --- | --- |
| `time` | ISO timestamp |
| `version` | plugin version that wrote the record |
| `schemaVersion` | log schema version, currently `2` |
| `eventId` | correlation ID: stop/allow for one decision share it; a filler alert and its outcome share it; legacy records use `null` |
| `sessionId` / `sessionTitle` | session id and title (`null` when the title cannot be resolved) |
| `workspacePath` / `workspaceTitle` | workspace path and name (same fallback) |
| `provider` / `model` | the model call involved |
| `unit` / `unitLength` / `truncated` | matched unit for stops/allows (truncated at 200 characters) |
| `count` / `span` / `source` / `code` | repeat count, span, channel, whether inside a code region |
| `decision` | stop source: `user` / `auto` / `threshold`; always `allowed` in `allows.jsonl` |
| `heldMs` | milliseconds from the decision card appearing to the user action / automatic stop |
| `kind` / `hits` / `hitsCount` | filler log only: `kind=filler`, pattern/count array (or `null` when redacted), number of patterns |
| `status` / `outcome` | filler log only: initial pending state; user dismissal is `dismissed`, stop/decision replacement is `replaced`; outcomes are appended as `kind=filler-outcome` |
| `windowChars` / `observedChars` | filler log only: detection window and observed length |
| `params` | detection parameter snapshot (threshold / window / code multiplier / allow-lists / filler threshold) |

Examples (stop + allow continue + filler alert):

```json
{"time":"2026-10-22T10:20:07.123Z","version":"1.16.5","schemaVersion":2,"eventId":"dupguard-decision-xxx","redacted":true,"sessionId":"session-xxx","provider":"deepseek-official","model":"deepseek-flash","unit":null,"unitLength":2,"count":10,"span":20,"decision":"auto","heldMs":4000,"source":"text","params":{"threshold":10,"minUnitLength":1,"maxUnitLength":80}}
{"time":"2026-10-22T10:20:08.123Z","version":"1.16.5","schemaVersion":2,"eventId":"dupguard-decision-xxx","redacted":true,"sessionId":"session-xxx","provider":"ollama","model":"gemma4:12b","unit":null,"unitLength":14,"count":10,"span":140,"decision":"allowed","heldMs":820,"source":"text","params":{"threshold":10,"minUnitLength":1,"maxUnitLength":80}}
{"time":"2026-10-22T10:20:09.123Z","version":"1.16.5","schemaVersion":2,"eventId":"dupguard-filler-xxx","redacted":true,"kind":"filler","status":"pending","sessionId":"session-xxx","provider":"deepseek-official","model":"deepseek-flash","hits":null,"hitsCount":2,"windowChars":3200,"observedChars":2800,"source":"reasoning","params":{"reasoningFillerThresholdPerK":40}}
{"time":"2026-10-22T10:20:10.123Z","version":"1.16.5","schemaVersion":2,"kind":"filler-outcome","eventId":"dupguard-filler-xxx","sessionId":"session-xxx","action":"dismissed","source":"user","elapsedMs":1200}
```

Quick look at the latest lines (PowerShell; one JSON object per line):

```powershell
Get-Content "$env:USERPROFILE\.dsh\dupgard\stops.jsonl" -Encoding UTF8 -Tail 5
Get-Content "$env:USERPROFILE\.dsh\dupgard\allows.jsonl" -Encoding UTF8 -Tail 5
Get-Content "$env:USERPROFILE\.dsh\dupgard\fillers.jsonl" -Encoding UTF8 -Tail 5
```

## Troubleshooting

Check the Settings footer (`设置通道：…｜构建 1.16.5｜自动派生：…`) for a ready channel and the host log for the active settings. If the old bundle still loads, confirm that only one dupguard entry is active and restart the host.

## Tests & development

```bash
npm test        # first validates the generated dynamic entry, then runs every suite (detector / decision / client / filler / notify / stop-log)
npm run build:host  # regenerate plugin/host.js after editing lib/engine.js (npm test checks it is up to date)
npm run stress  # four stress suites (including real dsh-llm end to end), see below
npm run stress:ci  # the three deterministic suites (without real dsh-llm); CI's stress job runs this
npm run verify  # one command: npm test + stress + sandbox:selftest + audit:markdown + audit:docs (gate before refactors/releases)
```

**Both entries share one detection engine.** The detection algorithm lives only in [lib/engine.js](lib/engine.js);
`lib/index.js` requires it, while `plugin/host.js` is generated by inlining the engine into
`tools/host-entry.template.js` (a dynamic Cordis code body cannot `require` dependencies). The first step of `npm test`
fails when the generated file is stale, so CI's `test` job guards both generation freshness and identical behaviour.

The same suites drive both entries (`plugin/host.js` is evaluated via `new Function`, `lib/index.js` is loaded via `require`), covering pass-through
integrity, every repetition shape, threshold boundaries, protocol closure, upstream `return()` calls, reasoning (on by default) / tool arguments (on by default in this fork), closing of unclosed tool-call
blocks, state isolation across calls, and the settings schema plus hot updates. `client.test.js` drives the settings-page component with a minimal React and DSH client stub and
compares 120 configurations of table parsing / max-unit-length / window derivation against the host implementation (cross-implementation drift guard).

**CI coverage** (`.github/workflows/`):

| Workflow | Trigger | Runs | Why split this way |
| --- | --- | --- | --- |
| `ci.yml` → `test` | push / PR | `npm test` on **Node 20 / 22 / 24**; on Node 22 also `npm run sandbox:selftest` (advanced-mode sandbox self-test) | plugin behaviour/version compatibility (the plugin supports Node ≥ 20, Node 18 unsupported); **DSH 0.3.0-rc.1 itself requires Node 24.22.3 / 26.13.1**; the sandbox only needs its verdicts checked on one version |
| `ci.yml` → `stress` | push / PR | `npm run stress:ci` (Node 22) | concurrency / worst-case scans / memory / chunking invariance / protocol interleaving / settings churn / high-frequency settings-page interaction — these test **invariants**, so one version is enough; about 48s locally |
| `ci.yml` → `docs` | push / PR | `npm run audit:markdown` + `npm run audit:docs` (Node 22, no dependencies; fetch-depth 0 for tags) | Markdown **rendering** health + CHANGELOG version/date/tag/duplicate-paragraph checks, README build marker, package/latest-version and config-filename consistency |
| `publish.yml` | `v*` tags / manual | `npm test` → **real DSH contract check** → `npm publish` | the real contract is coupled to the **upstream DSH version**, so it does not suit daily CI and acts as a **pre-release gate**: pinned DSH version (`DSH_GATE_VERSION`, currently `0.3.0-rc.1`; that version requires **Node 24.22.3 / 26.13.1**, so the workflow uses Node 24), installed best-effort (registry flakiness does not block a release); if installed it must pass, otherwise SKIP with an explicit log line |

> The real-contract suite picks its implementation layer automatically by upstream version: when `dsh-llm` provides `invariant`, that is used; otherwise it uses the real cordis Context
> `llm/stream` waterfall, and output goes through the real BlockAssembler; when neither is available it prints `SKIP` and exits 0.
> It probes `$DSH_LLM_DIR` → `$DSH_INSTALL` → `$DSH_HOME/profiles` → global npm → **in-repo `node_modules`** in that order,
> so after `npm install --no-save @deepseek-ai/dsh@<pinned version>` it can really run on any platform (CI included).
> The release pipeline sets `DSH_GATE_REQUIRE_REAL=1` when installation succeeds: in that case **having no real implementation layer available is an outright failure**,
> so the gate cannot silently stop working. Before bumping the pinned version, run `node tests/stress-real-invariant.mjs` locally once to confirm the upstream contract has not changed.

Four stress suites (`npm run stress`):

| Suite | Coverage |
| --- | --- |
| `tests/stress-host-adversarial.js` | boundaries / overlapping periods / chunking invariance / protocol interleaving / code regions (fenced / inline / indented) and the substring ignore list / settings churn / malformed input |
| `tests/stress-host-throughput.js` | throughput, worst-case scans, hit latency, memory, 200-way concurrency, parameter extremes |
| `tests/stress-client-ui.js` | settings page with 500 ignore-list entries, 1000 mixed operations, out-of-order write responses, churn, mount leaks |
| `tests/stress-real-invariant.mjs` | real DSH contract check (invariant or a real cordis waterfall + real BlockAssembler), 8 cases |

`tests/filler.test.js` covers filler-list parsing, word boundaries/case, frequency threshold, window reuse, reasoning-only monitoring, default-off behavior, and stop-priority suppression. `tests/notify.test.js` covers the full stop-notice path: queue limits and state transitions, workspace / session-title resolution (including Windows
path normalisation and degraded behaviour when services are missing), continue-prompt message construction (preferring DSH's `createUserMessage`, shaping it identically when absent),
the HTTP route's list / action / idempotency / cross-site rejection / invalid requests, and the end-to-end "a real stop → notice enqueued → user clicks send → host injects".

The last suite uses the locally installed `@deepseek-ai/dsh-llm` (probing `$DSH_LLM_DIR`, `$DSH_INSTALL`, `$DSH_HOME`, the global npm
installation, and **in-repo `node_modules`** in that order); when not found it prints SKIP and skips, so it is safe to run anywhere.

## Project layout

```text
.
├── plugin/
│   └── host.js                 # dynamic plugin form (cordis_define's code.host; generated by tools/build-host.mjs — do not edit)
├── locale/
│   ├── en.json                 # plugin-page strings (English; DSH requires en.json for localisation to be enabled)
│   └── zh.json                 # plugin-page strings (Chinese; selected automatically by UI language)
├── lib/
│   ├── engine.js               # detection engine (single source: edit detection logic only here)
│   ├── index.js                # entry orchestration (package.json main: apply / Config / test hooks)
│   ├── settings.js             # settings integration (schema / read-write / derived write-back / legacy settings channel)
│   ├── notify.js               # stop-notice channel (queue / metadata / HTTP route / continue instruction)
│   ├── log-reader.js           # read-only recent logs for the settings-page viewer (cleaned per current redaction)
│   ├── stop-log.js             # stop / allow-continue persistent logs (JSONL append / rotation / shared switch)
│   └── client.js               # browser-side settings page (ModuleLoader format, dsh.client entry)
├── tools/
│   ├── build-host.mjs          # generates plugin/host.js from lib/engine.js + template (--check is part of npm test)
│   ├── audit-docs.mjs          # docs consistency audit (CHANGELOG version/date/tag/duplicate paragraphs + README build marker)
│   └── host-entry.template.js  # dynamic-entry template (build input, not shipped in the npm package)
├── tests/
│   ├── helpers/report.cjs      # shared ok / bad / metric / summary helper for the stress suites
│   ├── helpers/host-harness.cjs # shared host stub (ctx + upstream stream + text chunks) for notify / stop-log tests
│   ├── detector.test.js        # end-to-end tests: both entries kept in sync + reasoning toggle + settings/Config integration
│   ├── decision.test.js        # threshold decision card: engine state machine + host integration (continuous output/stop/allow/two-condition auto-stop)
│   ├── client.test.js          # settings-page component tests: minimal React/DSH stubs + cross-implementation derivation matrix
│   ├── filler.test.js          # reasoning filler-word alert: list / word boundary / frequency / window / warning-only
│   ├── notify.test.js          # stop-notice tests: queue / metadata resolution / message construction / HTTP route / end-to-end injection
│   ├── stop-log.test.js        # stop / allow-continue / filler log tests: paths / fields / truncation / rotation / switch / apply wiring
│   ├── stress-host-adversarial.js  # stress: boundaries / protocol interleaving / code regions (fenced/inline/indented) and the substring list / hot-update churn / malformed input
│   ├── stress-host-throughput.js   # stress: throughput / memory / 200-way concurrency / parameter extremes (METRIC lines)
│   ├── stress-client-ui.js         # stress: high-frequency settings-page interaction, out-of-order responses, mount leaks
│   ├── stress-real-invariant.mjs   # stress: real DSH contract check (invariant or a real cordis waterfall + real BlockAssembler)
│   ├── experiment-cancel.mjs       # diagnostic experiment (not in CI): proves stopping does not block on cancelling the underlying stream
│   └── experiment-inspect-patch.mjs # diagnostic experiment: multi-generation behaviour of the standing-mount patch
├── screenshots/                # upstream screenshots (9)
├── screenshots.json            # screenshot display order (read by plugin marketplaces / stores)
├── .github/workflows/          # ci.yml (npm test on Node 20/22/24) + publish.yml (release npm on v* tags)
├── cordis.patch.yml            # bundle patch layer (dsh.bundle.patch: inserts the host line)
├── package.json
├── CHANGELOG.md
├── LICENSE                     # MIT
├── README.en.md                # English README (language switcher links the two at the top)
└── README.md
```

## Alternative installs

Besides the one-command install in "Install", there are three alternative methods; **keep only one install method in place at a time** — a duplicated entry id makes the loader throw
`duplicate loader entry id: dupguard`.

```bash
dsh plugin --profile web remove dsh-dupguard   # uninstall (dependencies and bundles entries are removed too)
```

Why the one-command install needs no hand-edited YAML: this package ships its own bundle patch layer (`dsh.bundle.patch` → [cordis.patch.yml](cordis.patch.yml));
`dsh plugin` forwards the arguments to the pnpm in the profile directory, and after installation it automatically adds dependencies declaring `dsh.bundle` to `dsh.profile.bundles`,
and inserts the host line `{ id: dupguard, name: dsh-dupguard }`.

**① `--patch` mount a local / repository path** (does not touch the profile; handy for development and debugging):

```yaml
# dupguard.patch.yml —— same format as the profile's cordis.patch.yml (a list of patches)
- insert:
    - id: dupguard
      name: file:///path/to/dupguard/lib/index.js   # on Windows: file:///D:/path/to/dupguard/lib/index.js
```

```bash
dsh --profile web --patch ./dupguard.patch.yml
```

`--patch` is `dsh`'s own repeatable option; the overlay is applied after the profile's user layer, so it need not be written into any profile file;
`name` uses a `file:` URL pointing at the in-repo [lib/index.js](lib/index.js) (a CJS `module.exports = { name, apply }`, zero build,
compatible with the loader's `unwrapExports`; relative paths are resolved from the profile directory).

**② Dynamic plugin** (no install, live in-process, feature subset): submit the entire contents of [plugin/host.js](plugin/host.js) as `code.host`
to `cordis_define`, then activate the returned `packageId` with `cordis_run`; it lives as long as the DSH process, so after a restart you must define + run again.
**Feature subset**: no settings page (parameters are fixed to the `CONFIG` at the top of the file); `module` mode is unsupported (`table` works; `module` falls back to the fixed threshold with a warning).

**③ Manual patch layer**: `insert` the line from ① into `<profile>/cordis.patch.yml` (the user layer is applied after the bundle layer, and saving hot-reloads);
to disable temporarily, write `- id: dupguard` + `disabled: true` in that file (saving unloads it, no restart needed).

## Limitations

- **The reasoning filler-word alert only monitors the current streamed reasoning; it does not scan past sessions.** It is warning-only, never stops, and is off by default; it is not a quality score. The default frequency threshold is 15 per 1k chars; because the detection window is auto-derived (usually thousands of chars), lower it (for example 10 per 1k) to catch local bursts.
- Threshold semantics are `>= threshold`: the 10th repetition opens the **decision card** (without a notice channel or with decisions off it stops immediately); 9 or fewer repeats do not trigger.
- If a tool-call block happens to be unclosed when stopping (practically impossible for adapters that emit blocks in order), that block is closed with the parameters accumulated so far and may be executed;
  when the protocol gains new `ContentBlock` types, the stop wrap-up can only fall back to tool-call for unknown block types and prints a one-time warning
  (the `tool-addition` / `tool-removal` blocks added in DSH 0.2.0 carry no deltas, so detection cannot trigger while they are open, and that fallback path is never reached).
- Stopping relies on the adapter's semantics of cancelling the underlying request when the stream closes: the **local cancellation path** has been verified with the real adapter (`tests/experiment-cancel.mjs`:
  stopping still completes in about 1 ms when cancellation hangs for 3 s); **whether the remote side stops immediately is up to the server's behaviour**, and custom adapters should be checked by their authors.
- **Code regions (fenced / inline / indented) are relaxed uniformly by the multiplier**: with multiplier `0`, runaway repetition inside all three region kinds is never stopped, and the model can bypass detection just by
  wrapping its repetition in backticks or 4-space indentation — that is the explicit cost of this mode; the default `4` still catches runaway loops at "threshold × 4" (see "Advanced").
- **Indented code blocks use a conservative heuristic**: they need "line start ≥4 spaces + a preceding blank line + the previous non-blank line is not a list item / block quote"; there is no full CommonMark
  block parsing (block quotes, nested lists, table column widths are not considered); therefore an indented code sample after a list item is treated as plain text.
- **Single-line inline code longer than 256 characters** (the retention cap) falls back to plain-text judging ⇒ repetition inside such over-long inline code is stopped at the normal threshold;
  in exchange, one stray backtick cannot disable detection for the rest of the message.
- **The cost of the substring ignore list**: to match across deltas, when enabled each block keeps at most (longest substring − 1) characters out of detection, i.e. detection is delayed by at most that many
  characters; the limits are 64 entries × 64 characters, replacement is literal per entry and does not support regular expressions; with an empty substring list there is no substring scanning at all (no extra cost).
- The detection window is capped at 1,048,576 characters: every delta appends to and trims the buffer once, so the cost grows linearly with the window. The two numbers below come from one measurement of
  `npm run stress` (`perchunk_*` metrics in `tests/stress-host-throughput.js`) on this machine, and **vary with hardware and Node version — read them as orders of magnitude**: with the default 8192 window, about
  **microseconds per delta**; with the window filled to the 1 MiB cap, about **0.1 ms per delta** (model token intervals are usually milliseconds, so under the default configuration this cost is negligible).
- When an illegal value is written by hand (e.g. `minUnitLength > maxUnitLength`), DSH rejects the namespace at registration; the plugin catches it, logs the error only
  and falls back to the code defaults as a whole (detection is unaffected; the settings page shows the defaults).

**standing-mount conflict (a defect in early DSH versions; this plugin ships an idempotent patch)**: editing the composition file of an already-mounted preset while it is running makes the next resume create a new generation of standing mount
while the old one is never destroyed; `tool-cordis` then registers its provider with the process-global `cordisInspect` again and again, reporting `Host Cordis inspect provider "Service" is already registered`,
and DSH must be restarted to recover. By default the plugin makes `cordisInspect.register` **idempotent** (the same id shares the existing registration), which removes the error; the patch lives in-process and is not stacked by HMR reloads.
**The defect was reproduced on `0.1.1-rc.1` / `0.1.2-rc.1`** (see the corresponding CHANGELOG entries); whether later versions still need the patch has not been tested version by version;
to turn it off, change `DEFAULT_CONFIG.fixStandingMountConflict` in `lib/engine.js` to `false` (**a code constant, not a setting**),
then run `npm run build:host` to regenerate `plugin/host.js`. The `CONFIG` in `lib/index.js` is only a spread copy of that default, so editing it alone has no effect.
For the full mechanism, the tested versions and the operational rule "restart after editing a preset at runtime", see [CHANGELOG.md](CHANGELOG.md).

## Privacy, safety and scope

Only the authenticated DSH owner can access notifications, logs and session controls. Shared users cannot view or clear logs or send instructions through these routes.

**Privacy**

- **No network calls, no telemetry**: none of the three files — the host (`lib/index.js`), the dynamic entry (`plugin/host.js`) and the client (`lib/client.js`) — makes any network call;
  the client talks to the host over DSH's own settings channel, never through a third-party service.
- It only **reads** local files: `<profile>/cordis.patch.yml` (to apply settings without a restart) and the module file you point advanced mode at.
  The plugin writes four optional files: the **stop log** `~/.dsh/dupgard/stops.jsonl`, the **allow-continue log** `~/.dsh/dupgard/allows.jsonl`, the **filler-alert log** `~/.dsh/dupgard/fillers.jsonl`, and the **latest session density cache** `~/.dsh/dupgard/session-density.json` (on by default; see below); settings persistence itself is done by DSH's settings service.
- Detection processes only the streamed text **of the current generation** in memory (the visible output, plus reasoning when `monitorReasoning` is on);
  only when the stop log is enabled does it write the **matched fragment (≤200 chars), session title, workspace path/name**, filler alert details and hit parameters to local disk — **never uploaded or shared with any external service**.

**Privacy boundaries of the stop / allow-continue / filler-alert logs**

- Their content is as sensitive as DSH's own session logs (which already contain the full conversation); the difference is that these logs are **plaintext JSONL**, easier to open or accidentally share.
- They stay local by default; on Windows they live inside the user profile (inheriting the user ACL), on POSIX the directory/file are created as `0700` / `0600`.
- If you do not need them, turn off "Record stop / allow / filler logs" in the settings page or set `DSH_DUPGUARD_STOP_LOG=off`; clear logs from the settings page (active files, rotations and same-name backups) or delete `~/.dsh/dupgard/stops.jsonl` / `allows.jsonl` / `fillers.jsonl` / `session-density.json` manually.
- They are **redacted by default**: no repeated content, session title, workspace path, allow-list entries or filler patterns are stored — only lengths/counts/parameter numbers; enable "Record full content (privacy risk)" with confirmation in the settings page or set `DSH_DUPGUARD_STOP_LOG_REDACT=0` only when you need full content for debugging (clear logs before sharing).
- `session-density.json` is a separate restart-restoration cache: it stores only the latest per-filler density and configured filler words for each session (no answer text, session title or workspace). It follows the stop-log master switch but is not affected by the log field-redaction option.
- The stop/allow logs record `schemaVersion`, `eventId`, `decision` and `heldMs`; the filler log records `schemaVersion`, `eventId`, `hits`, `hitsCount`, `windowChars` and `observedChars`, and appends a `filler-outcome` when dismissed/replaced; no reasoning text is stored. The viewer shows the number of unparsable lines.
- No telemetry and no network calls; the plugin never reads the log back or uploads it (only `tail`/your editor reads it).

**Safety**

- Advanced mode (experimental) **executes your JavaScript file inside the DSH host process**: that file has the same permissions as DSH and can read and write files,
  make network requests or execute arbitrary code; the plugin **cannot validate the file contents**. Switching into that mode pops a risk confirmation —
  only point it at sources you fully trust.

**Scope and maturity**

- Applies to DSH's **CLI** and **desktop** builds; it is not meant for other hosts or standalone Node programs.
- A single-maintainer personal project: every capability claim rests on **the in-repo test suites and local measurements** (see
  [tests & development](#tests--development)); there is no broad environment matrix,
  and anything unverified or experimental is labelled as such in the text.
- Questions, suggestions and compatibility reports: [GitHub Issues](https://github.com/iBobby-DSH-Plugins/dsh-dupguard/issues).

## License

[MIT](LICENSE)
