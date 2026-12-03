# 5. Documents, pictures, video and sound

Every file the assistant opens is acquired (read from its source and recorded) and given a fingerprint (a SHA-256
code that changes if a single character of the file changes), whatever its type. What differs is how much of it the
assistant can read.

| Kind of file | How it is read | Can be quoted in a finding |
|---|---|---|
| PDF with text, Word (.docx), and any plain-text file: text, CSV, HTML, email (.eml), source code, scripts, logs | The text is taken from the file. | Yes |
| Scanned PDF, photograph or screenshot of a document (PNG, JPEG, WebP, BMP, GIF, HEIC) | Read by text recognition (OCR) on this computer: the app reads the printed text in the picture or scan. | Yes, labeled "read by OCR" |
| Photograph of something else | The details stored inside the file (such as its author, dates and the software that made it), and the model can look at it. | No (see below) |
| Video (MP4, MOV, WebM) | Up to 40 frames spread across the video, no closer than a second apart, with on-screen writing read by OCR; the model can look at frames. What is said is read once you make a speech transcript. | On-screen writing, labeled with frame and time; speech, from its transcript |
| Sound recording (MP3, WAV, M4A, AAC, OGG, Opus, FLAC) | Not read until you make a speech transcript: the app writes out what is said, on this computer. You can play it in the app. | Yes, from the speech transcript, with the time |
| Handwriting | OCR is unreliable; the model looks at the picture and reads it itself. | Only from a formatted transcript (see below) |
| Anything else (spreadsheets, archives) | Acquired and fingerprinted; the stored details where available. | No |

## HEIC photographs

HEIC is the format iPhones save photos in by default. Neither the app's screen nor the AI models can show it, so the
first time a HEIC photograph is opened, looked at or read, the app makes a PNG copy of its main picture:

- the copy is a document of its own, listed under the photograph on the Files tab, with its own fingerprint and a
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

OCR runs on your computer; the picture is not sent anywhere for it. It reads printed English. In a PDF, up to
300 scanned pages are read by OCR; pages after that are not.

OCR can misread characters, most often digits and names, so:

- pages read by OCR are marked for the assistant, and it is told to look at the picture before relying on a name,
  date or amount;
- a finding that quotes OCR text carries a **read by OCR** label. Check it against the original before confirming;
- the OCR result is saved as a plain-text version of the document, listed under the original on the Files tab
  (see [chapter 6](06-findings-evidence-audit.md#text-versions-of-documents-read-by-ocr)).

On a court transcript page with line numbers down the left margin, each number is kept at the start of the line
it numbers (` 12  Q. Where were you that night?`), so the assistant can cite page and line. A quote that runs
across two lines is still found, without the line number between them.

When OCR was unsure of a page, the assistant is told the text is unreliable. That usually means handwriting, a poor
scan or a picture with little writing in it.

## Formatted transcripts

OCR gives plain text and loses the layout: a table becomes a run of words, a form loses which answer goes with
which question. For a scan or photograph where that matters, make a transcript in either of two ways:

- **From the document:** open a PDF or picture and press **Transcribe…** beside File details (it is also on the file's row on the Files tab), then choose how:
  - **From the scanned text:** any AI model. Only the words read on this computer are sent, with where each line
    sits on the page; no picture leaves the computer. The words that come back are compared with the scanned text,
    and any word added, dropped or changed is listed on that page as **[Check: …]**. The model is asked to answer without thinking first, so this takes about
    a second a page. A word the scan reading got wrong stays wrong.
  - **From page pictures:** best for handwriting and faded pages. Only models that can read pictures are offered:
    those known to, under **Can read pictures**, and those not checked yet, under **Not checked yet**. A model that
    turns out not to read pictures is left out after that.

  The dialog says whether the model is private or public before anything is sent. Viewers cannot make transcripts.

  With Claude, OpenAI, Qwen or Moonshot (Kimi), the dialog also asks when:
  - **Now:** you wait while it works, at the usual price.
  - **Within 24 hours:** every page is sent at once as a batch, which those services charge less for: about half
    price (Moonshot: about 40% less). You can close the dialog and keep working. The batch is listed under
    **Sent as a batch** on the Files tab, with how many pages are answered. The app checks every few minutes,
    and also when it starts again after being closed. **Check now** asks straight away. When the answers are in,
    the transcript is saved under the original as usual. **Cancel** stops a waiting batch and saves nothing.

    A batch is not covered by zero data retention. The service holds the pages until the answers are collected,
    and the app then deletes them there; Anthropic says it keeps batch requests and results for up to 29 days. So
    the choice is not offered for a model set to zero-retention hosts only. Each page is logged when the batch
    is sent, and each answer when it comes back, with the batch's id.
- **In a session:** ask the assistant, for example "Transcribe the invoice scan, keeping its table." It uses the
  session's model and works from page pictures, and can also decide to make one itself.

From page pictures, the model looks at each page and writes it out in the layout of the original: headings,
paragraphs, numbered lists, tables, bold and italic text, form fields and tick boxes. What is not text is described
in brackets, such as [signature], [stamp: "RECEIVED 3 MAR 2019"] or [handwritten: …], and words it cannot read are
marked [illegible] rather than guessed.

- **Each page picture is sent to the model**, one call per page (three pages at a time, retried if the provider
  asks to slow down), and logged like every other model call. The
  audit log shows the model's address for that document, marked "+ picture".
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
frames is not seen; what is said is not read until you make a speech transcript (see below). Videos are unpacked and played on your computer. MP4, MOV and WebM
files in the common formats work; some (HEVC on some computers, AVI) do not, and the assistant will say so.

**Reviewing a video yourself.** Separately from what the assistant does, you can play a video in the app, capture
frames with their time, and write comments and notes on them. See
[chapter 6](06-findings-evidence-audit.md#reviewing-a-video).

## Speech in recordings and video

The app can write out what is said in a sound recording or in a video's soundtrack. The result is a speech
transcript: a text document with one line for each stretch of speech and the time it was said, for example
`[0:42 - 0:51] We agreed to delay the shipment.`

- **From the recording:** open the recording or video, or find it on the Files tab, and press **Transcribe speech…**. A sound recording
  also gets a player on its review screen, so you can listen to it.
  Once a recording has a transcript, its review screen shows the transcript under the player, following along as it
  plays, and a video shows it as subtitles (see
  [chapter 6](06-findings-evidence-audit.md#a-recording-with-its-transcript)).
- **In a session:** ask the assistant, for example "Write out what is said in the interview recording." It asks you
  where to do it (on this computer, or on a model server you have connected) and then does it, downloading the speech
  model first if this computer does not have it yet. It asks once per session and uses your answer for the other
  recordings, until you choose again. The choice is yours alone: the app reads it from your answer, and refuses to
  write out speech anywhere you did not pick, even if the assistant asks it to. If the speech model is already here and no server that can write out speech is connected, it does not
  ask.

Choose the **language spoken** before you start. The recognizer writes in that language; it does not translate, and
a recording in two languages comes out poorly in one of them. Viewers cannot make speech transcripts.

**It runs on your computer, unless you choose a server.** The recording is not sent to any AI model or service. The work is done by Whisper
base, a speech model published by OpenAI, running inside the app with no network access.

**Or on a model server.** If you have connected **Groq**, **DeepInfra** or **OpenRouter** as an AI model
([chapter 2](02-ai-models.md)), the dialog has a **Where it is done** choice. Pick one of them and the speech is
written out on that company's servers by Whisper large v3 turbo, a larger model than the one on your computer:
faster, and usually more accurate. The app still unpacks the recording on your computer and skips the quiet
stretches; only the pieces with sound in them are sent, each up to half a minute long, using that connection's access
key. Each piece is sent as FLAC, which compresses the sound without losing any of it: the server hears exactly what
the app decoded. The dialog shows a warning before you start, the company's data policy for that connection applies, and the
audit log lists every piece sent, with its times and fingerprint. Nothing needs downloading for this. The transcript
names the server it was made on. The dialog remembers your choice for next time. The
assistant does not go by it: in a session it asks you, as described above.

**The speech model is downloaded once.** It does not come with the app. The first time you make a speech
transcript on this computer, the dialog says so and the button reads **Download and transcribe** (or the assistant
tells you it will download it, when you ask it): the app then fetches about 132 MB
from `huggingface.co/onnx-community/whisper-base`, checks every file against the fingerprint the app expects, and
records the download in the audit log. Nothing about you or your documents is sent, but that site learns that your
computer asked. After that no connection is needed. On a computer with no internet connection, the dialog lists
the files to fetch elsewhere and the folder to put them in; they are checked the same way before they are used.

**Following it.** While it works, the dialog says what it is doing (downloading the model, unpacking the sound,
starting the recognizer, writing out, saving) and shows the recording as a strip of its loudness: what has been
written out, what is still to come, and the quiet stretches it skips, with a marker where it has got to. Once it has
heard enough to measure its speed it gives the time left, and the latest lines appear as they are written.

You do not have to wait. Press **Keep working** (or close the dialog) and carry on: the transcription goes on, and
it is listed at the bottom of the sidebar with how far it has got. Click it there to see the full progress again or
to stop it. When it is done the sidebar says so, with a notification if the app is in the background, and **Open
transcript** opens it; put it away with the cross. A transcription the assistant asked for in a session is listed
the same way. Downloading the model can be stopped too.

What to keep in mind:

- **It can mishear.** Names, numbers, quiet speech and people talking over each other are where it goes wrong most.
  Over noise or music it can write words nobody said.
- **It does not say who is speaking.** Every line is just what was said and when.
- **Times are approximate**, usually within a second or two.
- **Long pauses are skipped.** A stretch of two seconds or more with no sound above a whisper is not given to the
  recognizer, and the transcript says how much was skipped.
- **Speed and size.** On a recent laptop, expect roughly a minute of work for every ten minutes of speech. The
  whole recording is unpacked in memory first, so a recording of several hours may not fit; split it if it fails.
  Press **Stop** to give up part way; nothing is saved.
- The transcript is saved under the original, named after it and ending `.speech.txt`
  (see [chapter 6](06-findings-evidence-audit.md#speech-transcripts)). Made from the recording's own screen, it
  appears beside the player when it is done; made from the Files tab, it opens as a document. The assistant reads the one that exists;
  ask it for a new one, or press **Transcribe speech…** again, to make another, for example in a different
  language. Each is kept.

The recording is the evidence. Listen to the moment before confirming a finding that quotes a speech transcript.

## Handwriting

No handwriting recognizer is built in, because the ones that can run on this computer invent plausible text. The assistant reads
handwriting by looking at the picture, with a model that accepts pictures. It is told to mark words it cannot make
out as [illegible] and to say that a person should check its reading. What it reads this way in a session
cannot be quoted in a finding. A [formatted transcript](#formatted-transcripts) of the page can, as the model's reading
of it; check it against the original.

## Metadata is a lead, not proof

Metadata is the details stored inside a file: authors, dates, software names and GPS positions. They can be edited or
stripped. The assistant is told to
present them as indications and to say what would settle the question, such as the original file or the sender's
records.
