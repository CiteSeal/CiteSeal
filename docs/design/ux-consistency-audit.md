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

## Third pass: a second audit

A second audit, the same day, of what the first did not look at (dialogs, forms, headings, the buttons on each
row, how dates and counts are written) and of whether the rules above held everywhere.

### Rules above that had been missed

| # | Where | Now |
| --- | --- | --- |
| 33 | The audit entry dialog still wrote `banner warn`, and its problem banner was not an alert | `banner`, and `banner bad` with `role="alert"` |
| 34 | "Set up an AI model first" was still a warning in Second check and in the model choice; so were five other notes that only explain (connect storage first, only an owner can change this, nothing shows where to split, this file looks like it holds several documents) | `banner info` |
| 35 | **Confirm all proposed** in Review tables and Chronology each built its own dialog; the Review one closed before it had confirmed anything | `ConfirmDialog` with `tone="go"` (a primary button, since nothing is taken away), and the buttons end in "…" |
| 36 | Ten save buttons only went gray while saving | `Busy`: "Checking the quotes…" where a quote is checked, "Saving…" otherwise. Also Load older entries |
| 37 | Second check could be closed with Esc while it was asking | Held until it answers, as the other dialogs are |
| 38 | The chronology's count was not announced | `aria-live` |
| 39 | **Export review** opens a dialog and had no "…"; a note's × said "Dismiss" but its tooltip "Put this note away" | "Export review…"; "Dismiss this note" |
| 40 | The toast's and the tray's × were their own button styles; `small-icon` only worked in the viewer's header, though four other places used it | `icon-btn ghost small-icon` for every small ×, and `small-icon` is a general class |

### New in this pass

| # | What differed | Now |
| --- | --- | --- |
| 41 | The button that saves: "Save" and "Save changes" for an edit; "Save" and "Add to …" for something new | An edit is **Save changes** (project, document details, team member, a comment). Something new is **Add to …** (findings, chronology, who's who). **Save** stays where a setting or a name is saved in place |
| 42 | A document's date was written "14 March 2024" in Files, the timeline and the viewer, and a fact's "March 14, 2024" | One helper (`factDateLabel`): "March 14, 2024" |
| 43 | Counts written by hand ("1 reply" / "N replies", "step" + "s") in Messages, sessions, highlights, the audit log and the message box | `count()` |
| 44 | The review panel's buttons ran Confirm, Reject, Reopen, Write; a fact's and a person's run Edit, Reopen, Reject, Confirm | The second order everywhere, with the confirming button last |
| 45 | A field marked wrong with `aria-invalid` (context size, summarize-at in a model's settings) was not drawn red; only `input.invalid` was | Both are |
| 46 | "Date written" explained its form as "YYYY, YYYY-MM or YYYY-MM-DD"; every other date field says "2019, 2019-03 or 2019-03-04" | The same words (`FACT_DATE_FORMS`) |
| 47 | Sections inside Project settings were `h2`, under a dialog title that is already the `h2` | `h3` |
| 48 | "Filter documents by name" | "Filter by document name", as the other filters are worded |
| 50 | The Highlights bar's buttons were small buttons stretched to full height: a control's height with a small one's type and corners (found by measuring) | Ordinary buttons |
| 49 | 80 lines of styles for the old model menu's rows, used by nothing | Removed |

### The eight looked at and left, then changed

| # | What differed | Now |
| --- | --- | --- |
| 51 | Removing a highlight, a captured frame, a link or a reply acted at once, with no question and no way back | It leaves the screen at once and a notice says so with **Undo** for six seconds. The removal is carried out, and written to the audit log, only when the notice goes (by itself, by its ×, or when another notice or closing the window takes its place); Undo puts it back with nothing recorded. `ctx.removeLater(message, commit, undo)` in `App.tsx`; the viewer hides what is waiting through `useViewedDocument` |
| 52 | A highlight's and a note's color was a choice of one marked as a toggle | A radio group (`Swatches`). The color filter on the Highlights tab stays a toggle: pressing the chosen color shows all again |
| 53 | Three form checkboxes were `label.row` | `label.check`. "Only rows not yet confirmed" stays as it is: it is a control on a filter bar, not an option in a form |
| 54 | Enter did nothing in the add and edit forms for findings, facts and who's who on their tabs | `enterSaves` (`ui.tsx`): Enter in a one-line field saves, as in a dialog's form; not in a text area or a box that opens a list |
| 55 | "Change this fact", "Change this entry" | "Edit this fact", "Edit this entry", as "Edit project" and "Edit the review table" |
| 56 | A finding's Second check, Reopen, Reject and Confirm were full size, and Confirm was always the primary button | Small, and Confirm is primary only while the finding is proposed, as on a fact and a person. A finding still has no Edit: the app has no way to change one after it is recorded |
| 57 | Four classes for the buttons at the end of a row; five sheets that open (menu, tag list, picker, context meter, mention list) each restating their ground, edge, corner and shadow; three footers; four muted counts | `row-actions`; one shared rule for each of the others |
| 58 | "3 of 12", "2 of 4 done", "Showing 40 of 120 documents" | "N of M things": "3 of 12 pictures", "2 of 4 steps done", "40 of 120 documents shown" |

## Not seen running

The second pass was checked by the tests, by type and by retaking Settings, Sources, Files and Search. These were
changed but not looked at on screen, because the workspace copy had nothing to show them with: the segmented
controls in the tag list, the Files filters and Who's who; the fold marks in Messages and the chronology's leads;
the keyboard note on a badge; the busy label on each button while its action runs.
