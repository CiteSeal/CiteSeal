# Forensic AI Harness

A desktop app (Electron) in which a team creates review projects, points them at folders on this computer or in Dropbox, OneDrive or Box, and has an AI reviewer read the documents and propose findings with verbatim citations.

**Using the app?** Read the [user manual](docs/manual/README.md). It lives in this repository and is updated with the app.

## Run

```bash
npm install
npm run dev        # development, with hot reload
npm run build && npm start   # production build
npm test           # unit tests
npm run typecheck
```

## First-time setup (in the app, under Settings)

1. **AI models** – add one or more endpoints. Claude uses the Anthropic API (key stored encrypted, or `ANTHROPIC_API_KEY`). Any OpenAI-compatible endpoint (Azure OpenAI, vLLM, Ollama, an internal gateway) can be added with its base URL; the model must support tool calling. Each profile carries a free-text data-handling note (for example "ZDR addendum signed") that is written to the audit log with every model call. The app records that note; it cannot verify it.
2. **Cloud storage** – each provider needs an app registration your organisation owns, with redirect URI `http://localhost:47823/oauth/callback` and read-only permissions:
   - Dropbox: scoped app with `files.metadata.read`, `files.content.read`, `account_info.read`.
   - OneDrive: Entra ID app, "Mobile and desktop" platform, delegated `Files.Read.All`, `User.Read`, `offline_access`.
   - Box: Custom App with OAuth 2.0 user authentication and only "Read all files and folders" (client secret required).

## How the evidence guarantees work

- **Read-only access** – OAuth scopes are read-only, connectors implement no write operations, and every request passes through an allowlist of read endpoints (`src/main/connectors/types.ts`).
- **Scope** – a project source is one folder; listing, search and reads outside it are refused.
- **Acquisition** – a document is stat'ed, downloaded, SHA-256 hashed, checked against the provider's own hash (Dropbox content hash, Box SHA-1, OneDrive SHA-256/SHA-1), stored read-only under its hash, and re-hashed on every later read. OneDrive for Business reports only `quickXorHash`, which is recorded but not yet recomputed.
- **Access records** – every read of a document goes through `EvidenceStore.open`, which writes an `evidence.access` entry with the user, the model and its endpoint, and the computer's name and addresses. New code that reads evidence (retrieval, indexing) must use it. The public address comes from a lookup service that is still a **placeholder** (`src/main/publicIp.ts`): set `FORENSIC_HARNESS_PUBLIC_IP_URL` to an HTTPS service that returns the address as text or as JSON with an `ip` field. Until then no request is made and `clientPublicIp` is null.
- **Derived documents** – a file read by OCR gets a plain-text version stored as evidence with `derivedFrom` pointing at the original; opening it also logs an access to the original.
- **Citations** – a finding is stored only if each quoted passage appears verbatim (ignoring whitespace) on the cited page of the stored text. Findings start as *proposed*; a person confirms or rejects them.
- **Audit log** – `audit.jsonl` is append-only and hash-chained; it records user actions, every tool call the model made, and which endpoint and model served each response. "Verify chain" recomputes it.

## Layout

- `src/main` – Electron main process: `store`, `audit`, `evidence`, `extract`, `oauth`, `connectors/`, `models/` (provider adapters), `agent/` (tools and loop), `api` (IPC handlers and permissions).
- `src/renderer` – React UI. `src/shared/types.ts` – types and the IPC contract.

## Workspace server (`server/`)

A self-hosted server for shared workspaces: sign-in through your identity provider (OpenID Connect), roles enforced server-side, shared members, projects and sources, and the authoritative audit chain.

### Try it locally with the sample sign-in provider

```bash
cd server
docker compose -f docker-compose.dev.yml up -d --build
```

This starts Postgres, the server on `http://localhost:8787`, and Dex as a **sample** identity provider with three fixed accounts, all with the password `password`: `owner@example.test`, `reviewer@example.test`, `viewer@example.test`. In the desktop app open Settings > Workspace server and enter:

| Field | Value |
|---|---|
| Server URL | `http://localhost:8787` |
| Identity provider issuer | `http://localhost:5556/dex` |
| Client ID | `forensic-harness-desktop` |

Sign in as the owner first, then invite the other two under Settings > Team. The dev stack uses public, fixed credentials; never deploy it.

### Deploying for a team

```bash
cd server
cp .env.example .env      # tenant, client ID, first owner's email, database password
docker compose up -d --build
```

- **Sign-in** – the server accepts ID tokens from one issuer and one audience. For Entra ID set `OIDC_ISSUER=https://login.microsoftonline.com/<tenant-id>/v2.0` (a multi-tenant issuer is refused) and `OIDC_AUDIENCE` to the app registration's client ID. The registration needs the redirect URI `http://localhost:47823/oauth/callback` under "Mobile and desktop".
- **Joining** – owners invite by email. The first sign-in with that email binds the membership to the provider's subject ID; after that the email alone is not enough.
- **First owner** – `BOOTSTRAP_OWNER_EMAIL` is invited as owner when the server starts empty.
- **Break-glass** – off unless `BREAK_GLASS_TOKEN_SHA256` is set; every attempt is written to the audit log.
- **Audit** – the server assigns sequence numbers and chain hashes. Clients may report only their own activity (`chat.*`, `model.*`, `agent.*`, `evidence.*`, …); administrative entries can only be written by the server. The table rejects UPDATE and DELETE, and `GET /audit/verify` recomputes the chain.
- **TLS** – compose binds to localhost; put a TLS reverse proxy in front before the team uses it.
- **Caller addresses** – audit events from desktops are stamped with the address they arrived from (`serverSeenIp`). Behind a reverse proxy set `TRUST_FORWARDED_FOR=true` so that is the user's address and not the proxy's; leave it unset if clients connect directly, because the header can then be forged.

### What the desktop does when signed in

- Members, roles, projects and sources come from the server. The local workspace is set aside and comes back on sign-out.
- A shared source is "provider + folder". Each reviewer opens it with their own connected account for that provider.
- Audit events recorded on the desktop (model calls, tool calls, evidence acquisition) are queued and forwarded to the server's chain; the Audit log tab shows the server's log. Anything the server refuses for good is written to the local log as `app.sync_rejected`.
- **Findings** are stored on the server. The server accepts one only if each citation matches an evidence record it holds for the project, and it writes the `finding.record` and `finding.review` audit entries itself. Recording a finding therefore needs the server to be reachable.
- **Evidence records** (who acquired which file version, and its hashes) are shared; the file copies stay on the acquiring computer. If two computers acquire the same file version and get different SHA-256 hashes, the server logs `evidence.hash_conflict` and the Evidence tab flags both records.
- **Conversations** are shared read-only: teammates can read a review, but only the person who started it can add to it. Shared transcripts include the document text the reviewer read, so the server's database holds excerpts of reviewed documents. Model profiles and API keys stay on each computer.

### Tests

```bash
cd server && npm test     # server, against in-memory Postgres
npm run test:e2e          # from the repo root; needs a FRESH dev stack (down -v, then up)
```

## Known limits

- Without a workspace server, team members are local profiles with no sign-in.
- A local workspace is not uploaded when you sign in to a server; it is set aside and restored on sign-out.
- Spreadsheets, archives, audio and older Office formats are acquired and hashed but not readable by the reviewer. See "Forensic tools" below for pictures, scans and video.

## Trying it without a cloud account

For development, the app can serve a folder on this computer in place of Dropbox, OneDrive and Box, so the whole
setup flow can be tried before registering an app with a provider:

```bash
FORENSIC_HARNESS_DEMO_DRIVE=/path/to/some/documents npm run dev
```

"Connecting" a provider then opens that folder with no sign-in. The setting is ignored in a packaged build.

## Forensic tools

Besides browsing and reading, the AI reviewer can:

| Tool | What it does |
|---|---|
| `inspect_metadata` | Reads what a file records about itself: authors, software, embedded dates, PDF save history and signatures, tracked changes in Word files, camera, capture time, editor and GPS in photographs, recording time, codecs and encoder in MP4/MOV video. Flags content that does not match the file extension. |
| `compare_documents` | Lists the passages that appear in only one of two documents, with page numbers. |
| `extract_facts` | Pulls out dates, amounts, email addresses, phone numbers and web addresses with their pages. |
| `list_evidence` | Lists acquired files with their hashes and groups byte-identical copies. |
| `view_image` | Shows the model a photograph, a screenshot, a scanned PDF page, or one moment of a video. |
| `video_overview` | Shows the model one sheet of frames spread across a video, or across part of it, each labelled with its time. |

Photographs and scans of documents are read by OCR on this computer (English only; the recogniser and its data ship
with the app). Text read that way is marked, and a finding that quotes it carries a "read by OCR" label.

**Video.** Frames are decoded on this computer by the video decoder built into the app, in a hidden page with no
network access, so no extra software is needed. MP4, MOV and WebM files using H.264, VP8, VP9 or AV1 work; HEVC
depends on the computer, and AVI does not. Opening a video samples a frame about once a second (40 at most), reads
the writing in each by OCR, and makes it searchable and citable by frame number and time. That suits screen
recordings and filmed documents. Frames between samples are not seen, and sound is not examined.

**Handwriting.** OCR does not read handwriting reliably. Pages where OCR was unsure are flagged, and the reviewer is
told to look at the picture and transcribe it itself, marking words it cannot make out. We tried a local handwriting
model (TrOCR, through `@huggingface/transformers`) and did not include it: it reads one line at a time, and on test
lines it changed a year and added words that were not there, with no measure of confidence. That is the wrong way to
fail in this application.

Not covered yet: sound in videos, a reading of handwriting that can be cited, languages other than English for OCR,
HEIC photographs, and pixel-level tamper analysis of images.

