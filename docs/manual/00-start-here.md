# Start here: CiteSeal in plain words

This page is for anyone who has never used CiteSeal or an AI tool for document review. It walks through one real
example from start to finish. When you want the full detail, [chapter 1](01-getting-started.md) and the chapters after
it have it.

## What CiteSeal does, in one paragraph

Imagine handing a stack of documents to a very fast junior colleague and asking, "When did Harvard change what its
readers were told about race?" They read everything, come back with answers, and for every claim they show you the
exact sentence and the page it came from. You then decide, one by one, whether each claim holds up. CiteSeal works
like that, on your computer. The "colleague" is an AI model that suggests answers, and you make the decisions.
CiteSeal also checks that every quote it shows you really is, word for word, on the page it says.

## The example we'll use

We'll use *Students for Fair Admissions v. Harvard*, the 2018 trial over how Harvard admitted students. Its records
are public, and you can follow along with the same files:
[download them as one ZIP file](https://github.com/tyleransom/SFFAvHarvard-Docs/archive/refs/heads/master.zip)
from the [SFFAvHarvard-Docs collection](https://github.com/tyleransom/SFFAvHarvard-Docs) on GitHub,
then unzip it. You get a folder, **SFFAvHarvard-Docs-master**, with three smaller folders inside. Rename it
**SFFA v Harvard** if you like; the app doesn't mind.

- **TrialExhibits**: 36 PDFs, such as Harvard's "reading procedures" (the instructions given to the people who read
  applications) for different years.
- **TrialTranscripts**: 15 PDFs, one for each day of the trial.
- **AmicusBriefs**: one brief filed by an outside group.

Your question: *What were application readers told about race, and did that change between the Class of 2018 and the
Class of 2023?*

## What you need before you start

1. **The documents**, in a folder on your computer, or in Dropbox or OneDrive.
2. **An AI model to do the reading.** This is a service you sign up for separately, such as Claude, DeepSeek or Qwen.
   It gives you an access key (an **API key**): a long password that lets CiteSeal use your account.
   If your documents must never leave your computer, you can instead run a model on the computer itself with a free
   program such as Ollama.
   [Chapter 2](13-ai-models.md) helps you choose.
3. **About ten minutes** for the first setup.

## Step 1: Install and open the app

Download CiteSeal from [citeseal.org/download](https://citeseal.org/download/) and install it like any other program.
On a Mac, drag it to Applications. On Windows, run the installer.

## Step 2: Tell it who you are

The first time it opens, CiteSeal asks for your name. That's the only thing you have to fill in. It also asks what
kind of work you do (for our example, **Legal and litigation review**) so the assistant focuses on what matters in
your field. You can press **Skip setup** and come back to the rest later.

Your name stays on your computer. It's used to show who did what in the project's history.

## Step 3: Connect the AI model

On the Home screen, the first step is **Connect an AI model**.

1. Pick the service from the list, for example **DeepSeek**.
2. Paste the access key the service gave you.
3. Press **Save and test**. A green result means it worked.

Each service in the list carries a short note about what it does with your documents, and a mark: **Private**
(it runs on your own computer) or **Public** (a company's service receives the text). An address the app does not
recognize is marked **Not classified**; treat it as public. For confidential material, read that note before choosing.

## Step 4: Make a project

A **project** is one case or matter. Press **New** next to Projects in the sidebar.

- **Project name:** `SFFA v Harvard`
- **What is this review about?** `Find every reference to race in the trial exhibits, and how readers were told to
  use it.`

The assistant reads this description, so write it as you'd brief a colleague.

## Step 5: Point it at the documents

In the new project, open the **Sources** tab and choose **A folder on this computer**. Pick the **SFFA v Harvard**
folder.

CiteSeal can now *read* these files. It can't change, move or delete them, ever.

## Step 6: Ask your question

Open the **Sessions** tab and press **New session**. A **session** is one conversation with the assistant about the
project. Type your question in the box at the bottom, the way you'd say it to a person:

> Compare what the Class of 2018 and Class of 2023 reading procedures tell readers about race when they give the
> personal rating. Quote each one and give the page.

Press Enter. You'll see the assistant work, step by step:

- "Searched all documents: *reading procedures*"
- "Opened document P001.pdf, pages 1–18"
- "Opened document P633.pdf, pages 1–20"

**It will often ask you questions first.** For example: *"Which versions of the reading procedures should I treat as
the two in scope?"*, with a few choices to click, or a box to answer in your own words. Answer them. It's the same as
a colleague checking they've understood the job.

### Choosing how hard it thinks

Next to the model's name in the message box you'll see something like **· thinking high**. Click it to see the
**Thinking** slider. Further right means the model thinks longer before it answers: slower, but better on hard
questions like comparing two versions of a document. Further left is quicker, fine for simple jobs like "list the
files in this folder". If you're not sure, leave it where it is.

## Step 7: Check what it found

When the assistant spots something worth recording, it saves a **finding**: a short statement, the exact quote, and
the page. In our example it might record:

> **"Class of 2023" reading procedures first add an explicit no-race instruction for ratings.**
> Quote: *"readers should not take an applicant's race or ethnicity into account in making any of the ratings other
> than the Overall rating"* (P723.pdf, page 3).

It can also record things you'd want to know about the documents themselves, such as:

> **P633 and P723 are duplicate exhibit copies of the same Class of 2023 Reading Procedures.**

Open the **Findings** tab. Each finding is waiting for you. For each one:

1. Click the document name to open the page. The quoted words are highlighted.
2. Read them in context. Does the finding say what the page says?
3. Press **Confirm** if it does, or **Reject** if it doesn't.

Nothing counts until a person confirms it. The quote itself has already been checked by CiteSeal, character by
character, against the stored document; what you're checking is whether the *conclusion* is fair.

## Step 8: Share the result

Open the **⋯** menu at the top right of the project and choose **Export review**, then **PDF report**. You get a
report with the confirmed findings, their quotes and pages, which documents were read, and the project's history. You
can hand it to a colleague, a client or the court.

## Words you'll see

| Word | What it means |
|---|---|
| **Project** | One case or matter, like *SFFA v Harvard*. |
| **Source** | A folder the project reads from. |
| **Session** | One conversation with the assistant inside a project. |
| **Finding** | Something the assistant (or you) recorded, with its quote and page. It waits for a person to confirm or reject it. |
| **Review table** | A grid that asks the same questions of many documents: documents as rows, questions as columns. Each cell is one document's answer, with the quote that gives it, and waits for a person to confirm or reject it like a finding. |
| **Chronology** | The project's list of what happened and when. Each entry, a **fact**, has a date and the quote that shows it, and waits for a person to confirm or reject it like a finding. |
| **Who's who** | The project's list of the people and organizations in the documents, on the People tab: what the documents say each one is, the other names they go by, and the facts that name them. |
| **Evidence** | The record of every file the assistant opened, with a fingerprint that proves the file hasn't changed since. Check it from the project's ⋯ menu. |
| **Audit log** | The project's diary: every file opened, every question sent to the AI, every decision made, and by whom. It can't be quietly edited. |
| **Model** | The AI service doing the reading, such as DeepSeek or Claude. |
| **Public / Private** | Whether the model is someone else's service (public) or runs on your own computer (private). |
| **Thinking** | How long the model reasons before it answers. More is slower and more careful. |

## Good habits

- **Ask one clear question per session.** "Compare the 2018 and 2023 reading procedures on race" works better than
  "tell me everything about this case".
- **Say what you want back.** "Quote each one and give the page" or "make a timeline with dates" saves a round of
  questions.
- **Always open the page before you confirm.** The quote will be right, because CiteSeal checks it. The conclusion
  drawn from it might not be.
- **Mind what you send.** With a public model, the text it reads goes to that company. Choose one whose terms suit
  your material, or a private one.

## Where next

- [Getting started in full](01-getting-started.md): every setup option.
- [Projects and sessions](02-projects-and-sessions.md): asking questions and following the assistant's work.
- [Files](03-files.md): labels, the file graph, the timeline, search, and reading a document yourself.
- [Findings](05-findings.md), [Chronology](06-chronology.md), [Review tables](07-review-tables.md) and
  [People](08-people.md): checking and adding to what the assistant records.
- [Audit, evidence and export](12-audit-evidence-and-export.md): the record behind it all, and the report.
- Prefer to watch? The [three-minute walkthrough](README.md#watch-a-review-first) uses the same case.
