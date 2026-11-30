# 5. Documents, pictures and video

Every file the assistant opens is acquired (read from its source and recorded) and given a fingerprint (a SHA-256
code that changes if a single character of the file changes), whatever its type. What differs is how much of it the
assistant can read.

| Kind of file | How it is read | Can be quoted in a finding |
|---|---|---|
| PDF with text, Word (.docx), and any plain-text file: text, CSV, HTML, email (.eml), source code, scripts, logs | The text is taken from the file. | Yes |
| Scanned PDF, photograph or screenshot of a document (PNG, JPEG, WebP, BMP, GIF, HEIC) | Read by text recognition (OCR) on this computer: the app reads the printed text in the picture or scan. | Yes, labeled "read by OCR" |
| Photograph of something else | The details stored inside the file (such as its author, dates and the software that made it), and the model can look at it. | No (see below) |
| Video (MP4, MOV, WebM) | Frames sampled about once a second, on-screen writing read by OCR; the model can look at frames. | On-screen writing only, labeled with frame and time |
| Handwriting | OCR is unreliable; the model looks at the picture and reads it itself. | No (see below) |
| Anything else (spreadsheets, archives, audio) | Acquired and fingerprinted; the stored details where available. | No |

## HEIC photographs

HEIC is the format iPhones save photos in by default. Neither the app's screen nor the AI models can show it, so the
first time a HEIC photograph is opened, looked at or read, the app makes a PNG copy of its main picture:

- the copy is a document of its own, listed under the photograph on the Evidence tab, with its own fingerprint and a
  note of the decoder that made it. In Dropbox, OneDrive or Box it is saved in the app's `_CiteSeal` folder, like the
  app's other copies;
- PNG loses nothing, so the copy has exactly the pixels of the photograph's main picture. The conversion gives the
  same file every time, so a copy that goes missing is made again and checked against its fingerprint;
- the HEIC remains the evidence. The review screen shows the copy and says so; highlights, comments and quotes from
  the text OCR reads in it are recorded against the photograph itself;
- the photograph's own details (camera, time, place) are read from the HEIC, not the copy, which does not carry them.

A HEIC file can hold more than one picture, such as a burst or the depth map of a portrait. Only the main picture is
copied; the log records how many the file holds.

## Text read by OCR

OCR runs on your computer; the picture is not sent anywhere for it. It reads printed English. It can misread
characters, most often digits and names, so:

- pages read by OCR are marked for the assistant, and it is told to look at the picture before relying on a name,
  date or amount;
- a finding that quotes OCR text carries a **read by OCR** label. Check it against the original before confirming;
- the OCR result is saved as a plain-text version of the document, listed under the original on the Evidence tab
  (see [chapter 6](06-findings-evidence-audit.md#text-versions-of-documents-read-by-ocr)).

When OCR was unsure of a page, the assistant is told the text is unreliable. That usually means handwriting, a poor
scan or a picture with little writing in it.

## Formatted transcripts

OCR gives plain text and loses the layout: a table becomes a run of words, a form loses which answer goes with
which question. For a scan or photograph where that matters, make a transcript in either of two ways:

- **From the Evidence tab:** press **Transcribe…** under a PDF or picture and choose how:
  - **From the scanned text:** any AI model. Only the words read on this computer are sent, with where each line
    sits on the page; no picture leaves the computer. The words that come back are compared with the scanned text,
    and any word added, dropped or changed is listed on that page as **[Check: …]**. The model is asked to answer without thinking first, so this takes about
    a second a page. A word the scan reading got wrong stays wrong.
  - **From page pictures:** best for handwriting and faded pages. Only models that can read pictures are offered:
    those known to, under **Can read pictures**, and those not checked yet, under **Not checked yet**. A model that
    turns out not to read pictures is left out after that.

  The dialog says whether the model is private or public before anything is sent. Viewers cannot make transcripts.
- **In a session:** ask the assistant, for example "Transcribe the invoice scan, keeping its table." It uses the
  session's model and works from page pictures, and can also decide to make one itself.

From page pictures, the model looks at each page and writes it out in the layout of the original: headings,
paragraphs, numbered lists, tables, bold and italic text, form fields and tick boxes. What is not text is described
in brackets, such as [signature], [stamp: "RECEIVED 3 MAR 2019"] or [handwritten: …], and words it cannot read are
marked [illegible] rather than guessed.

- **Each page picture is sent to the model**, one call per page (three pages at a time, retried if the provider
  asks to slow down), and logged like every other model call. The
  document's **Sent to** column on the Evidence tab shows the model's address, marked "+ picture".
- There is no page limit; a long document simply takes longer. A PDF page with no picture on it keeps the text taken from the file.
- A page the model could not transcribe keeps its earlier OCR text, and the transcript says so on that page.
- The transcript is saved as one PDF listed under the original, named after it and ending `.transcribed.pdf`, and
  it opens when it is done (see
  [chapter 6](06-findings-evidence-audit.md#formatted-transcripts-written-by-a-model)). If one already exists the
  assistant reads that one; ask it for a new one, or press **Transcribe…** again, to make another. Each is kept.

## Pictures

The assistant can report a photograph's camera, capture time, editing software and GPS position, or that this
information has been removed. It can also look at the picture. Looking **sends the picture to the model**.

What it says about a picture is its own observation. It is told not to identify people by their face, and not to
state that a picture or signature is genuine or altered; it reports what it sees as something to corroborate.

## Video

![A sheet of frames from a screen recording](../screens/video-overview-sheet.jpg)

- **Looking through a video** shows the model one sheet of frames spread across the video or a part of it.
- **Looking at a moment** shows one frame at full size.
- **On-screen writing** in a screen recording or a filmed document is read, searchable and citable. A finding shows
  the frame and its time, for example "frame 5 at 0:04".

Limits to keep in mind: at most 40 frames are sampled for text, however long the video; what happens between
frames is not seen; sound is not examined at all. Videos are unpacked and played on your computer. MP4, MOV and WebM
files in the common formats work; some (HEVC on some computers, AVI) do not, and the assistant will say so.

**Reviewing a video yourself.** Separately from what the assistant does, you can play a video in the app, capture
frames with their time, and write comments and notes on them. See
[chapter 6](06-findings-evidence-audit.md#reviewing-a-video).

## Handwriting

No handwriting recognizer is built in, because the ones that can run on this computer invent plausible text. The assistant reads
handwriting by looking at the picture, with a model that accepts pictures. It is told to mark words it cannot make
out as [illegible] and to say that a person should check its reading. Its reading cannot yet be quoted in a finding.

## Metadata is a lead, not proof

Metadata is the details stored inside a file: authors, dates, software names and GPS positions. They can be edited or
stripped. The assistant is told to
present them as indications and to say what would settle the question, such as the original file or the sender's
records.
