# CiteSeal code audit — readability dossier

**Date:** 2026-12-06 · **Scope:** all first-party code (`src/`, `server/`, `site/`, `scripts/`, `tests/`, root config) · **Status:** findings only; nothing has been changed.

**Method.** Every one of the 482 TS/JS files (126,550 lines) was parsed with the TypeScript compiler and measured: function lengths, nesting depth, decision-point complexity, comment density, line lengths, and copy-paste duplication (normalized 5-line windows). The CSS was parsed separately. The worst offenders were then read in full or in large part, by this audit and by two deep-review passes (main data/forensics layer; API + agent layer). Every finding below carries file:line evidence. The measuring script and raw rankings are kept beside this dossier in `docs/code-audit/` so numbers can be re-checked after fixes.

**Focus.** Human legibility: can a person read, understand and safely change this code? Not lint cleanliness, not style preferences. Where a metric looks bad but the code is actually fine (SVG path data, test suites, spec-citing parser comments), the dossier says so.

**Severity scale**

| Level | Meaning |
|---|---|
| **Critical** | A human cannot safely change this without reconstructing hidden state or reading thousands of lines first. |
| **High** | Major legibility barrier, or duplication/rot that will silently drift. |
| **Medium** | Local confusion, misleading comments, unnamed knobs. |
| **Low** | Friction; cosmetic or documentation-level. |

Finding IDs are stable (`S*` systemic, `R*` renderer core, `T*` tabs/files/UI/CSS, `D*` main data/forensics, `A*` API/agent, `H*` shared, `V*` server, `Q*` tests, `X*` scripts/docs/config). Use them when scheduling work.

---

## 1. Executive summary

The code is carefully written at the small scale — small helpers are named, format parsers cite their specs, error messages are actionable — but **the large scale is where a human gets lost**. Five systemic problems dominate:

1. **God objects.** One 2,349-line React component (`DocumentPane`), one ~2,384-line class with ~90 methods (`EvidenceStore`), one 526-line prose switch with complexity 478 (`describeAudit`), and a dozen 500–950-line closure factories. The unit of organization is "everything about X, in one scope".
2. **Closure factories hide structure.** The dominant backend pattern is a 500–950-line function returning an object literal of 20–35 methods that share mutable closure state. The public surface is only visible at the end; what a method reads/writes is only knowable by scanning the whole factory. Two factories wire cycles through casts (`ctx.api = undefined as unknown as Api`).
3. **A novel-length comment culture, with rot.** 144,810 comment words (~300 paperback pages). Much of it is genuinely load-bearing (spec citations, invariants, "why"), but a large share is product-manual prose narrating mechanics, and at least ~15 sites have **orphaned or misattached JSDoc** — a doc block describing a declaration that moved away, sitting above an unrelated one. Readers trust the nearest comment and are misled.
4. **Prose used as protocol.** User-facing error paragraphs are matched with `startsWith` to drive re-indexing logic; product copy is baked into SHA-256-hashed evidence bytes (a typo fix breaks reproducibility); audit sentences, prompt rules and tool notes restate the same guidance in three places.
5. **Duplication that will drift.** Test-setup boilerplate copy-pasted across 28–30 files despite an existing `helpers.ts`; five folder-walk implementations; three citation-check variants; six copy-pasted regenerate-and-verify branches; two exhibit-stamp grammars; two `sizeText` functions with different rounding.

**Key numbers**

| Metric | Value |
|---|---|
| TS/JS files / lines | 482 / 126,550 (+ 11,893 CSS, + 1,788 Astro) |
| Functions total | 13,699 |
| Functions ≥ 60 / 100 / 200 / 400 lines | 547 / 262 / 105 / 38 |
| Files ≥ 500 / 1000 lines | 69 / 12 |
| Comment words (whole repo) | 144,810 |
| Comment share of non-blank lines | shared 25%, main 13%, renderer 6%, tests 4% |
| Worst function by length | `DocumentPane`, 2,349 lines (Viewer.tsx:226) |
| Worst function by complexity | `describeAudit`, cx 478 (auditText.ts:68) |
| Deepest nesting | 13 (`decompile` xlsformula.ts:296; `readXls` xls.ts:408) |
| Longest line | 1,666 chars (agent/loop.ts:130 — prompt prose) |
| CSS | 1 file, 2,085 rules, 59 keyframes, 68 media queries (8 unique breakpoints) |
| `eslint-disable` sites | 28 (mostly `react-hooks/exhaustive-deps`) |

**Ten worst offenders** (detail in the register)

| # | Where | Why | IDs |
|---|---|---|---|
| 1 | `src/renderer/src/Viewer.tsx:226-2645` | 2,349-line component, cx 301, 163 JSX elements, ~50 inner closures, 44 `useState` in file | R-01 |
| 2 | `src/main/evidence.ts:296-2680` | ~2,384-line class, ~90 methods, ~14 responsibilities | D-01 |
| 3 | `src/shared/auditText.ts:68-594` | 526-line prose switch, cx 478, string-cleanup hacks | H-02 |
| 4 | `src/main/api/chats.ts:58-1009` | 952-line factory, 20 methods, 7 mutable collections, cyclic send path, Proxy-wrapped store | A-01 |
| 5 | `src/main/api/context.ts:205-894` | 690-line god-object, late-bound closures, `undefined as unknown as Api` back-reference | A-02 |
| 6 | `src/main/api/documents.ts:463-677` | `viewDocument` 215 lines cx 57, ~20 conditional spreads, paragraph notices inline | A-05 |
| 7 | `src/renderer/src/ProjectBoard.tsx:80-1185` | 1,105-line component, 51 hooks, hand-rolled save queue | T-01, R-09 |
| 8 | `src/main/xlsformula.ts:296-725` | 430-line decompiler, nesting 13, comma-operator cursor readers, mutable whitespace state | D-12 |
| 9 | `src/renderer/src/styles.css` | 11,893 lines, 2,085 rules, scattered breakpoints, duplicate selectors, no index | T-04 |
| 10 | `src/main/agent/loop.ts:103-169` | 20k-char prompt monolith; rules triplicated with tool descriptions | A-03 |

---

## 2. Systemic findings

### S1 [Critical] God files and god components
The same shape repeats at every layer: one scope owns an entire domain. `DocumentPane` (R-01) renders PDF, workbook, mailbox, WhatsApp, video/audio, speech transcript, HEIC, archive and split-part documents plus annotations, highlights, findings, facts, links, exports and transcription — with 44 `useState`, 21 `useEffect`, 15 `useRef` in the file. `EvidenceStore` (D-01) owns blob storage, acquisition, ten derivation kinds, four text-cache layers, OCR job UI, passwords, holds, dismissal views and audit. Every `Project*` tab (T-01) is a 400–1,100-line component. A change to any one concern requires loading all of them into working memory. Note: README's Layout section claims "Each large screen is a short file that composes its parts" — true of the viewer's *helpers* (ViewerPages/ViewerSheet/ViewerPanel) and the hook layer, but not of `DocumentPane` itself or the `Project*` tabs, which remain monolithic; the documentation describes the intended architecture, not the current one.
**Fix direction:** split by concern with thin facades; per-kind pane/tab components; hooks for data lifecycles. See waves 2–3 in §5.

### S2 [Critical] Closure factories hide structure and shared mutable state
`chatMethods` (952L), `documentMethods` (852L), `createContext` (690L), `createMove`/`createReplica` (598L each), `exportMethods` (577L), `createSearch` (572L), `projectMethods` (550L), `findingMethods` (488L), `workspaceMethods` (485L), server `register` (630L), tool groups `fileTools` (428L) / `reviewTableTools` (413L) / `readTools` (401L) / `chronologyTools` (372L) / `recordTools` (342L). Methods share closure Maps and flags declared mid-file; `createSearch` even deletes a directory and installs a process-global hook at construction (D-07). Cross-method cycles are hidden by casts (A-02, A-19). The `Pick<ApiContext,…>` signatures are a genuine aid — dependencies are declared up front — but the *state* is not.
**Fix direction:** modules/classes with explicit state and an interface at the top; construction side effects in a named `init()`.

### S3 [High] Comment culture: an asset at the small scale, a liability at the large scale
144,810 comment words. Three distinct populations:
- **Load-bearing (keep):** spec citations and invariants in `offcrypto.ts`, `xlsformula.ts`, `forensics/*` geometry constants, `host.ts`'s boundary contract, determinism notes ("the same pixels always give the same bytes"). These explain *why* and are the culture paying off.
- **Narrative (prune):** product-manual prose narrating mechanics, often longer than the code; the same sentence restated per branch ("must come out byte for byte the same" ×6 in `ensure`, D-03); JSDoc re-stating constant values in words so tuning rots the prose (D-28); `types.ts` field docs that read like user documentation (H-01); `api.ts` at 44% comments (H-03).
- **Rot (fix now):** ~15 verified sites where a doc block describes a declaration that moved away and now sits above an unrelated one — e.g. the queue doc above `contextOf` (chats.ts:101-104), the `EvidenceStore` class doc above free function `inFolderOf` (evidence.ts:226-230), the `Thinking` doc above `Theme` (types.ts:38-39), the delegate doc above `guide` (loop.ts:574-583), two stacked docs for one state (Viewer.tsx:238-239). Full list: D-08, A-10, R-02, H-04.
**Fix direction:** reattach/delete the rot first (wave 0); a convention that JSDoc states contract + why, not mechanics; never restate values that live in named constants.

### S4 [Critical] Prose as protocol — product copy embedded in logic, and in hashed bytes
- `search.ts:188-195` keys re-indexing policy off `skipped.startsWith('Text extraction is not supported')` — a copy edit to extract.ts's error paragraph silently disables the logic (D-02).
- `textVersionBytes` (evidence.ts:1588-1613) writes a user-facing warning into bytes whose SHA-256 is stored and later re-verified; a typo fix invalidates reproduction of every existing text version (D-10).
- `KEPT_WHERE_MADE`, `tooLargeText`, `noRoomText`, pst cap notices with inline grammar branching: copy changes require editing forensic code (D-09).
- Error strings name UI paths ("Settings › Cloud storage") and agent tool names ("Open it again with open_document") from the data layer (D-09, A-13).
- The same OCR/table guidance exists in the system prompt, tool descriptions and `read.ts` runtime notes (A-03); audit prose duplicates the manual (H-02).
**Fix direction:** typed reason codes + a message catalog rendered at the UI/agent edge; freeze hashed format strings as versioned constants with round-trip tests; single-source shared guidance.

### S5 [High] Duplication that will drift
Verified clusters (see register for each): test-setup boilerplate in 28–30 files (Q-01); folder-walk/pagination in 5+ consumers (D-17 note, A-16); citation checking in three variants with copy-pasted reject/audit tails across five tool files (A-07); `ensure()`'s six regenerate-and-verify branches (D-03); re-attribution loops over twelve collections (D-06); two exhibit-stamp grammars and two party lists (D-19); `columnName` byte-identical in writer and decompiler, two divergent `sizeText` (D-18); provider retry/sleep/stop-mapping duplication (A-11); `chatArticle`/`chatHtml` turn rendering twice (D-21); export save-and-audit tail ×8 (A-08); `releaseWorkingCopies` guard ×26 (A-08).
**Fix direction:** one helper per concept, owned in a shared module; the register lists the specific merge for each.

### S6 [High] Stringly-typed wiring and parallel registries
A renderer call travels `api:${method}` → `engine.call('api', method, args)` → `api[method as keyof Api]`, re-wrapped through `Record<string, unknown>` casts; method names live in 4–6 parallel lists kept in sync only by a runtime throw (A-06). Audit action strings drive `describeAudit`/`attachmentFor` dispatch with ad-hoc casts of one untyped `detail` object (H-02, D-05). Source identity is a `join(',')` string compared in three places (A-16).
**Fix direction:** derive registries from one source; type the dispatch map; typed detail shapes per action.

### S7 [Medium] Vocabulary drift and literary naming
The code says `Chat`/`listChats`/`startRun`/`runTurn` while every user string says "session"; "step" means a model call in loop.ts but a tool call in `HelperStep`; "kept" denotes sealed copies, cached text, retained word boxes and machine-local derivations; five text accessors differ only in nuances their JSDoc must re-explain (D-25, A-12). Literary locals (`hearing`, `dating`, `hotNote`, `freshLink`, `shutter`, `sought`, `heard`, `paned`, `sees`, `said`, `mine`/`theirs`, `freshen`, `tell`) are decodable — each usually has a good one-line doc — but only via the doc, and shadowing (`const now` over `now()`, `const call` over loop counter `call`) actively misleads (A-04, D-06).
**Fix direction:** one term per concept (session, turn, modelCall, toolCall); a short glossary per module; rename shadowing locals.

### S8 [Medium] Magic numbers and unnamed limits
Named constants exist where the culture is strongest (`forensics/tables.ts` is exemplary), but orchestration code is full of inline knobs: cache caps 200/5000/200, `turn % 6 !== 0` encoding a 60s cadence, grace `+ 50` ms, animation `1400 + Math.min(n,24)*45`, key-length heuristic `>= 20`, hidden-run cap 200 in four places, confidence weights 0.9/0.75/0.4… in `findParts` assembly (A-20, D-14, D-26, T-06, D-16).
**Fix direction:** named constants with one-line rationale; the geometry modules show the house style already.

### S9 [High] React state spaghetti: effects driving effects, hand-rolled async
Recurring patterns across tabs: refs updated in render to feed mount-only effects (R-03); one effect writing a ref that a second effect consumes, ending in a DOM query + `requestAnimationFrame` scroll (T-02); `let live = true` cancellation flags re-implemented in 12 files (T-03); promise-chain save queues with busy counters (R-09); 28 `eslint-disable` sites, mostly `exhaustive-deps`, several without the reason attached. `useLoader`/`useSessions` exist and are good — they are just not used everywhere.
**Fix direction:** finish the extraction the codebase already started: one loader hook, one cancellation pattern, one save-queue helper; state machines for multi-stage UI flows.

---

## 3. Finding register

### 3.1 Renderer core (`src/renderer/src/` — viewer, chat, app shell)

#### R-01 [Critical] `DocumentPane` is a 2,349-line god component
`src/renderer/src/Viewer.tsx:226-2645`. Measured: cx 301, 163 JSX elements, ~50 inner closures; the file holds 44 `useState`, 21 `useEffect`, 15 `useRef`, 11 `useCallback/useMemo`. Body shape: hooks/state/effects (226–1063), derived consts and action closures (1064–1415), one ~1,175-line JSX return (1416–2590). It renders every document kind (PDF, workbook, mailbox, WhatsApp thread, video/audio + speech transcript, HEIC, archive, split part) and every review interaction (highlight/area/point drawing, findings, facts, links, exports, transcribe, split, searchable-PDF). No human can hold this scope; any change risks any other concern.
**Fix:** a `ViewerShell` + per-kind pane components (`PdfPane`, `SheetPane`, `MailboxPane`, `MediaPane`…), with `useDocument`, `useAnnotations`, `useMediaCapture` hooks. Start by extracting the media and workbook branches, which are the most self-contained.

#### R-02 [High] Stacked JSDoc: two doc blocks for one state
`Viewer.tsx:238-239` — "What the transcript dialog starts from…" immediately followed by "What Transcribe… opens on…" above a single `useState`. The first is stale. Same class of rot as D-08/A-10; a reader cannot tell which doc is authoritative.
**Fix:** delete the stale block; include in the wave-0 rot sweep.

#### R-03 [High] Refs-in-render + disabled dependency rules as a house pattern
`Viewer.tsx:287-288` (`drawingRef.current = drawing`), `1041-1042` (`closeRef.current = props.onClose`), mount-only keyboard effect with `eslint-disable` (1061); `ProjectBoard.tsx:96-97, 131, 161-162`. The eslint config deliberately permits refs kept current in render (React-Compiler rules rejected). The pattern works but makes data flow invisible to tooling and to readers: 28 disable sites repo-wide, several without a reason.
**Fix:** where a ref mirrors state for an event handler, prefer `useEffectEvent`-style encapsulation or one shared `useLatest` hook with a single documented rationale; attach a reason to every remaining disable.

#### R-04 [High] `ReviewTab` (Chat.tsx) — 790 lines, cx 106, model-selection spaghetti
`Chat.tsx:39-828`. `useSessions` extraction is good, but the tab still owns: a five-level fallback chain inside a `useState` initializer (87–95), a second conditional initializer for `modelId` (100–107), mention-list sorting logic inside an effect (126–153), refusals, backup reader, export dialog, composer wiring — 17 `useState`, four hand-rolled `let live = true` effects.
**Fix:** `useModelChoice(project)` hook owning profile/model fallbacks; `useMentions(project, isRunning)`; keep the tab as layout + composition.

#### R-05 [High] `HelperRow` — 203 lines, cx 60, nesting 7 of ternaries and prose flags
`ChatTurns.tsx:305-508`. Five-level ternary derives `state` (323–331); the `flag` string is built by nested ternaries inside template literals (358–362); four Maps are assembled inline (367–383). The component is memoized (good) but its derivation chain must be simulated to change a label.
**Fix:** a small `helperState(status, result)` table returning `{state, flag, title}`; build the step maps in a helper.

#### R-06 [Medium] `App` root — 403 lines, cx 33
`App.tsx:54-457`. Routing, window/pane state, toasts, palette, welcome, settings links in one component. Acceptable for a root today, but it is the same growth curve as the tabs.
**Fix:** extract `useAppRoute` and the toast host; watch the hook count.

#### R-07 [Medium] `SplitReview.row()` — 208 lines, cx 37
`SplitReview.tsx:227-434`. Per-row rendering with inline decision logic and prose; the component overall is 476 lines.
**Fix:** extract row subcomponents per part state.

#### R-08 [Medium] `Welcome` — 355 lines, 93 JSX elements
`Welcome.tsx:23-377`. Onboarding/marketing copy and layout in one function.
**Fix:** split into step components; copy to constants.

#### R-09 [High] Hand-rolled save queue in `BoardTab`
`ProjectBoard.tsx:134-162`: `saving.current = saving.current.then(…)` promise chaining, a `busy` counter ref, rollback-on-error inline, and a `commitNow` ref so keyboard moves survive tab switches. Correct, but a concurrency primitive written by hand inside a component; the same shape appears in `chats.ts` `runShared` (A-01) and `store.ts` flush.
**Fix:** one shared `useSerialSave` hook (or main-process queue) with explicit rollback policy.

#### R-10 [Low] Literary state names need a glossary
`hearing`, `heard`, `dating`, `hotNote`, `freshLink`, `shutter`, `sought`, `paned`, `drawing` (Viewer.tsx passim). Each has a decent one-line doc, but the vocabulary is private to the file; a newcomer decodes each name via its comment.
**Fix:** rename toward the domain (`transcribing` exists beside `hearing` — pick one register), or a module-header glossary.

### 3.2 Project tabs, files screens, shared UI, CSS

#### T-01 [High] Every tab is one 400–1,100-line component with 12–51 hooks
Measured hook counts (useState/useEffect/useRef/useMemo/useCallback): `BoardTab` 1,105L/51; `ReviewTablesTab` 709L cx 67/38; `ChronologyTab` 547L cx 50/38 (23 useState); `HighlightsTab` 556L/34; `CrossChecksTab` 428L cx 84/12; `PeopleTab` 397L/31 (22 useState); `AuditTab` 362L/16; `FileSearch` 600L cx 54/14; `FileList` 491L/19; `FileGraph` 543L/32; `ModelSetup` 507L cx 59/20; `Settings` 754L/27 (22 useState); `SideBySide` 369L/24. All share one shape: load effects + selection state + filter state + dialog states + inline async handlers + one giant JSX return.
**Fix:** per-tab decomposition into list/detail/dialog subcomponents and `useXxxData` hooks; the tabs already share `useLoader` — extend that path instead of new patterns.

#### T-02 [High] Effects driving effects through refs and the DOM
`ProjectReviewTables.tsx:147-167`: a `focus` prop effect writes `sought.current` and sets five states; a second effect reads the ref, opens the cell, then `requestAnimationFrame` + `document.querySelector('tr[data-row=…]').scrollIntoView`. State-reset effects (141–145) overlap the same fields. Cross-effect communication via ref + DOM query is the hardest flow in the tabs to follow.
**Fix:** one `useFocusCell(focus, table)` hook owning the whole sequence; scroll via ref callback on the row, not a document query.

#### T-03 [High] Cross-tab boilerplate duplication
`ctx.notify(errorText(err))` appears 26+ times across tabs (8× in ProjectReviewTables alone); `let live = true` cancellation in 12 files; `onProjectChanged(project.id, ['project'], …)` subscriptions repeated per tab; `BoardTab` hand-rolls `loadAll` (102–118) while `ReviewTablesTab` uses `useLoader` for the same job.
**Fix:** `useLoader` everywhere (it already takes notify); one `useProjectRefresh` hook; one async-effect helper replacing `let live`.

#### T-04 [High] styles.css: an 11,893-line monolith with no index
2,085 rules, 59 keyframes, 131 CSS vars (1,389 uses — good), 68 media queries of only 8 unique kinds; `prefers-reduced-motion` blocks scattered ~25× through the file; duplicate selectors far apart (`.sidebar`, `.modal`, `.review`, `.chat-list`, `.chat-head`, `.table-scroll thead th`, `.finding.arrived`… each defined twice). Comments are per-rule narrative prose ("A control gives a little under the finger.") — charming but there is no table of contents, no section numbering, and component styles are not co-located with components. Finding where a screen's styles live means scrolling or luck.
**Fix:** split into per-area files (`base.css`, `controls.css`, `viewer.css`, `chat.css`, `tabs/*.css`…) imported from one index; consolidate reduced-motion and dark-theme blocks; keep the good var system. Mechanical, low-risk, high payoff.

#### T-05 [Medium] ui.tsx is a grab-bag of 33 exports
`ui.tsx` (1,372L): primitives (Modal, Busy, Segmented, TabList), formatters (fmtDate, fmtSize, count), hooks (useNow, useSort), brand marks (Logo, SealTrace, SealCheck, Flag), a ~250-line ICONS SVG dictionary (330–587), `TabList` 282L (306–587), `AccessMark` ~170L (1036–1205), `InfoPop` 159L (810–969). The 584-char line (583) is SVG path data — harmless, not a logic line. The file is coherent only in that "everything shared lives here".
**Fix:** `icons.tsx`, `format.ts`, `hooks.ts`, `brand.tsx`, `overlays.tsx`; keep `ui.tsx` as re-export barrel if import churn is a concern.

#### T-06 [Medium] Magic timings and heuristics in UI code
`ProjectReviewTables.tsx:125` `1400 + Math.min(sealed.length, 24) * 45` (seal animation cascade); `Connect.tsx:302` `apiKey.trim().length >= 20` (key-ready heuristic), 600ms debounce (305); `Viewer.tsx` `WORDS_KEPT` is named (good) but `firstWidth` 820 and ratio 1.414 are inline.
**Fix:** named constants with one-line why, beside the animation keyframes they must stay in sync with.

#### T-07 [Medium] Connect.tsx: two products in one 1,048-line file
Section comments mark "AI models" (59–749) and "Cloud storage" (750+). `ModelSetup` alone is 507 lines cx 59 with draft/apiKey/tests/models/modelLabels/windowText state and JSX-in-consts (`nameField` 338–350).
**Fix:** split `ModelSetup.tsx` / `CloudSetup.tsx`; extract `useModelDraft`.

#### T-08 [Low] JSX assigned to consts hides render structure
`paneTools`, `pageNav` (Viewer.tsx), `nameField` (Connect.tsx:338). Fine in moderation; inside already-huge components it adds indirection between "where is this drawn?" and the return.
**Fix:** when splitting components (R-01, T-07), these become real components naturally.

### 3.3 Main process — data & forensics layer (`src/main/`)

*(Deep-review pass; mega-functions read in full: ensure, extractPages, readXls, readSheet, decompile, findParts, rtfToText, moveProject, attachmentFor, applyAttachment, flushNow.)*

#### D-01 [Critical] `EvidenceStore` is a god class carrying ~14 responsibilities
`evidence.ts:296-2680`. ~2,384 lines, ~90 methods, 174 JSDoc blocks. Owns: content-addressed blob storage + streaming acquisition; ten derivation kinds; text-extraction orchestration with four cache layers; OCR/transcribe job progress to screens; password-trial bookkeeping; hold/grace lifecycle; table-dismissal view computation; audit writing; integrity verification; project cleanup. `forgetDismissed` alone is called from six places. A change to one concern (e.g. cache eviction) silently touches others.
**Fix:** BlobStore / Acquisition / Derivations / TextReading / DismissalViews modules behind a thin facade.

#### D-02 [Critical] User-facing error prose is used as a control-flow protocol
`search.ts:188-195, 224`; `extract.ts:611-614`. Re-indexing keys off `known?.skipped?.startsWith('Text extraction is not supported')`; the sentinel `'larger than the acquisition limit'` is both written and matched. The prefix lives in a product-manual paragraph listing supported formats. Anyone rewording that error — copy edit, translation — silently disables the "read formats we now support" logic; no test or type catches it.
**Fix:** typed reason codes on skipped documents; prose only at the UI edge.

#### D-03 [High] `ensure()`: 151-line if-chain repeating one regenerate-and-verify pattern six times
`evidence.ts:558-708`, cx 48. Each derivation branch (email-attachment, archive-entry, split-pdf, ocr-pdf, picture-copy, ocr-text) repeats: ensure parent → remake bytes → compare SHA-256 → throw `IntegrityError` → `putBytes`. The comment "must come out byte for byte the same" is restated at 575, 586-587, 603, 628. Adding a derivation kind means copying the block again.
**Fix:** `method → regenerate(parent, rec)` table + one shared verify-and-store routine.

#### D-04 [High] `applyAttachment()`: 201-line merge chain with invisible per-entity policies
`share/replica.ts:320-520`, cx 67. ~25 sequential if-blocks merge teammates' changes into ~20 collections, each with different semantics: evidence insert-if-absent + relocation-only update (347–380); findings/facts/people wholesale replace (476–484); annotations/frameGrabs keep local resolution (383–390); crossCheck newest-wins (473). Deliberate differences, discoverable only by reading every block. This is the function to change for any new shared entity.
**Fix:** per-entity handler table with an explicit merge-policy field (insert / replace / keep-local / newest-wins).

#### D-05 [High] `attachmentFor()`: 122-line dispatch, seven ad-hoc casts of one object
`share/replica.ts:122-243`, cx 69. ~30 audit action strings mapped via flat if-chain; `entry.detail` re-cast seven times (`d`, `ann`, `grab`, `t`, `b`, `dismissal`, `r`), each declaring different id fields. Most branches are the identical "find row by id, return `{key: row}`". A typo in an id field name compiles.
**Fix:** one `action → {collection, idField, attachKey}` table; type the detail shapes once.

#### D-06 [High] `moveProject()`: 194 lines mixing quota, mass re-attribution, audit replay, UI copy
`move.ts:328-521`, cx 51. HTTP `/usage` quota check with inline prose (352–367); re-attribution across twelve collections in near-identical loops (380–407); source rewriting; rekey + replay of the whole audit history (453–480); `const now = …` (462) shadows imported `now()`.
**Fix:** extract `checkQuota` / `reattributeAuthors` / `replayAudit` stages; rename the shadowing local.

#### D-07 [High] Closure factories hide structure; `createSearch` has construction side effects
`move.ts:55-652`, `search.ts:98-669`, `share/replica.ts:105-702`. 500–600-line functions returning method literals; mutable closure state (`perRequest`, `seenFrom`, `step`, `indexedWith`, `finished`) declared mid-file, mutated by distant methods. `createSearch` deletes a legacy directory and installs a process-global hook while being constructed (`fs.rmSync(…'index')`, `useIndexedPages(…)`, search.ts:110-113).
**Fix:** classes/plain modules with explicit interfaces; construction side effects in a named `init()`.

#### D-08 [High] Comment rot: six dangling/misattached JSDoc blocks in this cluster
`evidence.ts:226-230` (class doc on free function `inFolderOf`; the class 15 lines below has none), `281-286`; `email/pst.ts:425-430`; `store.ts:442-449` (`save()` doc on `kept()`); `share/replica.ts:623-624`; `share.ts:109-110` ("The people on an item…" on `firstDate`, belongs to `partiesOf` ten lines down). These read as authoritative docs for the wrong declaration.
**Fix:** reattach or delete each; add a lint/check for adjacent JSDoc blocks.

#### D-09 [High] Product copy scattered through the data layer
`evidence.ts:94-95, 201-212, 457-463, 662, 704`; `email/pst.ts:544, 590-614`; `offcrypto.ts:21-26`. `KEPT_WHERE_MADE` maps five end-user messages by derivation method; `tooLargeText`/`noRoomText` build guidance paragraphs; errors name UI paths and agent tool names; pst cap notices branch on grammar inline. The same guidance is worded differently in evidence.ts, move.ts and api/projects.ts.
**Fix:** error codes + message catalog rendered at the UI/agent edge.

#### D-10 [High] Product prose baked into hashed evidence bytes
`evidence.ts:1588-1613`. `textVersionBytes` writes "OCR can misread characters. Check anything that matters against the original." into the file whose SHA-256 is stored; `ensure` regenerates and throws on any byte difference. The JSDoc itself warns "not a character… may change, its spelling included". A typo fix silently invalidates reproduction of every existing text version. `ocr.ts:61` has the same trap explicitly labelled ("Never reworded").
**Fix:** freeze format strings as versioned constants; golden-file round-trip test; document the freeze where copy editors will see it.

#### D-11 [High] `readSheet()`: 264-line record switch; semantics live in comments and display strings
`xls.ts:660-923` (cx 107), also `readXls` 408–637 (nesting 13), `hyperlink` 271–341 (nesting 11). BIFF record types are bare hex whose meaning exists only in trailing comments (`case 0x00fd: // LABELSST`) — grep/refactor tools cannot see the vocabulary. The hyperlink branch finds its target by display heading: `b.sheet.sections.find((s) => s.heading === 'Hyperlinks')!` (880, 886) — renaming a user-visible heading breaks tooltips silently. Staging (globals → sheets → extras) is sound.
**Fix:** named record-type constants; return section handles instead of heading lookups.

#### D-12 [High] `decompile()`: 430 lines, subtle mutable whitespace state, comma-operator readers
`xlsformula.ts:296-725`, nesting 13, cx 95. Well staged (helper closures then token switch), but `before`/`open`/`close` (302–305) carry author-typed spaces across tokens, consumed in `push`, `call` and PtgParen — the reader must simulate the state machine. Cursor readers use comma expressions (`const u16 = () => (need(2), (at += 2), rgce.readUInt16LE(at - 2))`, 313); `stop()` embedded in expressions (`ERRORS[u8()] ?? stop()`). The 21-line header and spec citations are genuinely useful.
**Fix:** a small cursor object with named methods; plain statements for whitespace accounting.

#### D-13 [High] Four parallel "re-read policy" tables, with changelogs in comments
`evidence.ts:253-279, 1910-1916`; `search.ts:26-49`. "Which cached readings are stale" is encoded four ways: `TEXT_VERSION`/`TEXT_READ_SINCE` version numbers; `READER` tag (`'sheets-2'`) whose comment carries a dated changelog; `READ_SINCE` extension set; `READ_AGAIN_IF_BEFORE` hard-coded ISO timestamps. The `cachedBase` JSDoc narrates v3/v4 history but omits v5/v6 — already stale relative to the table ten lines away.
**Fix:** one policy module mapping extension → reading-version, consumed by store and index.

#### D-14 [High] `findParts()`: 241-line heuristic pipeline, scattered confidence constants
`forensics/parts.ts:289-529`, cx 85. Stages are commented and ordered (stamps, bookmarks, placeholders, repeats, weak signs, cover, assembly) but run on dense index arithmetic and two near-identical run-extension loops (358–378, 383–416). Weights 0.9/0.75/0.4/0.5/0.55/0.3/0.6/+0.07/cap 0.98 are magic numbers in assembly while JSDoc restates them in prose; `const kinds = b.strong.size` (505) names a count "kinds". Every reason string is user-facing prose built inline.
**Fix:** named weight constants; one shared run-scanner; rename `kinds` → `strongCount`; reasons via catalog (S4).

#### D-15 [Medium] `extractPages()`: dispatch whose errors are product documentation
`extract.ts:467-615`, cx 46. Flat, readable format dispatch (branches small), but the final error lists every supported format in a sentence (611–614) that rots as readers are added, and branch errors name agent tools. `quoteAppears` (727–757) carries a 9-line JSDoc plus narrative comments restating branches.
**Fix:** generate the format list from the dispatch registry; tool hints belong in the agent layer.

#### D-16 [Medium] `readText()`: nested ternary + promise chain mixing five concerns
`evidence.ts:2142-2254`. OCR job UI progress, HEIC conversion, password-refusal bookkeeping, archive callbacks, per-page resume files, then `outlook ? … : heic ? extractPages(…) : extractPages(…)` whose third arm carries a 30-line options object, a `.catch` mutating `refused` and a `.then` pair ending the job. Which errors are swallowed takes several passes to parse.
**Fix:** early-return per route; shared job wrapper.

#### D-17 [Medium] Duplicated blocks and triple concurrency state inside evidence.ts
`evidence.ts:1355-1371` (byte-identical `Promise.all(parts.map(…))` tails), `2305-2312` vs `2511-2517` (same part→parent fallback twice), `2066-2078` (`reading`, `readingAgain`, `freshReading` — three structures tracking reading concurrency with near-identical docs; dedup hand-wired differently in `readAgain`/`mailboxListing`). Related: folder-walk/pagination is re-implemented in `move.ts:82-99`, `api/projectFiles.ts:36-125`, `search.ts`, `agent/tools/browse.ts`, `agent/tools/reviewTable.ts` (five consumers of `nextCursor` paging).
**Fix:** one return path, one part-fallback helper, one in-flight-read registry, one shared `walkFolder(connector, root, budget)`.

#### D-18 [Medium] Small helpers duplicated across files, sometimes divergent
`xlsx.ts:29-38` vs `xlsformula.ts:241-250` (`columnName` byte-identical; xls.ts imports the *writer's* copy — readers depending on a writer module); `connectors/types.ts:215-224` vs `forensics/zip.ts:233-241` vs `email/read.ts:60-61` (two `sizeText` with different rounding/units + a third `attachmentSize`); `email/msg.ts:74-76, 86` vs `email/pst.ts:437-439, 448` (transport-header parse trick and its comment duplicated verbatim).
**Fix:** one shared column/size/header util; pick one `sizeText` semantics.

#### D-19 [Medium] Exhibit-stamp grammar and party lists encoded twice
`forensics/layout.ts:74-92, 118-138` vs `forensics/parts.ts:46-58, 138-144`. `PARTY_WORDS` (17 entries) and `PARTIES` (7) are different lists for one concept; the sticker grammar exists as `STAMP_PATTERNS` regexes and again as `EXHIBIT`/`EXHIBIT_BARE`/`STICKER_LINE`. The layout tagger and part proposer can disagree about what a stamp is.
**Fix:** one shared stamp/party grammar module.

#### D-20 [Medium] Text-version writer/reader contract duplicated as prose + regex, already drifted
`forensics/textversion.ts:12-16` vs `extract.ts:18` and `evidence.ts:1594-1613`. `parseTextVersion` matches `UNITS = 'page|section|frame|sheet|message'` — missing `'slide'`, which `TextUnit` includes and the writer would happily write. Latent today (text versions only made for OCR'd pages) but one edit from silent parse failure.
**Fix:** build the regex from the shared `TextUnit` list; writer→reader round-trip test.

#### D-21 [Medium] report.ts: 250-line template literals; turn rendering duplicated
`report.ts:188-439` (45 lines >140 chars, 28 >200; three-level ternary embedded in HTML 248–268); `chatArticle` 155–186 vs `chatHtml` 519–604 independently re-implement the same turn loop. A rendering fix must be made twice.
**Fix:** small row/section helpers; one shared turn renderer.

#### D-22 [Medium] pst.ts reaches into library internals through documented but fragile hacks
`email/pst.ts:142-151, 218`. Casts to private fields (`emailsTable`, `fallbackEmailsTable`); `void folder.emailCount;` invokes a getter for its side effect; `longOf` obtains the Long class from a live object's constructor. Each is commented with why (good) but breaks silently on library upgrade, none isolated behind an adapter. Note: `rtfToText` (296–369) itself is a clean flat state machine despite its nesting metric — the metric overstates it.
**Fix:** isolate internal-access hacks in one adapter module with a version-pin note.

#### D-23 [Medium] `verifyAll` counts every non-integrity error as "unreachable"
`evidence.ts:2662-2679`. The catch-all treats any non-`IntegrityError` as unreachable — including `TooLargeForMemory` (thrown by design for every large .pst) and transient download faults. Healthy large mailboxes report as connectivity problems. Error handling elsewhere is careful (typed `CloudApiError` status checks), which makes this stand out.
**Fix:** branch on error class; separate bucket for large-file records.

#### D-24 [Medium] Store mixes schema, migrations, diff-persistence and chat storage; opaque key encoding
`store.ts:274-316, 480-548`. Constructor holds PRAGMAs, four CREATE TABLEs, an ALTER migration, db.json import, chat-file import. `flushNow` (nesting 10) diffs the whole DB by `JSON.stringify` against a `written` map keyed `"<table>\u0000<id>"`, decoded via `k.slice(key.length + 1)` arithmetic explained once in a field comment.
**Fix:** separate schema/migration module; named key helpers.

#### D-25 [Low] Vocabulary overload: kept / copy / version / reading / text
`evidence.ts` passim; `shared/parts.ts:12-13`. "kept" denotes sealed copies, cached text, retained word boxes, machine-local derivations; five accessors (`text`, `textAsRead`, `cachedText`, `keptText`, `textIfRead`) differ only in dismissal/version nuances. Literary names are decodable via their docs, but the same concept is "part" in parts.ts, "slice" in comments, "split-pdf" in records.
**Fix:** module-header glossary; consistent accessor naming (`textWithDismissals` vs `textAsRead`).

#### D-26 [Low] Unnamed cache caps and timing fudge factors
`evidence.ts:497, 1900, 2398, 2417` (evict-all-over-N with uncommented N: 8 parsed texts, 400 dismissed views, 4 layouts; grace `+ 50` ms); `search.ts:546-549` (110/230-char snippet window). Tuning knobs without rationale, unlike tables.ts's exemplary constants.
**Fix:** named constants with one-line why.

#### D-27 [Medium] Spreadsheet readers repeat an obscure XML idiom and an unnamed cap
`spreadsheet.ts:311, 349, 370`; `ods.ts:75, 82, 91, 98, 112, 158`; `xls.ts:754`. Attribute parsing wraps raw text in a fake tag (`const tag = \`<x${m[1]}>\``) to reuse `attr()`, 6+ times; hidden-row/col cap 200 unnamed in four places. Otherwise the three readers are well unified through `SheetBuilder`/`ReadSheet`/`cellNumber` — a strength.
**Fix:** `attrsOf(raw)` helper; one named `MAX_HIDDEN_RUN`.

#### D-28 [Low] JSDoc re-states constant values, so prose rots when tuning changes
`forensics/tables.ts:468-480`; `forensics/layout.ts:261-267`. `findTables`'s doc repeats "wider than 2.5 characters", "at most 24 characters" while `CELL_GAP`, `SHORT_CELL_CHARS`, `MIN_ALIGNED_COLUMNS` sit above with their own docs. Two sources of truth, one in prose.
**Fix:** reference constant names in summaries instead of values.

#### D-29 [Low] Small noise: pointless template wrapping, repeated file reads, mid-file imports
`move.ts:454` (`const fromHere = \`${sync.deviceId}\``); `evidence.ts:1226-1237` (`mailboxListing` calls `kept()` — a JSON file read — up to three times in five lines); `search.ts:50-53` (four imports after 49 lines of constants).
**Fix:** inline the string; read the listing once; hoist imports.

### 3.4 Main process — API & agent layer (`src/main/api/`, `src/main/agent/`, `models/`, `index.ts`)

*(Deep-review pass; mega-functions read in full.)*

#### A-01 [Critical] `chatMethods`: 952-line factory with mutually-recursive run machinery
`api/chats.ts:58-1009` (`startRun` 145–380; `runShared` 464–571; `checkShared` 574–592). Twenty methods share seven mutable closure collections (`marksKept`, `helperQuestions`, `queues`, `holding`, `watched`, `poll`, …). The send path is a cycle — `sendMessage → sharedInfo → watch → checkShared → runShared → startRun → sendNext` — tracing one message means reading ~600 lines. `runShared` wraps the store in a `Proxy` intercepting only `saveChat`, deep-copies via JSON, chains a `saving` promise and flips a `lost` flag (508–530); none of that state is visible from any signature.
**Fix:** extract a `SharedRunController` with explicit state; split `startRun` into provider-resolution / tool-assembly / run-lifecycle.

#### A-02 [Critical] `createContext`: 690-line god-object with an undefined-cast back-reference
`api/context.ts:205-894` (back-ref 892); `api/documents.ts:470`. ~40 services built as interdependent closures: `let workspaceSetup` reassigned after `share` exists (219→325); `connectorFor`/`tokensFor` reference each other; the evidence store configured by assigning eight properties post-construction (642–674). Returns `api: undefined as unknown as Api`, later used for `ctx.api.viewDocument` recursion — a cycle the types hide. The dependency graph is recoverable only by reading all 690 lines in order.
**Fix:** staged builders; narrow explicit interface for cross-method calls; checked late-bound getter instead of undefined-cast.

#### A-03 [High] `systemPrompt`: 20k-char prose monolith; rules triplicated
`agent/loop.ts:103-169`. All 48 over-length lines in the file are prose bullets in one template literal; line 130 is 1,666 chars. The same OCR/table guidance appears at loop.ts:116, read.ts:17-19 (`TABLES_NOTE`) and read.ts:239-248; tool descriptions carry ~5,170 more words of overlapping rules. A prompt edit is an unreviewable one-line diff, and the three copies can silently drift.
**Fix:** move the prompt to a versioned data file of named sections; single-source rules shared with tool descriptions.

#### A-04 [High] `modelCalls` (457L) + `runTurn` (168L, cx 38, nesting 12); module-level mutable `specChars`
`agent/loop.ts:333-789, 791-958, 303`. `modelCalls` is itself a factory returning eight functions sharing `chat/profile/host`. `let specChars = 40_000` (303) is written by every run (343) and read by `contextUse` (316) — concurrent sessions overwrite each other's size estimate. Loop counter `call` (811) shadowed by `const call = callFor(…)` (832). Delegation parallelism is a hand-rolled semaphore (`free`/`waiting`/`release`, 872–899) inside the turn loop. Four near-identical audit-detail literals (request/refused/retry/response) repeat the same six fields.
**Fix:** per-run `RunSession` object; compute specChars per run; rename shadowed local; extract the semaphore and a shared audit-detail builder.

#### A-05 [High] `documentMethods` (852L) / `viewDocument` (215L, cx 57) fuse behavior with product copy
`api/documents.ts:42-893, 463-677`. `viewDocument` interleaves access logging, type detection, HEIC conversion, mailbox windowing, WhatsApp recognition, PDF-thread detection, frame grabs, annotations, citations, facts and links, then assembles `out` with ~20 `...(cond ? {...} : {})` spreads. Paragraph-long user notices at 473 and 623. Three closure caches (`summaries`, `pictures`, `holding`) with inline caps 200/5000/200.
**Fix:** per-kind builders (`mailboxView`, `chatView`, `pdfThread`) + hints assembler; notices to a strings module.

#### A-06 [High] Stringly-typed dispatch across three layers; five parallel registries
`api.ts:116-164`; `index.ts:455-468`; `engine/index.ts:152-162`; `apiArgs.ts:192-396`; `agent/tools.ts:23-73`. Renderer → ipc `api:${method}` → `engine.call('api', method, args)` → `api[method as keyof Api]`; api.ts re-wraps every method via `(api as unknown as Record<string, unknown>)[name]`. Method names live in the `Api` type, `ARGS`, each factory's `Pick<Api,…>` return, `API_READS`, `MENTION_WRITES`; tool names in `ORDER`, `TOOL_LABEL`, `TOOL_PLAIN` and each `defineTool`. Adding one method touches 4–6 lists, synced only by a runtime throw (tools.ts:140).
**Fix:** derive registries from one source; type the dispatch map instead of casting.

#### A-07 [High] Citation checking in three variants; reject/audit/throw tail copy-pasted across five tool files
`agent/tools/files.ts:50-84, 279-292, 392-405`; `record.ts:40-65`; `quoteCheck.ts:82-99`; `chronology.ts:83-94`; `people.ts:35-62`; `reviewTable.ts:303-327`. `quoteCheck.checkCitations` exists, yet files.ts rolls its own `checkWritten` (with promise cache) and record.ts a manual loop; each repeats `audit.append({… '*.rejected_unverified' …})` + numbered-problems throw. `chronology.ts:15-22` and `people.ts:11-18` are byte-identical `citeKey`/`cited` helpers; the byline string repeats in three files.
**Fix:** one `verifyCitations` + shared `rejectWithAudit()`; move citeKey/cited/by into define.ts or quoteCheck.ts.

#### A-08 [High] api/* factories repeat access, cleanup, audit and export boilerplate per method
`api/documents.ts` (9 `evidence.open` sites); `exports.ts:519-578`; `findings.ts:233-235`; `chats.ts:155-164`. The `{actor, via, user, client}` access object hand-built ~14×; `if (runs.size === 0) evidence.releaseWorkingCopies()` appears 26× in src/main (17× in api/*); exports.ts repeats chooseSavePath → saveChosenFile → sha256Hex → audit.append → exported.add → return eight times; missing-key check inlined with different wording although `requireModelKey` exists (context.ts:196); "Only the person who started this session…" appears 7×.
**Fix:** shared access/cleanup/audit wrappers; one `exportFile` helper; use `requireModelKey` everywhere.

#### A-09 [High] `renderPages` (193L, cx 43) builds a header from ~15 conditional prose notes
`agent/tools/read.ts:42-234`. Header spreads `video_note / email_note / chat_note / archive_note / sheet_note / ocr_note / tables_note / dismissed_tables_note / unread_note / low_confidence_note / warning`, each a paragraph of model-facing prose (`chat_note` spans 149–155). Paging, attachment listing, archive/chat detection and hint assembly interleaved with copy.
**Fix:** `pageText()` + `headerFor(rec, hints)` with notes as named constants.

#### A-10 [Medium] Systematic comment rot: orphaned/duplicated JSDoc (seven sites in this cluster)
`chats.ts:101-104` (queue doc above `contextOf`; `queues` is at 121); `documents.ts:33` (`lowConfidencePages` doc above `tableOf`); `context.ts:364` (`freshen` doc above `crossChecks`); `loop.ts:329-330, 574-583` (delegate doc above `guide`); `compact.ts:59+85` (same sentence twice); `delegate.ts:261-266` (callModel doc above `asking`).
**Fix:** reattach/delete; part of the wave-0 sweep with D-08, R-02, H-04.

#### A-11 [Medium] models/*: cross-provider duplication; Anthropic function misplaced
`openaiCompat.ts:99-116` vs `models/index.ts:74-89` (`BUSY_RETRY.sleep`/`DROP_RETRY.sleep` byte-identical); effort calc in both `run()` and `batchParams()`; tools mapping and stop-reason mapping each written twice in openaiCompat (190–197 vs 296–303; 270–276 vs 333–339), a third stop mapping in anthropic.ts:222-232. `listAnthropicModelInfo` (openaiCompat.ts:436-461) is Anthropic-only but lives in the OpenAI-compat file. Three retry loops share a shape with different rules.
**Fix:** one abortableSleep; shared request-body/stop-mapping builders; move the Anthropic call home.

#### A-12 [Medium] Vocabulary drift and shadowed names
`chats.ts:712` (`const now = {…}` shadows imported `now()`); `loop.ts:811/832` (`call` shadowed); code says Chat/session/run/turn/step inconsistently (user strings all say "session"; "step" = model call in loop.ts:47 but tool call in `HelperStep`/`taken`). Literary locals (`sees`, `look`, `said`, `mine`/`theirs`, `tell`, `guide`, `freshen`) read as verbs used as nouns.
**Fix:** one term per concept; rename shadowing locals (see S7).

#### A-13 [Medium] User-facing prose and UI formatting embedded in API logic
`documents.ts:385-404, 473, 623`; `chats.ts:162, 301`; `findings.ts:234`; `workspace.ts:26-27`. `deleteTranscript` builds English plurals and Oxford-comma lists inside the API method; error strings carry settings navigation; `viewDocument` returns paragraph notices. Wording changes mean editing logic (see S4).
**Fix:** messages module; API methods return codes/data.

#### A-14 [Medium] Duplicate `note` key makes a conditional note dead code
`agent/tools/parts.ts:157-161`. Spread `...(records.length > LIST_PAGE ? { note: 'A long list…' } : {})` followed by literal `note: "Each is a document of its own now…"` — the literal always wins; the long-list note can never appear.
**Fix:** merge into one note expression; enable `no-dupe-keys`.

#### A-15 [Medium] `communications()`: O(n²) lookups, double date parse, five unnamed passes
`communications.ts:236-390` (155L, cx 37). `messages.find(…)` per key inside comparators (344, 349–351); `mailDate(m.date)` computed twice per message (283); `'9999'` sentinel date; five sequential passes sharing mutable maps.
**Fix:** index messages once; parse dates once; name the passes.

#### A-16 [Medium] index.ts bootstrap grab-bag; quit logic spans six sites
`index.ts:210-362` (`startEngineProcess` 153L forks the engine and implements media/video/speech/embedder and every ShellCalls dialog); Shell callbacks reference `engine` (327–331) before its declaration (346); module-level `quitting` flag touched by close/session-end/before-quit/will-quit/powerMonitor/confirmQuit (140–149, 156, 192–207, 472–482, 489–504); magic 1568px and JPEG quality 88 inline (294–303). Related: `api/projectFiles.ts:36-125` walker nests ~12 deep, `add(e)` returns true to mean "stop", the walk written twice (74–86, 87–103), source identity a `join(',')` string.
**Fix:** split ShellCalls per concern; document the quit state machine in one place; one generator-based walk with a typed source key.

#### A-17 [Medium] `sessionLedger` reconstructs history by regex over JSON tool output
`agent/compact.ts:137-231` (95L, nesting 10). Re-parses every tool result with `/\bev_[0-9a-f]{8,}\b/g` and `/^--- (?:page|section|frame) (\d+)/gm`, special-casing `open_document`. If a tool's output format changes, the ledger silently degrades — coupling invisible in the types.
**Fix:** tools return structured read metadata (or reads recorded in the store); ledger built from that.

#### A-18 [Medium] `runDelegated`: nested-ternary result chain, five floating mutable locals
`agent/delegate.ts:188-395` (208L, nesting 9). Four-level ternary per call (325–338) containing a side-effecting comma expression `(tell(c), await deps.runTool(c, run.id))`; `asking`, `refusal`, `steps`, `asked`, `taken` mutated across inner closures.
**Fix:** extract `runOneCall()` with early returns.

#### A-19 [Medium] Type-system escape hatches in wiring
`chats.ts:405, 434` (`provider as never`); `api.ts:140, 155` (cast away `Api` to reassign methods); `context.ts:892` (`undefined as unknown as Api`); `engine/index.ts:155`. Each hides a real invariant a reader must reconstruct from prose.
**Fix:** type guards; `Record<keyof Api, Fn>` wrapper map; checked getter for ctx.api.

#### A-20 [Medium] Magic numbers and inline cache caps throughout the cluster
`documents.ts:107, 127, 185, 717, 756-762`; `chats.ts:392-604` (`turn % 6 !== 0` at 602 encodes "every 60s" without saying so); `context.ts:357, 708-709`; `read.ts:15, 389-397`; `anthropic.ts:105, 190` (64000 max_tokens twice). Caches clear wholesale rather than evicting.
**Fix:** named limits with one-line why; comment the cadence.

#### A-21 [Medium] Evidence store configured by post-construction property assignment
`context.ts:642-674, 700-706`; `engine/index.ts:93-96`. `fetchShared`, `fetchPositions`, `onPositions`, `keepCopies`, `afterGrace`, `onOcrJob`, `passwords`, `resolve`, `onAcquire`, `ocr`, `video` assigned after `new EvidenceStore(...)`. The store's real interface is split between its class and two assignment sites.
**Fix:** typed `EvidenceDeps` to the constructor (or one explicit `configure()`).

#### A-22 [Medium] `secondCheckFinding` model call cannot be cancelled or timed out
`api/findings.ts:271-277`. `signal: new AbortController().signal` — a fresh controller nobody holds; every other model call has a cancel path or timeout. The inconsistency is invisible without comparing call sites.
**Fix:** `AbortSignal.timeout(…)` or thread the run's controller.

#### A-23 [Low] Dead/vestigial statements in chats.ts
`chats.ts:559` (`void ended;` on an already-awaited boolean), `343-344` (`opts?.thinking` where opts is always `{ thinking }`).
**Fix:** delete the no-op; drop the `?.`.

#### A-24 [Low] Audit endpoint default inconsistent
`chats.ts:650, 805` ('default') vs `700, 732` and `loop.ts:377, 435, 478` ('api.anthropic.com') for the same no-baseUrl situation.
**Fix:** one `endpointOf(profile)` helper for every audit write.

#### A-25 [Low] `delegatesFor`: one-line indirection with an overstating comment
`loop.ts:330-331`. Just calls `modelCalls(args)` and narrows to `{delegate}`; the "typed apart" comment oversells a structural pick, and the hop complicates tracing `backupCalls`.
**Fix:** inline or rename (`backupDelegateFor`).

#### A-26 [Low] `startRun` provider-resolution repetition
`chats.ts:165-190`. The `missingKey({…profile, hasKey: secrets.has(modelKeyName(profile.id))})` + `deps.modelProviderFor?.(p) ?? createModelProvider(p, secrets)` shape is written three times (main, backup, vision) with inline comments each.
**Fix:** one `providerFor(profile)` local helper (pairs with A-08's requireModelKey).

### 3.5 Shared layer (`src/shared/`)

#### H-01 [High] types.ts: a 2,105-line flat dictionary with 139 exports
38% comment lines, 8,899 comment words in 460 JSDoc blocks. Every domain (workspace, models, evidence, chats, findings, chronology, people, review tables, highlights, audit, sync…) in one file; section headers exist (`// ---------- AI model providers ----------`) but there is no domain split. Consumers import 80-line type lists (api.ts:2-80). Field docs are often useful contract notes, but many read like user documentation ("Owners only: a setup offered by CiteSeal staff, waiting to be accepted or declined.").
**Fix:** split by domain (`types/models.ts`, `types/evidence.ts`, `types/review.ts`…) behind a barrel; keep contract docs, move product explanations to the manual.

#### H-02 [High] `describeAudit`: 526-line prose switch, cx 478; `describeTool` same pattern
`auditText.ts:68-594, 638-757`. ~100 action cases, each a sentence template with nested ternaries; string-cleanup hacks `.replace(' .', '.')` (93–95) and `.replace('  ', ' ')` (111–114) paper over conditional gaps; 92 lines >120 chars (max 510). `describeTool` adds 45 more cases. This is the audit log's voice — product copy fused with data access, duplicated in spirit with the manual. The complexity metric is inflated by template ternaries, but the navigability problem is real: finding how one action reads means scanning hundreds of near-identical cases.
**Fix:** table-driven `action → sentence(parts)` with small named part-builders; build strings without post-hoc replace hacks; keep the wording in one catalog reviewed against the manual.

#### H-03 [Medium] api.ts: 44% comments (3,489 words / 685 lines)
Every `Api` method carries a prose doc; many restate the signature, some carry real contract (permissions, side effects). The contract file reads like a manual chapter.
**Fix:** prune to contract-only docs (what a caller must know that the signature doesn't say); move product explanations out.

#### H-04 [Medium] Misattached JSDoc in types.ts
`types.ts:38-40`: "How hard the model thinks before answering. 'off' asks it not to…" sits above `export type Theme = 'system' | 'light' | 'dark'`; it describes `Thinking` on the next line. Verified example of the S3 rot pattern in the most-read file of the repo.
**Fix:** move the doc to `Thinking`; include in wave-0 sweep.

#### H-05 [Low] providers.ts is mostly fine; minor prose-line length
Preset data with dated policy review (`POLICIES_REVIEWED`) is good practice; a few doc lines run >120 chars (e.g. the `SuggestedModel` header). No structural issue.
**Fix:** reflow long doc lines only.

### 3.6 Server (`server/`)

#### V-01 [Medium] `register()`: 630-line closure factory (same pattern as desktop)
`server/src/routes/chats.ts:32-662`. Interfaces (`ChatRow`, `LockRow`), permission helpers, notify/requeue helpers and ~20 route registrations in one function; section comments help, but the public surface is only visible at the end and helpers share closure state. The desktop's factory pattern (S2) is replicated server-side.
**Fix:** module-level helpers + per-resource route files; keep the transaction/lock helpers as an explicit object.

#### V-02 [Medium] SSE handler nests 11 deep
`server/src/routes/events.ts:30-110` (`streamSSE` callback, 80 lines). Subscription, heartbeat, cleanup and error paths interleaved.
**Fix:** extract heartbeat and cleanup into named helpers; early returns.

#### V-03 [Low] Conformance suites are single 659/460-line functions — but internally fine
`server/conformance/relay.ts:7-666` (`relaySuite`), `shared-chats.ts:5-465`. The length metric overstates the problem: inside are well-named prose `it(…)` tests with clear arrange/act/assert. Navigation, not density, is the issue.
**Fix:** split suites by topic into files; no rewrite needed.

### 3.7 Tests (`tests/`)

#### Q-01 [High] Setup boilerplate copy-pasted across 28–30 files despite helpers.ts
Measured: 30 files rebuild `tempDir()/new Store/new AuditLog/new EvidenceStore`; 28 files repeat the ~10-line `createApi({ secrets: new MemorySecretStore(), openUrl: async () => {}, chooseSavePath: async () => null, connectorFor: () => fx.drive, publicIp: async () => null, clientInfo: () => ({…}) })` stub block, with small variants (some push a connection, some swap modelLabel). `helpers.ts` provides `fixture()` but no API harness, so every file re-declares the stubs. Variants already differ — drift has started.
**Fix:** `helpers.apiFixture()` (or `createTestApi(fx, overrides)`) owning the stub block; migrate files mechanically.

#### Q-02 [Medium] Mega-describe blocks hurt navigation
`files.test.ts:500-1327` (828 lines in one describe), `agent.test.ts:416-1163` (748), `chronology.test.ts:124-641` (518), `partsApi.test.ts:14-530` (517), `reviewTable.test.ts:47-492` (446), `team.test.ts:262-696` (435). Test names are readable prose sentences and assertions are concrete — a strength; the blocks are just too big to scan.
**Fix:** split describes by behavior into sibling files; keep names.

#### Q-03 [Low] helpers.ts compoundFile: 114-line CFB writer inline
`tests/helpers.ts:240-354`. Dense byte-layout code, but documented with spec references ([MS-CFB]) and staged comments; appropriate for a test utility.
**Fix:** none required; optionally move to `tests/lib/cfb.ts` when helpers.ts is next touched.

### 3.8 Scripts, docs, config

#### X-01 [Medium] capture.mjs: 743-line top-level procedural script
`scripts/screens/capture.mjs`. Zero function declarations; identity anonymization (regex over `JSON.stringify(db0)`), workspace copying, session unpacking and screenshot staging run as one sequential script with env-var switches throughout. Comments are good; the shape is the issue — a failure halfway leaves `.screens` in a partial state and a reader cannot see the stages.
**Fix:** stage into named functions (`prepareWorkspace`, `anonymize`, `captureAll`) with a `main()`.

#### X-02 [Low] README.md: 78KB in 563 lines — dense prose paragraphs
Average ~139 chars/line; developer notes written as continuous prose (the commit-message culture extends to docs). Hard to skim for "how do I run X". CLAUDE.md places developer notes in README, so restructure rather than move.
**Fix:** short paragraphs, bullet lists, a table of contents; keep the depth.

#### X-03 [Low] eslint.config.mjs monkey-patches module resolution
`eslint.config.mjs:7-12`. `Module._resolveFilename` is patched to redirect `typescript` → `typescript-6` for typescript-eslint, with a comment stating the removal condition (once typescript-eslint supports TS7). Documented and deliberate, but a fragile global hack in config.
**Fix:** track the upstream support; remove per the comment. No action now.

#### X-04 [Low] site/ is small and clean
1,788 lines of Astro across 22 files, largest 252 lines; worker 27 lines. No findings.
**Fix:** none.

---

## 4. What is fine — do not "fix"

- **offcrypto.ts** is a model byte-format/crypto module: small named functions per scheme, spec citations, named constants, comments explaining *why* (0x36/0x5C derivation). Its comment ratio earns its keep.
- **connectors/** are small clean classes (127–243 lines) sharing real helpers; cross-connector duplication is minimal.
- **forensics geometry** (tables.ts, layout.ts, messageThread.ts, pdfpage.ts): named, measured, justified constants — the comment culture paying off exactly where rationale is non-obvious. (Only their value-restating JSDoc needs pruning, D-28.)
- **zip.ts** stages hostile-input handling clearly with named limits; **spreadsheet.ts's SheetBuilder/ReadSheet/cellNumber** genuinely unify the three workbook readers — the feared three-way parallel logic largely does not exist.
- **define.ts / defineTool** is a clean small abstraction reused by all 48 tools; **ToolKit** centralizes access logging; **apiArgs.ts** validates every IPC argument with zod — a real safety boundary.
- **host.ts**'s 40% comments document the plain-data contract that lets the loop move to another process — load-bearing.
- **withhold.ts, compact.ts** (modulo one duplicated doc), **heic.ts, splitPdf.ts, searchablePdf.ts, video.ts, ocr.ts, textCopies.ts, email/mime.ts, email/msg.ts**: small, focused, determinism comments explain real invariants.
- **rtfToText** reads well despite its nesting metric; **conformance/test prose names** are a strength; **error messages** are consistently user-facing and actionable (the problem is *where they live*, not their quality).
- Long lines that are **SVG path data** (ui.tsx:583) or **prompt prose** (loop.ts) are data, not logic — treat them under A-03/T-05, not as line-length violations.

---

## 5. Suggested tackling order

**Wave 0 — guardrails and rot (days, zero behavior change).**
Reattach/delete all misattached JSDoc (D-08, A-10, R-02, H-04 + sweep for adjacent doc blocks); delete dead code (A-14 duplicate note key, A-23 no-ops); rename shadowing locals (`now`, `call` — A-12, D-06); enable `no-dupe-keys`; attach reasons to bare eslint-disables. Add a glossary header to evidence.ts and Viewer.tsx.

**Wave 1 — mechanical extractions (low risk, big legibility payoff).**
Q-01 test API harness; T-04 split styles.css with an index; T-05 split ui.tsx (icons/format/hooks/brand); A-03 move systemPrompt to a versioned data file; S4 message catalog for user-facing strings (start with D-09/A-13 sites); shared helpers: `walkFolder` (D-17), `sizeText`/`columnName`/header-parse (D-18), `abortableSleep` + stop-mapping (A-11), `endpointOf` (A-24), citation verify/reject tail (A-07); name the magic caps (S8 list).

**Wave 2 — structural splits (medium risk; do with tests green per step).**
R-01 DocumentPane → shell + per-kind panes (media and workbook first); T-01/T-02 tab decomposition onto useLoader/useProjectRefresh; D-01 EvidenceStore facade split; D-03 ensure() strategy table; D-04/D-05 replica merge/dispatch tables; H-02 auditText table-driven; D-13 one re-read policy module; A-09 renderPages split; D-21 one turn renderer.

**Wave 3 — architecture (higher risk; schedule deliberately).**
S2 replace closure factories with explicit-state modules (start A-01 SharedRunController, A-02 staged context); A-06 typed dispatch + derived registries; A-04 per-run RunSession (removes module-level specChars); D-02/D-10 typed reason codes + frozen versioned format strings with round-trip tests; A-17 structured read metadata replacing regex-over-JSON.

**Verification for every wave:** `npm run typecheck && npm run lint && npm test` (note: the linter needs the `typescript-6` alias, X-03). Re-run `docs/code-audit/measure.mjs` to confirm the metrics moved.

---

## Appendix A — metrics snapshot (2026-12-06)

Reproduce: in a scratch directory run `npm i typescript@5`, then from that directory
`node <repo>/docs/code-audit/measure.mjs <repo-root> <out-dir>` (writes `metrics.json` + `summary.json`;
TypeScript is resolved from the working directory). For the CSS:
`node <repo>/docs/code-audit/css.mjs <repo>/src/renderer/src/styles.css`.
Full rankings in `docs/code-audit/metrics-summary.json`.

**Largest files**

| Lines | Comment % | File |
|---|---|---|
| 11,893 | 3% (CSS) | src/renderer/src/styles.css |
| 2,681 | 21% | src/main/evidence.ts |
| 2,645 | 4% | src/renderer/src/Viewer.tsx |
| 2,105 | 38% | src/shared/types.ts |
| 2,048 | 5% | tests/files.test.ts |
| 1,697 | 7% | tests/team.test.ts |
| 1,569 | 0% | tests/agent.test.ts |
| 1,561 | 1% | src/renderer/src/ProjectReviewTables.tsx |
| 1,372 | 10% | src/renderer/src/ui.tsx |
| 1,222 | 5% | src/renderer/src/ProjectBoard.tsx |
| 1,053 | 12% | src/main/xls.ts |
| 1,049 | 1% | src/renderer/src/Connect.tsx |
| 1,010 | 8% | src/main/api/chats.ts |
| 959 | 9% | src/main/agent/loop.ts |
| 954 | 1% | src/renderer/src/ChatTurns.tsx |

**Longest functions (top 15)**

| Lines | Nest | Cx | Where |
|---|---|---|---|
| 2,349 | 2 | 301 | Viewer.tsx:226 `DocumentPane` |
| 1,105 | 3 | 33 | ProjectBoard.tsx:80 `BoardTab` |
| 952 | 1 | 1* | api/chats.ts:58 `chatMethods` (factory; methods counted separately) |
| 852 | 1 | 1* | api/documents.ts:42 `documentMethods` |
| 828 | 1 | — | tests/files.test.ts:500 describe |
| 790 | 3 | 106 | Chat.tsx:39 `ReviewTab` |
| 748 | 1 | — | tests/agent.test.ts:416 describe |
| 709 | 3 | 67 | ProjectReviewTables.tsx:67 `ReviewTablesTab` |
| 690 | 4 | 11 | api/context.ts:205 `createContext` |
| 659 | 1 | — | server/conformance/relay.ts:7 `relaySuite` (tests inside) |
| 630 | 1 | 1* | server/src/routes/chats.ts:32 `register` |
| 600 | 1 | 54 | FilesSearch.tsx:23 `FileSearch` |
| 598 | 1 | 1* | move.ts:55 `createMove` |
| 598 | 1 | 1* | share/replica.ts:105 `createReplica` |
| 577 | 1 | 1* | api/exports.ts:20 `exportMethods` |

\* Factory functions: complexity lives in their inner methods; the length is the scope a reader must scan.

**Complexity / nesting hotspots:** `describeAudit` cx 478; `DocumentPane` cx 301; `readSheet` cx 107; `ReviewTab` cx 106; `decompile` cx 95 nest 13; `readXls` cx 89 nest 13; `findParts` cx 85; `CrossChecksTab` cx 84; `runTurn` nest 12; `projectFiles` walker nest 12; `rtfToText` nest 11 (reads fine — see D-22).

**Comment words by area:** main 72,695 · renderer 27,909 · shared 20,830 · tests 13,832 · server ~5,600 · scripts 1,770. Highest ratios: shared/api.ts 44%, agent/host.ts 40% (load-bearing), types.ts 38%, searchablePdf.ts 36%, paneLayout.ts 35%, readpage.ts 33%.

**Duplication clusters (normalized 5-line windows):** test setup (`tempDir/Store/AuditLog/EvidenceStore`) across 15+ files; `createApi` stub block across 10+ files (28 files carry the `openUrl` stub); `createTools` setup across 4 files; team-test world setup repeated within team.test.ts. Source-level clusters are listed per-finding (S5).
