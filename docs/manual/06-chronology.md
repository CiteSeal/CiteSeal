# 6. Chronology

The **Chronology** tab lists what happened and when, earliest first. Each entry is a **fact**: a date, what
happened in a sentence or two, the people involved, a few short **issues** it bears on, and the passages that show
it. A fact's quotes are checked word for word against the stored page, as a finding's are, and a fact whose quote
is not on the page is not saved.

The facts sit in one panel, with a heading for each year that stays at the top while you scroll through that year.
Beside the dates runs a line, unbroken from the first year to the last fact: a seal on it marks a confirmed fact and an
open ring one still proposed, so you can see what is left to check without reading every fact. Each year is a station on
the line, with how many facts it holds and how many are proposed. Once every fact of a year is confirmed, its station
carries the seal and the heading says so ("7 facts, all confirmed"). A fact that quotes several passages shows the first; **Show 2 more passages**
(or as many as there are) shows the rest. A line under the filters says how many facts are shown and how many of
them are proposed.

![The chronology: facts in date order beside a line of time, a seal on the confirmed ones, and a dashed stretch marking seven months with nothing on record](../screens/chronology.png)

**Building one.** Ask the assistant, for example "Build a chronology of the events in these documents", or press
**Ask the assistant to build one** on the empty tab. It adds each dated event it finds as a fact, which starts as
**proposed**. It reads the chronology first, so asking again does not add the same event twice: an event already
there with the same date and the same quote is refused. When two documents give different dates or accounts of the
same event, it adds each as its document gives it and records a finding about the conflict, quoting both.

**Checking it.** Each fact has **Confirm**, **Reject** and **Reopen**, as a finding has, and who decided and when is
recorded. **Confirm all proposed** confirms every proposed fact the list shows at once (with a filter on, it
says how many, and confirms only those). It asks first: each fact is recorded as confirmed by you, and the audit log
names each one and notes they were confirmed together, so use it only for facts whose passages you have read. **Undo**,
on the line under the filters, puts that batch back to proposed straight afterwards. Click a document's name under a
quote to open it at that page. Rejected facts are hidden; the status menu under **Filters** shows only the proposed
facts (the ones still waiting for a decision), only the confirmed or only the rejected ones, or every fact.

**Dates.** A fact's date is as precise as the documents allow: a year (`2019`), a month (`2019-03`) or a day
(`2019-03-04`), with a time (`2019-03-04 14:30`) when one is written. It is shown in words, such as "March 2019".
Tick **The documents give this date only roughly** when they say "about" or "early March"; the date then reads
"About March 2019". For something that lasted a while, give **Until** as well. A year comes before the months in
it, and a month before its days.

**Nothing on record.** Where the chronology has a long stretch with nothing in it, the line of time turns to dashes
between the two facts, with how long it lasts beside it ("about 7 months") and a sentence saying so: "Nothing on record
between April 2019 and November 18, 2019." A stretch counts when it is
longer than a month and at least three times the usual space between facts in this chronology. It describes the
chronology, not what happened: nothing may have happened then, or nothing was found or added. The line is not shown
while a filter narrows the list.

**Finding your way.** Type in the search box to show the facts whose statement, people, issues or quotes contain the
words. **Filters**, beside it, opens a panel to choose a person, an issue, a range of dates (a fact counts when any
part of its date falls in it) or a status; the button counts the filters that are on. Click a person or an issue on a
fact to show only the
facts that name it; click it again to show them all. While a person or an issue is chosen, a line above the facts says
how many name it and the span of time they run over, for example "Ana Diaz is named in 3 facts, from January 14, 2019
to November 18, 2019". **Clear filters**, on that line, shows every fact again.

A long chronology is drawn as you scroll: the first 150 facts at once, more as you near the end of them. A fact you
open from search is drawn wherever it is.

## Adding and changing a fact yourself

Press **Add a fact** and fill in **When**, **What happened**, and, if you wish, **Until**, **People** and
**Issues** (separate several with commas). **Add a quote** works as it does for a finding: choose the document, give
the page (or section, or frame) and paste the words exactly. Without a quote the fact is saved and marked **note**: it
rests on what you know, with no document behind it.

You can also add a fact while reading a document: select the words that show the event and press **Add to
chronology**. The form opens in the panel beside the page with those words as its quote.

Press **Add to chronology** to save it. The new fact is brought into view where it falls in time, and marked for a
moment. A fact you write carries your name and starts as confirmed, as your own finding does.

**Edit** on a fact changes its date, statement, people and issues. Its quotes stay as they were checked; to quote
other words, add a new fact. A changed fact shows who changed it and when. If it is someone else's, it goes back to
proposed, so that someone confirms it as it now reads; one you wrote yourself stays confirmed in your name.

## Exporting the chronology

Press **Export…** on the Chronology tab and choose:

- **PDF**, to read and hand over: each fact in date order with its quotes, their documents and fingerprints, who
  recorded it and who confirmed it, the lines marking long stretches with nothing on record, and the rejected facts at
  the end.
- **CSV, for a spreadsheet**: one fact a row, every status included, to open in Excel or Numbers.

Neither includes the documents. Each export is written to the audit log with the file's fingerprint, shown when the
file is saved. The project's PDF report and JSON export also include the chronology (see
[Exporting a review](12-audit-evidence-and-export.md#exporting-a-review)).
