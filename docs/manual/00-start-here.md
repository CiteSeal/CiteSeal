# Start here: CiteSeal in plain words

This page is for anyone new to CiteSeal or to AI tools for document review. It follows one real example from start
to finish: install the app, connect a model, ask a question, check the findings and export a report. For the full
detail, see [chapter 1](01-getting-started.md) and the chapters after it. [Where next](#where-next), at the end, lists
what else the app does and where each thing is explained.

## What CiteSeal does, in one paragraph

Imagine handing a stack of documents to a very fast junior colleague and asking, "When did Harvard change what its
readers were told about race?" They read everything and come back with answers, showing the exact sentence and page
behind every claim. You then decide, one by one, whether each claim holds up. CiteSeal works like that, on your
computer. The "colleague" is an AI model that suggests answers; you make the decisions. CiteSeal also checks that
every quote it shows you is, word for word, on the page it names.

## The example we'll use

We'll use *Students for Fair Admissions v. Harvard*, the 2018 trial over how Harvard admitted students. Its records
are public. To follow along with the same files,
[download them as one ZIP file](https://github.com/tyleransom/SFFAvHarvard-Docs/archive/refs/heads/master.zip)
from the [SFFAvHarvard-Docs collection](https://github.com/tyleransom/SFFAvHarvard-Docs) on GitHub and unzip it. You
get a folder, **SFFAvHarvard-Docs-master**, holding three smaller folders. You can rename it **SFFA v Harvard**; the
app doesn't mind.

- **TrialExhibits**: 36 PDFs, such as Harvard's "reading procedures" (the instructions given to the people who read
  applications) for different years.
- **TrialTranscripts**: 15 PDFs, one for each day of the trial.
- **AmicusBriefs**: one brief filed by an outside group.

Your question: *What were application readers told about race, and did that change between the Class of 2018 and the
Class of 2023?*

## What you need before you start

1. **The documents**, in a folder on your computer, or in Dropbox or OneDrive.
2. **An AI model to do the reading.** You sign up separately with a provider, the company or service that runs the
   model, such as Claude, DeepSeek or Qwen. It gives you an access key (an **API key**): a long password that lets
   CiteSeal use your account. If your documents must never leave your computer, run a model on the computer itself
   instead, with a free program such as Ollama. [Chapter 13](13-ai-models.md) helps you choose.
3. **About ten minutes** for the first setup.

## Step 1: Install and open the app

Download CiteSeal from [citeseal.org/download](https://citeseal.org/download/) and install it like any other program:
on a Mac, drag it to Applications; on Windows, run the installer.

## Step 2: Tell it who you are

The first time it opens, CiteSeal asks for your name, the only thing you have to fill in. It also asks what kind of
work you do (for our example, **Legal and litigation review**) so the assistant focuses on what matters in your
field. **Skip setup** leaves the rest for later.

The app does not send your name to the AI model. It labels what you do in the audit log and in reports.

## Step 3: Connect the AI model

On the Home screen, the first step is **Connect an AI model**.

1. Pick the provider from the list, for example **DeepSeek**.
2. Paste the access key the provider gave you.
3. Press **Save and test**. A green result means it worked.

Each provider in the list has a short note on what it does with your documents, and a mark: **Private** (it runs on
your own computer) or **Public** (another company receives the text). An address the app does not recognize is
marked **Not classified**; treat it as public. For confidential material, read the note before choosing.

## Step 4: Make a project

A **project** is one case or matter. Press **New** next to Projects in the sidebar.

- **Project name:** `SFFA v Harvard`
- **What is this review about?** `Find every reference to race in the trial exhibits, and how readers were told to
  use it.`

The assistant reads this description, so write it as you'd brief a colleague.

## Step 5: Point it at the documents

In the new project, open the **Sources** tab, choose **A folder on this computer** and pick the **SFFA v Harvard**
folder.

CiteSeal can now *read* these files. It can never change, move or delete them.

## Step 6: Ask your question

Open the **Sessions** tab and press **New session**. A **session** is one conversation with the assistant about the
project. Type your question in the box at the bottom, as you'd say it to a person:

> Compare what the Class of 2018 and Class of 2023 reading procedures tell readers about race when they give the
> personal rating. Quote each one and give the page.

Press Enter and watch the assistant work, step by step:

- "Searched all documents: *reading procedures*"
- "Opened document P001.pdf, pages 1–18"
- "Opened document P633.pdf, pages 1–20"

**It will often ask you questions first.** For example: *"Which versions of the reading procedures should I treat as
the two in scope?"*, with a few choices to click or a box for your own words. Answer them, as you would a colleague
checking they've understood the job.

### Choosing how hard it thinks

Next to the model's name in the message box is something like **· thinking high**. Click it for the **Thinking** slider.
Move the slider right and the model thinks longer before it answers: slower, but better on hard questions like comparing
two versions of a document. Move it left for quicker answers, fine for simple jobs like "list the files in this folder".
If you're not sure, leave it where it is.

## Step 7: Check what it found

When the assistant spots something worth recording, it saves a **finding**: a short statement, the exact quote, and
the page. In our example it might record:

> **"Class of 2023" reading procedures first add an explicit no-race instruction for ratings.**
> Quote: *"readers should not take an applicant's race or ethnicity into account in making any of the ratings other
> than the Overall rating"* (P723.pdf, page 3).

It can also record facts about the documents themselves, such as:

> **P633 and P723 are duplicate exhibit copies of the same Class of 2023 Reading Procedures.**

Open the **Findings** tab, where each finding waits for you. For each one:

1. Click the document name to open the page, with the quoted words highlighted.
2. Read them in context. Does the finding say what the page says?
3. Press **Confirm** if it does, or **Reject** if it doesn't.

Nothing counts until a person confirms it. CiteSeal has already checked the quote word for word (spacing ignored)
against the stored document. That proves the words are there, not that the finding is right; you're checking whether
the *conclusion* is fair.

## Step 8: Share the result

Open the **⋯** menu at the top right of the project and choose **Export review…**, then **PDF report**. The report
holds the confirmed findings with their quotes and pages, which documents were read, and the audit log. You can hand
it to a colleague, a client or the court. The same report can be exported as a Word document
([chapter 12](12-audit-evidence-and-export.md#exporting-a-review)).

## Words you'll see

| Word | What it means |
|---|---|
| **Project** | One case or matter, like *SFFA v Harvard*. |
| **Source** | A folder the project reads from. |
| **Session** | One conversation with the assistant inside a project. |
| **Finding** | Something the assistant (or you) recorded, with its quote and page. One the assistant records waits for a person to confirm or reject it; one you write starts confirmed. |
| **Highlight** | A passage marked in a document, by you or the assistant, with a comment. Highlights can be tagged, linked to one another and laid out on a **board**. |
| **Review table** | A grid asking the same questions of many documents: documents as rows, questions as columns. Each cell is one document's answer, with the quote behind it, and waits for a person to confirm or reject it like a finding. |
| **Chronology** | The project's list of what happened and when. Each entry, a **fact**, has a date and the quote that shows it. Like a finding, one the assistant records waits for a person to confirm or reject it; one you write starts confirmed. |
| **Who's who** | The project's list of the people and organizations in the documents, on the People tab: what the documents say each one is, the other names they go by, and the facts that name them. |
| **Evidence** | The record of every file the assistant opened, with a fingerprint proving the file hasn't changed since. Each file is checked against it again whenever it is read. |
| **Audit log** | The project's permanent record: every file opened, every question sent to the AI, every decision made, and by whom. It can't be quietly edited. |
| **Model** | The AI doing the reading. The **provider** is the company or service that runs it, such as DeepSeek or Claude. |
| **Public / Private** | Whether another company runs the model (public) or it runs on your own computer (private). |
| **Thinking** | How long the model reasons before it answers. More is slower and more careful. |

## Good habits

- **Ask one clear question per session.** "Compare the 2018 and 2023 reading procedures on race" works better than
  "tell me everything about this case".
- **Say what you want back.** "Quote each one and give the page" or "build a chronology of the key dates" saves a round
  of questions.
- **Always open the page before you confirm.** CiteSeal checks that the quoted words are on the page; the conclusion
  drawn from them might still be wrong.
- **Mind what you send.** A public model's company receives the text it reads. Choose one whose terms suit your
  material, or a private one.

## Where next

- [Getting started in full](01-getting-started.md): every setup option.
- [Projects and sessions](02-projects-and-sessions.md): asking questions and following the assistant's work.
- [Files](03-files.md): labels, the file graph, the timeline, and reading a document yourself. The same chapter covers
  [search by words](03-files.md#searching-every-document) and [by meaning](03-files.md#search-by-meaning),
  [two documents side by side](03-files.md#any-two-documents-side-by-side), and
  [splitting a volume of exhibits](03-files.md#files-that-hold-several-documents) into its documents.
- [Highlights](04-highlights.md): marking passages yourself, [tagging](04-highlights.md#tags) and
  [linking](04-highlights.md#linked-passages) them, and laying them out on [the board](04-highlights.md#the-board).
- [Findings](05-findings.md), [Chronology](06-chronology.md), [Review tables](07-review-tables.md) and
  [People](08-people.md): checking and adding to what the assistant records. The People tab also shows
  [who wrote to whom](08-people.md#who-wrote-to-whom) in the project's email and chats.
- [Working as a team](10-teams.md): sharing a project, roles, and watching a teammate's session.
- [Documents, pictures, video and sound](14-file-types.md): what the app reads in each kind of file, among them
  [mailboxes and Outlook data files](14-file-types.md#email),
  [WhatsApp chat exports](14-file-types.md#whatsapp-chat-exports),
  [screenshots of text messages](14-file-types.md#screenshots-of-text-messages),
  [ZIP archives](14-file-types.md#zip-archives), [PowerPoint presentations](14-file-types.md#powerpoint-presentations),
  [spreadsheets](14-file-types.md#spreadsheets), scans, video and recordings.
- [Audit, evidence and export](12-audit-evidence-and-export.md): the record behind it all, and the report as a PDF
  or a Word document. A scan can also be saved as [a PDF that can be searched](03-files.md#a-searchable-pdf-of-a-scan).
- The manual's [first page](README.md#where-to-find-a-feature) has a table of where each feature is explained.
- Prefer to watch? The [three-minute walkthrough](README.md#watch-a-review-first) uses the same case.
