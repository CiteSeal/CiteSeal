# Product Hunt listing: CiteSeal

Everything below is limited to what the app does today (see `README.md` and `docs/manual/`). No customer
names, numbers or quotes: we have none yet.

## Name

CiteSeal

## Tagline (60 characters max)

AI document review that checks every quote word for word

(56 characters.) Shorter alternatives:

- Every quote, checked against the page it came from (50)
- The AI proposes findings. A person confirms each one. (53)

## Description (260 characters max)

A desktop app for document reviews. An AI assistant reads your folders and proposes findings; each quote must
appear word for word on the cited page, or it is refused. A person confirms or rejects every finding, and
every read is logged.

(237 characters.)

## Links

- Website: https://citeseal.org
- Download: https://citeseal.org/download/
- Source code: https://github.com/CiteSeal/CiteSeal

## Pricing

Free. Open source (AGPL-3.0). CiteSeal Cloud, a hosted server for teams, is coming soon and is not part of this
launch.

## Platforms

macOS (Apple silicon and Intel), Windows 10 and 11, Linux.

## Topics

Legal · Artificial Intelligence · Open Source · Productivity · Privacy

## Gallery (in this order)

Images are 1270 × 760, rendered at twice that size for sharp display, in `gallery/`.

| # | File | What it shows |
|---|---|---|
| 1 | `01-every-quote-checked.png` | Headline and the Findings tab: confirmed findings with quote, file, page and fingerprint. |
| 2 | `02-a-person-decides.png` | A session: each step the assistant took, ending in proposed findings. |
| 3 | `03-chronology.png` | The Chronology tab: dated facts with checked quotes, proposed and confirmed, and a gap with nothing on record. |
| 4 | `04-whos-who.png` | The People tab: a person with what the documents say they are, and the facts that name them. |
| 5 | `05-read-it-yourself.png` | The review screen: a highlighted passage with its comment and the findings that quote it. |
| 6 | `06-on-record.png` | The Evidence tab: every document fingerprinted, and which model received it. |
| 7 | `07-whole-case.png` | The Files timeline: every document by the date it was written. |
| 8 | `08-your-model.png` | AI model settings, and the app's three commitments. |

Thumbnail: `thumbnail.png` (240 × 240), the app icon.

## Maker's first comment

Hi Product Hunt 👋

I built CiteSeal for people who review documents and have to stand behind every quotation: lawyers,
paralegals, investigators and compliance reviewers.

AI assistants are good at reading a pile of documents and pointing at what matters. The trouble is that a
quote that is almost right is worse than no quote at all, and you can't tell which is which without going back
to the page. So CiteSeal checks for you. When the assistant proposes a finding, every quote in it is compared
word for word with the page it cites. If one word is off, the finding is refused. If it matches, the finding
waits as "proposed" until a person confirms or rejects it.

A few other things it does:

- **It cannot change your files.** It reads folders on your computer or in Dropbox or OneDrive, and
  can only add new files to a `_CiteSeal` folder of its own: the copies it makes, and documents the assistant
  writes for you, such as a timeline of events.
- **Every document is fingerprinted** when it is first opened, so a later change shows.
- **Every read is logged**, with which AI model received the text. The log is chained, so an edited or
  deleted entry shows.
- **You choose the model.** Claude, any OpenAI-compatible service, or a model on your own computer (Ollama,
  LM Studio). With a local model and a local folder, nothing leaves the machine.

And what it does not do: it doesn't tell you a document is genuine, read audio or spreadsheets, or read scans
in languages other than English. The full list is at https://citeseal.org/limits/.

It's free and open source. I'd love to hear what you would use it for, and what's missing.

## Short posts for launch day

**X / Bluesky / Threads (under 280 characters)**

CiteSeal is live on Product Hunt. A desktop app where an AI reads your documents and proposes findings, and
every quote is checked word for word against the page it cites. A person confirms each one. Free and open
source. [link]

**LinkedIn**

Today we launch CiteSeal on Product Hunt.

It's a desktop app for document reviews. An AI assistant reads the folders you point it at and proposes
findings. Each quote has to be on the cited page, word for word, or the finding is refused. Then a person
confirms or rejects it, and every read is recorded.

Free and open source, for macOS, Windows and Linux. [link]
