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

## Second pass: the fourteen left open

The first pass left these for a decision. All were then changed, the same day.

| # | What differed | Now |
| --- | --- | --- |
| 19 | Two segmented looks (`.segmented` + `active`, `.seg` + `on`) for choosing one of a few | One `Segmented` (`ui.tsx`): a radio group, arrow keys move the choice, drawn as `.segmented`. Used for Who's who / messages, Group by, Pages / Thread, the Files filters' Any / Yes / No, Any / All of the tags, and Settings › Workspace server. `.seg` is gone. `.segmented` without it is only a row of buttons that each do something (zoom) or the Files view tabs |
| 20 | "Done" on the export dialog and on an invite link; "Close" elsewhere | "Close". It is the primary button when it is the dialog's one way on (Project settings, Split review, export saved) |
| 21 | The sealed-copy setting written twice, as a checkbox, with different words | One `KeepCopies`, a switch. The rule: a setting that takes effect as it is changed is a switch (`input.switch[role=switch]`); an option saved with a form's button, or a filter, is a checkbox |
| 22 | Status colors borrowed for "invited", "read by OCR", "matched", "already split", "fingerprint conflict", "not sure" | `badge good`, `badge warn`, `badge bad` |
| 23 | Busy buttons: one traced the seal, twelve only changed their words, two to "Working…" | `Busy` (`ui.tsx`) in all of them: the seal tracing and what is happening ("Splitting…", "Transcribing…", "Sending…") |
| 24 | Explanations in the warning color | `banner info` for demo mode, the Box sign-in note, a moved project, "Set up an AI model first". The batch note in Transcribe stays a warning: it is one |
| 25 | Errors as red text in Folders, Move, Relocate; the workspace models' error in a warning banner | `banner bad` with `role="alert"`. `.error` stays for a message under the one field it is about (the unlock password) and a heading in a list |
| 26 | "Put away" and "Dismiss" on the × of a note | "Dismiss" |
| 27 | A button that opens a confirmation ended in "…" in two places and not in eight | All do: "Remove folder…", "Disconnect account…", "Delete table…", "Delete the search text…", "Disconnect from the server…", "Remove from workspace…", "Remove…", and "Cancel batch…" (it was "Cancel", opening a dialog with its own Cancel). Removing a local member said "Remove profile" on the confirming button; it says what the first button said |
| 28 | Expanding rows with no mark (Messages, the chronology's leads, the files a check could not read); a fold whose name changed between "Expand" and "Collapse" | `FoldMark` (`ui.tsx`) on every button that opens what is under it, with one name and `aria-expanded`; the unread-files fold joins the shared `<details>` chevron |
| 29 | The viewer's link-a-file box was a second copy of the file filter, without a clear button, Esc to clear, or generated ids | `FileCombo` (`FileFilter.tsx`) is both. The row under the keyboard is drawn the same in every list (`--hover`), and the letters typed are marked the same (underlined in the accent) in `Picker`, `FileCombo`, the mention list and Search. The tag list searches from the same number of items as `Picker` and says "No tag has that in its name." |
| 30 | The context meter closed on Esc without stopping the key or giving focus back | As `InfoPop`: it takes the key first, stops it, and focus returns to the meter |
| 31 | Column widths remembered only in Files | Also the audit log, the evidence table and the Graph's links, each per project |
| 32 | Explanations on badges reachable only by pointing | A badge with a note (`data-note`, same words as its `title`) can be reached with Tab and shows the note while it has the keyboard |

Added to **The pattern to use**: `Segmented`, `Busy`, `FoldMark`, `FileCombo`, `KeepCopies`, `badge good | warn | bad`,
`banner info`, a switch for a live setting, "…" on any button that asks before acting, "Close" and "Dismiss".

## Not seen running

The second pass was checked by the tests, by type and by retaking Settings, Sources, Files and Search. These were
changed but not looked at on screen, because the workspace copy had nothing to show them with: the segmented
controls in the tag list, the Files filters and Who's who; the fold marks in Messages and the chronology's leads;
the keyboard note on a badge; the busy label on each button while its action runs.
