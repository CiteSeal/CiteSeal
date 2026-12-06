# 6. Chronology

The **Chronology** tab lists what happened and when, earliest first. Each entry is a **fact**: a date, what
happened in a sentence or two, the people involved, a few short **issues** it bears on, and the passages that show
it. A fact's quotes are checked word for word against the stored page, as a finding's are; a fact whose quote is not
on the page is not saved.

The assistant builds the chronology from the documents and you confirm or reject each fact. You can also
[add and change facts yourself](#adding-and-changing-a-fact-yourself), filter the list by person, issue, date or
status, and [export it](#exporting-the-chronology) as a PDF, a Word document or a CSV.

The facts sit in one panel; each year's heading stays at the top while you scroll through that year. The filters,
the buttons beside them and the count under them stay above the list as it scrolls.
A day is said once: the first fact of a day gives its date ("November 5, 2005", or "November 5, 2005 at 08:00"
when it has a time), and the facts after it on the same day give only their time ("10:29"), or nothing when they have
none. Point at a time to see its date. A fact over a period, or one the documents only date roughly ("About November 5,
2005"), always gives its date in full.

Beside the dates runs a line, unbroken from the first year to the last fact. A seal on it marks a confirmed fact and
an open ring a proposed one, so you can see what is left to check at a glance. Each year has a mark on the line,
showing how many facts it holds and how many are proposed. Once every fact of a year is confirmed, its mark carries
the seal and the heading says so ("7 facts, all confirmed"). A fact that quotes several passages shows the
first; **Show 2 more passages** (or as many as there are) shows the rest. A line under the filters says how many facts
are shown and how many of them are proposed.

![The chronology: proposed facts in date order beside a line of time, each with its people, its quote and where the quote is, and a dashed stretch marking about eight months with nothing on record](../screens/chronology.png)

## Building a chronology

Ask the assistant, for example "Build a chronology of the events in these documents", or press
**Ask the assistant to build one** on the empty tab. While an assistant is already at work in one of the project's
sessions, the empty tab says so and offers **Go to the session** instead, and the facts it adds appear as it saves
each step. The assistant adds each dated event it finds as a **proposed** fact. It reads the chronology first, so
asking again does not add the same event twice: the app refuses an event already there with the same date and quote.
When two documents give different dates or accounts of the same event, it adds each as its document gives it and records
a finding about the conflict, quoting both.

A long document, such as a police report of a thousand pages, is not covered by reading its first pages. Before it
starts and again before it says the chronology is complete, the assistant checks what the chronology covers: how many
dates each stretch of 50 pages holds, how many facts quote pages in that stretch, and which of the project's documents
no fact quotes yet. It works through the stretches that hold dates and no facts, and names in its answer any it did
not reach. You can ask for the same check yourself, for example "Which parts of the CASO report does the chronology
not cover yet?". Dates are found by their form, so a stretch can hold dates that are not events (a date of birth, a
case number that looks like a date); a stretch left without facts is a place to look, not proof that something is
missing.

## Checking the facts

Each fact has **Confirm**, **Reject** and **Reopen**, as a finding has, and who decided and when is
recorded. **Confirm 685 proposed facts…**, in the **⋯** menu beside **Add a fact**, confirms every proposed fact the
list shows (the number is how many that is; with a filter on, only those). It is kept in the menu, apart from the
everyday buttons, because it decides many facts at once. It asks first: each fact is recorded as confirmed by you, and the audit log names each one
and notes they were confirmed together, so use it only for facts whose passages you have read. **Undo**, on the line
under the filters, puts that batch back to proposed right afterward. Click a document's name under a quote to open
it at that page. Rejected facts are hidden. The status menu under **Filters** shows only the proposed facts (those
still waiting for a decision), only the confirmed, only the rejected, or every fact.

## How dates are written

A fact's date is as precise as the documents allow: a year (`2019`), a month (`2019-03`) or a day
(`2019-03-04`), with a time (`2019-03-04 14:30`) when one is written. It is shown in words, such as "March 2019",
or "About March 2019" when the documents give it only roughly. In the list, a fact dated only to a year comes before
facts dated to a month in that year, and a month before its days.

## Nothing on record

Where the chronology has a long empty stretch, the line turns to dashes between the two facts,
with the length beside it ("about 7 months") and a sentence: "Nothing on record between April 2019 and November 18,
2019." A stretch counts when it is longer than a month and at least three times the usual space between facts in this
chronology. It describes the chronology, not what happened: nothing may have happened then, or nothing was found or
added. The dashes are not shown while a filter narrows the list.

## Finding your way

Type in the search box to show the facts whose statement, people, issues or quotes contain the
words. **Filters**, beside it, opens a panel to choose a person, an issue, a range of dates (a fact counts when any
part of its date falls in it) or a status; the button counts the filters that are on. Click a person or an issue on a
fact to show only the facts that name it; click it again to show them all. While one is chosen, a line above the
facts says how many name it and the span they cover, for example "Ana Diaz is named in 3 facts, from January 14, 2019
to November 18, 2019". **Clear filters**, on that line, shows every fact again.

A long chronology is drawn as you scroll: the first 40 facts at once, then 100 more each time you near their end. A
fact you open from search is drawn wherever it is.

## Pages a provider refused

When a model's provider has refused pages for their content and nothing has read them since, the tab opens with a
note: "Not read: 60 pages in 1 document". **Show** lists them; **Read these with …** has another model read them now,
and the backup reader setting has one read whatever is refused from then on. See
[chapter 13](13-ai-models.md#when-a-provider-refuses-what-it-is-sent).

## Leads the app finds

Above the facts, when no filter is on, the app points out two kinds of lead. Neither is a finding: each says where to
look, for a person to read and decide.

- **Facts that may contradict each other.** Two facts whose statements are about the same thing (most of their words
  the same, leaving dates and numbers aside) but whose dates do not overlap ("Dated apart"), or whose dates overlap but
  whose amounts differ ("Different figures: 4500 and 5000"). They may be two events, or the documents may disagree.
  Press the line to list the pairs; **Show** scrolls to each fact. Rejected facts are left out.
- **Documents referred to but not in the project.** Press **Find documents referred to but missing**
  and the app reads the documents the project has read so far for file names ("Invoice 2023-114.pdf") and for
  exhibits, annexes, appendices, schedules and attachments by their number or letter ("Exhibit 12", "Annex B"), and
  lists those no file in the project's folders is named for, opened or not, with where each is mentioned. An email's
  attachments count as in the project, and a document's own stamp ("EXHIBIT 3" on the exhibit itself) is not a
  reference. The document may be elsewhere, under another name, or not exist.

## When the assistant corrects its own facts

The assistant can fix a fact it proposed, or one a helper proposed, as long as it is still **proposed**: no one has
confirmed it, rejected it or changed it, and no person wrote it. It can correct the date, the statement, the people and
the issues, and add or replace the quotes. Each new quote is checked word for word, as on adding, and a correction with
a quote that is not on the page is refused, leaving the fact as it was. It can also **withdraw** a fact that should
not be there at all, such as the same event entered twice. A withdrawn fact is not deleted: it is set aside as
rejected, with a **withdrawn** badge, and **Reopen** brings it back.

Either way the assistant gives a reason, and the fact shows it under who proposed it: "Amended by the assistant
(DeepSeek / deepseek-chat) on Dec 4, 2026, 3:12 PM: The issue label was misspelled", or "Withdrawn by the assistant
…". The audit log records what the fact said before and after each correction, and the chronology's PDF shows the
same lines. The assistant cannot touch a fact a person wrote, confirmed, rejected or changed: the app refuses it, and
the assistant tells you in its answer what it thinks is wrong.

## Adding and changing a fact yourself

Press **Add a fact** and fill in **When**, **What happened**, and, if you wish, **Until**, **People** and
**Issues** (separate several with commas). **Add a quote** works as it does for a finding: choose the document, give
the page (or section, or frame) and paste the words exactly. A fact without a quote is saved and marked **note**: it
rests on what you know, with no document behind it.

Tick **The documents give this date only roughly** when they say "about" or "early March"; the date then reads "About
March 2019". For something that lasted a while, give **Until** as well.

You can also add a fact while reading a document: select the words that show the event and press **Add to
chronology**. The form opens beside the page with those words as its quote.

To save the fact, press the form's own **Add to chronology** button. It saves the fact whether you opened the form
with **Add a fact** or from a document. The new fact is brought into view where it falls in time and marked for a
moment. A fact you write carries your name and starts as confirmed, as your own finding does.

**Edit** on a fact changes its date, statement, people and issues. Its quotes stay as they were checked; to quote
other words, add a new fact. A changed fact shows who changed it and when. If it is someone else's, it goes back to
proposed, so that someone confirms it as it now reads; one you wrote yourself stays confirmed in your name.

## Exporting the chronology

Choose **Export…** from the **⋯** menu beside **Add a fact** and choose:

- **PDF**, to read and hand over: each fact in date order with its quotes, their documents and fingerprints, who
  recorded it and who confirmed it, the lines marking long stretches with nothing on record, and the rejected facts at
  the end.
- **Word document**, to edit and send on: the same as the PDF, as a table in Word, followed by the facts that may
  contradict each other and the rejected facts.
- **CSV, for a spreadsheet**: one fact a row, every status included, to open in Excel or Numbers.

In the PDF and the Word document, as on the screen, each day's date is given once and the facts after the first on
that day give only their time. The CSV gives every fact its whole date, in its own columns, for sorting.

The PDF and Word exports list under **Not read** any pages a model's provider refused in this project that no
model has read since ([chapter 13](13-ai-models.md#when-a-provider-refuses-what-it-is-sent)).

None includes the documents. Each export is written to the audit log with the file's fingerprint, shown when the
file is saved. The project's PDF report and JSON export also include the chronology (see
[Exporting a review](12-audit-evidence-and-export.md#exporting-a-review)).
