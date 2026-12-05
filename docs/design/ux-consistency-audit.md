# UX consistency audit

5 December 2026. A pass over every screen for controls that do the same job in more than one way, followed by a
change that moves each onto its newest implementation. This file records what was found, what was changed, and
what is still open, so the next repeated control starts from the shared one.

## How it was done

- **Pictures.** `scripts/screens/capture.mjs` with `SCREENS_FORMS=1` took 50 screens, forms, dialogs and menus from
  an offline copy of a workspace, before and after. Chronology, People and Review were empty in that copy, so
  those tabs were audited from the code only.
- **Measurements.** `SCREENS_MEASURE` gave the height, corner and type size of every button and field. They already
  agree: 32 px / 8 px / 14 px for a control, 24 px / 6 px / 12 px for a small one. What differed was markup,
  keyboard behavior, wording and class names, not pixels.
- **Code.** Every use of each pattern in `src/renderer/src` was listed and dated with `git log -S`, to find the
  newest form of it.

## The pattern to use

| Job | Use | Not |
| --- | --- | --- |
| Choose one of a list | `Picker` (`Picker.tsx`) | a native `<select>` (none are left) |
| A row's or heading's less frequent actions | `Overflow` (`Overflow.tsx`), with `icon="kebab"` beside a sidebar row | a hand-built `role="menu"` |
| Keyboard in any menu | `menuKeys` (`Overflow.tsx`) | a copied arrow-key handler |
| Ask before something that cannot be undone | `ConfirmButton`, or `ConfirmDialog` when a menu item opens it (`ui.tsx`) | a `Modal` with its own Cancel and danger buttons |
| Filter a list by words | `div.filter-search` > search icon + `input type="search"`, `aria-label` saying what is filtered, placeholder "Filter by …" | a bare input |
| The bar a filter sits on | `div.filter-bar` | `chron-bar`, `audit-bar`, a `row` |
| How many are shown | `span.filter-tally.muted.small` with `aria-live="polite"` | a one-off tally class |
| Nothing matches the filters | `.filter-none`: "No X matches these filters." then `button.link` "Clear filters" ("this filter" / "Clear filter" where there is only one) | muted text beside a small button, an `Empty` |
| Type part of a file's name and choose | `FileFilter`; its `Marked` marks the letters typed, `li.list-more` says how many more | inline styles, unmarked names |
| Proposed / confirmed / rejected | `StatusBadge` (`ui.tsx`): confirmed always carries the seal | `badge status-…` written out |
| One of a few cards | `div.choices[role=radiogroup]` > `button.choice[role=radio][aria-checked]` | `aria-pressed` on a single choice |
| A two-way view switch | `span.segmented[role=group]` > buttons with `active` and `aria-pressed` | `active` alone |
| An icon-only button | `icon-btn` (with `ghost` on a surface that has no edge) | `icon-button` (removed) |
| A warning, an error | `div.banner`; `div.banner.bad[role=alert]` | `banner warn` (removed: plain is the warning) |
| Key names in hints | `<kbd>Enter</kbd>`, `<kbd>Esc</kbd>` | `↵`, `esc` |

## Found and changed

| # | What differed | Where | Now |
| --- | --- | --- | --- |
| 1 | The project's "⋯" / "⋮" menu was a copy of `Overflow`: no tooltip on its button, a separator with no role, disabled items not skipped, pinned to the window's bottom where `Overflow` opens upward | `ProjectMenu.tsx` | Uses `Overflow`. `Overflow` took the one thing the copy did better: it comes back inside the window's left edge. The upward flip measures its button instead of assuming 44 px |
| 2 | The same arrow-key handler written three times | `Overflow`, `ProjectMenu`, `UserMenu` | One `menuKeys` |
| 3 | Two classes for an icon-only button; the newer one was not muted | `Overflow`, `ProjectMenu`, `styles.css` | `icon-btn` everywhere |
| 4 | Delete project and Remove model built their own confirm dialogs. Remove model closed before the removal ran and could be pressed twice | `ProjectMenu.tsx`, `Connect.tsx` | `ConfirmDialog`, split out of `ConfirmButton`: it holds its buttons until the action ends |
| 5 | The Files filter was not a search field (no clear button, Esc did nothing), unlike the six other filters; nor was "Find a tag" | `FilesList.tsx` | `type="search"` |
| 6 | The messages filter was labeled only "Filter" | `Communications.tsx` | "Filter the people" / "Filter the conversations" |
| 7 | Three names for one bar (`chron-bar`, `audit-bar` with the same rules, `row hl-bar`) | Chronology, People, Review, Messages, Audit, Highlights | `filter-bar` |
| 8 | `hl-tally` repeated `filter-tally`; the Graph's and People's counts were not announced | Highlights, Files, People | `filter-tally`; `aria-live` |
| 9 | "Nothing matches" drawn five ways, with "Clear filters" as a link, a small button, a plain button, or missing | Chronology, Review, Audit, People, Messages, Timeline | `.filter-none` with a link. Messages had no way to clear, and a `<p>` inside a `<ul>` |
| 10 | Confirmed carried the seal in Findings and People but not in Chronology, search results or a person's facts | `ProjectChronology`, `FilesSearch`, `ProjectPeople` | `StatusBadge` |
| 11 | The link-a-file box did not mark the letters typed, and styled its "N more" row inline | `ViewerPanel.tsx` | `Marked` and `list-more` from `FileFilter` |
| 12 | Search (⌘K) marked hits with `<strong>`; the other lists use `<mark>` | `Palette.tsx` | `<mark>`, one style |
| 13 | Key hints: "esc" and "↵" in Search, "Esc" and "Enter" in `Picker` | `Palette.tsx` | "Esc", "Enter" |
| 14 | "Group by" switch had no `aria-pressed`; the switch above it in the same file did | `Communications.tsx` | Added |
| 15 | Single-choice cards said `aria-pressed`, so they also took the pressed-button ink that the newer ones (Transcribe, Project settings) do not | `Welcome.tsx`, `Reviewer.tsx` | `radiogroup` / `radio` / `aria-checked` |
| 16 | `banner warn` drew exactly as `banner`; three error banners had no `role="alert"` | `Speech`, `ProjectSources`, `App` | Removed; added |
| 17 | "has not joined yet" in Settings, "invited, not joined yet" on a project's team | `Settings.tsx` | The newer wording |
| 18 | Styles for a `.model-menu` nothing draws; `.picker-pop` missing from the reduced-motion list | `styles.css` | Removed; listed |

## Left as they are, on purpose

- **Files › Search box** (`.search-box`): a form with its button inside, not a filter.
- **Account menu** (`UserMenu`): opens upward from the sidebar's foot, with a heading and radio items. It shares
  `menuKeys` and the `.menu` styles only.
- **Tags** (`TagPicker`): several can be ticked, so it is a small dialog, not a `Picker`.
- **Mention box**: Tab chooses, because it is in a text area. **Relation box** in the viewer: Enter chooses only once
  an option is pointed at.
- **Cloud provider cards** in Settings: pressing the chosen one again un-chooses it, so `aria-pressed` is right.
- **Theme swatches**: real radio inputs.
- **Review table states** ("answered", "changed", "empty") are not the three review statuses and keep their own badge.

## Still open

Each of these is a real difference that was not changed here, because it needs a decision or changes more of what
people see than a consistency pass should.

1. **Two segmented looks.** `.segmented` + `active` (Files views, People/Messages, zoom) and `.seg` + `on` (tag
   filter, date mode, Settings › Workspace server) are drawn differently for the same job. One `Segmented` component
   should replace both.
2. **Closing a dialog.** "Close" is the primary button in Project settings and Split review, a plain button in
   Speech; "Done" in Export and in Settings › Team.
3. **A switch or a checkbox.** Only a project's Team list uses `role="switch"`; every other on/off setting is a
   checkbox. "Keep a sealed copy" is written twice (Settings, Sources) with slightly different words.
4. **Status colors borrowed for other meanings.** `status-proposed` for "invited" and "read by OCR",
   `status-confirmed` for "matched" and "already split", `status-rejected` for "fingerprint conflict". Tone classes
   (`badge good | warn | bad`) would say what is meant.
5. **Busy buttons.** Search shows the seal tracing and sets `aria-busy`; eight others only change their words, two of
   them to "Working…".
6. **Neutral notes in the warning color.** Five plain banners explain rather than warn (demo mode, Box, moved
   project, project models, Transcribe) and could be `banner info`.
7. **Errors as text.** `div.error` in Folders, Move and Relocate where other dialogs use `banner bad`.
8. **Dismiss buttons.** Four classes and two words ("Dismiss", "Put away") for the × on a note.
9. **Ellipsis on destructive buttons.** "Delete this transcript…" and "Delete project…" have one; "Delete table",
   "Remove folder" and "Disconnect account" open a dialog too and do not.
10. **Disclosure.** `<details>` with a drawn chevron, a button with the chevron icon, and "Show" / "Hide" text
    buttons; two expanding rows (Messages, chronology leads) show no mark at all.
11. **Type-to-choose lists.** `mention-list li.on` and `ms-option.active` are two row styles; `FileFilter`,
    `Mention` and the viewer's two boxes could be one component. "Nothing found" is worded differently in each.
12. **Context meter popover** closes on Esc without stopping the key or returning focus, unlike `InfoPop`.
13. **Remembered column widths** only in Files; Audit, Sources and the Graph's table sort with `useSort` but do not
    pass `widthsKey`.
14. **Tooltips only on hover** (`title=`) for explanations beside controls that use `InfoTip` in the same row.
