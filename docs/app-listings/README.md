# App listings: Dropbox, Microsoft and Box

What to enter when registering, branding and submitting CiteSeal with each provider, and the pictures to upload.
Everything here matches what the app does today (`src/main/oauth.ts`, `src/main/connectors/`). Fields marked
**to decide** need an answer from the publisher before submitting.

## Before any submission

These are needed by all three providers and do not exist yet.

| Needed | Status |
|---|---|
| Privacy policy at a public address, specific to CiteSeal | **Missing.** A draft is in [privacy-policy-draft.md](privacy-policy-draft.md). It needs legal review, then publishing, for example at `https://citeseal.org/privacy/`. Dropbox's guide says to "include a clear privacy policy that's specific to your app". |
| Terms of use at a public address | **Missing. To decide.** Microsoft's branding page has a field for it; the app is AGPL-3.0 open source, so the terms can be short. |
| Publisher name | **To decide.** The legal entity that publishes CiteSeal. Microsoft publisher verification needs a Microsoft AI Cloud Partner Program account in that entity's name. |
| Support contact | `hello@citeseal.org` (the address the site already uses). |
| Home page | `https://citeseal.org` |
| Source code | `https://github.com/CiteSeal/CiteSeal` |

## Logos

In [logos/](logos/). All are the CiteSeal mark (quotation marks pressed into a seal) on a full square, with no
transparent margin and no rounded corners: each provider rounds or crops the corners itself.

| File | Size | Use |
|---|---|---|
| `citeseal-64.png` | 64 × 64 | Dropbox App Console, small app icon |
| `citeseal-256.png` | 256 × 256 | Dropbox App Console, large app icon |
| `citeseal-215.png` | 215 × 215, 15 KB, no transparency | Microsoft Entra, app registration logo |
| `citeseal-512.png`, `citeseal-1024.png` | 512, 1024 | Box Developer Console and App Center (Box's docs give no size; upload the largest it accepts) |
| `citeseal-256-light.png`, `citeseal-1024-light.png` | 256, 1024 | The mark on white, for any listing shown on a white card |
| `citeseal-square.svg`, `citeseal-square-light.svg` | vector | Source for any other size |

The logos contain nothing that looks like a Dropbox, Microsoft or Box logo, as Dropbox's branding guide requires.

## Text used in all three

**Name:** CiteSeal

**Short description (one line):**
Document review with an AI assistant, where every quotation is checked against the page it came from.

**Long description:**
CiteSeal is a desktop app for reviewing documents with an AI assistant. You point a project at a folder in your
Dropbox, OneDrive or Box, ask a question, and the assistant reads the documents and proposes findings. A finding is
kept only if every quotation in it appears, word for word, on the page it cites; a person then confirms or rejects
it. Every document read gets a fingerprint and every step is written to a log that shows if anything in it is
changed, so a review can be handed over and checked.

CiteSeal reads your files and never changes, moves or deletes them. The only files it adds are copies it makes
itself, such as the text it read from a scanned page or a frame captured from a video, saved in a folder of its
own named `_CiteSeal` inside the project's folder. Files go from your cloud storage straight to your computer; they
do not pass through CiteSeal's servers. The text the assistant reads is sent to the AI model you choose.

**Categories (Box asks for them; to decide):** Legal, Compliance, Productivity, Content management.

**Screenshots** (light theme, 2640 × 1720, from the SFFA v. Harvard public trial record):
- `docs/screens/citeseal/review-light.png`: a session, the assistant's steps
- `docs/screens/citeseal/findings-confirmed-light.png`: findings with their checked quotes
- `docs/screens/citeseal/viewer-highlight-light.png`: the review screen with a highlight
- `docs/screens/citeseal/evidence-light.png`: the evidence record

None show an account name, path or address that should not be public.

---

## Dropbox

Sources: [developer guide](https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/developer-guide),
[branding guide](https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/branding-guide),
[App Console tutorial](https://docs.dropboxapi.com/dropbox-api/docs/get-started/tutorial/app-console).

### Settings tab

| Field | Value |
|---|---|
| App name | CiteSeal. Allowed: it does not contain "Dropbox" or start with "drop". It cannot be changed after production approval. |
| Access type | **Full Dropbox.** A project can point at any folder the person chooses, so an app folder would not work. |
| Redirect URI | `http://localhost:47823/oauth/callback` |
| Allow public clients (implicit grant and PKCE) | **Allow.** The app is a desktop app; it signs in with PKCE and holds no client secret. |

### Permissions tab

Tick exactly these, and nothing else:

| Scope | Why the app needs it |
|---|---|
| `account_info.read` | Shows which Dropbox account is connected, so the person can tell accounts apart. |
| `files.metadata.read` | Lists folders and files, and reads each file's version and Dropbox content hash, which the app compares with its own fingerprint. |
| `files.content.read` | Downloads a file to read it. |
| `files.content.write` | Saves copies the app made (OCR text, transcripts, frozen PDFs, captured video frames) as **new** files in the `_CiteSeal` folder inside the project's folder. Never used to change, overwrite, move or delete a file. |

Not requested: sharing, file requests, team, `files.metadata.write` (no renaming, moving or deleting).

### Branding tab

| Field | Value |
|---|---|
| App icon, small | `logos/citeseal-64.png` |
| App icon, large | `logos/citeseal-256.png` |
| Publisher | **To decide** (the legal entity) |
| Website | `https://citeseal.org` |
| App description | The short description above |

### Production approval

Apply from the **Settings** tab before 50 people have linked the app; after that Dropbox gives two weeks before new
links stop. Dropbox asks how the app uses the API. Suggested answer:

> CiteSeal is a desktop document-review app. A user connects their Dropbox and picks one folder per project. The app
> lists that folder, downloads files to the user's computer to read them, and compares each file's Dropbox content
> hash with its own SHA-256 to record that the copy read is the copy stored. It uses `files.content.write` for one
> purpose only: to upload new files into a folder named `_CiteSeal` inside the chosen folder, holding copies the app
> derived from the user's documents (text read by OCR, transcripts, PDFs of email text, frames captured from
> video), so the user's colleagues on the same project open the same copies. Uploads use `mode: add` with
> `autorename: false`, so an existing file is never overwritten; the app has no code that edits, moves, renames or
> deletes a file, and its requests are checked against an allow-list before they are sent
> (`src/main/connectors/derived.ts`). Files go from Dropbox straight to the user's computer; nothing passes through
> our servers. The app is open source: https://github.com/CiteSeal/CiteSeal. Privacy policy: **[address]**.

---

## Microsoft (OneDrive, through Microsoft Entra ID)

Sources: [publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview),
[publisher domain](https://learn.microsoft.com/en-us/entra/identity-platform/howto-configure-publisher-domain),
[Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference),
[application properties](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties).

### Register the app

Register it with a **work or school account** in the publisher's Entra tenant. An app registered with a personal
Microsoft account cannot be publisher verified.

| Field | Value |
|---|---|
| Name | CiteSeal |
| Supported account types | Accounts in any organizational directory and personal Microsoft accounts. The app signs in through `common`, so this must match. |
| Platform | Mobile and desktop applications |
| Redirect URI | `http://localhost:47823/oauth/callback` |
| Allow public client flows | Yes. The app uses PKCE and holds no client secret. |

### API permissions (Microsoft Graph, delegated)

| Permission | Admin consent required | Why |
|---|---|---|
| `User.Read` | No | Shows which account is connected. |
| `Files.ReadWrite.All` | No (delegated; Microsoft's reference lists "No") | Reads the files in the folders a person chooses, and adds the app's own copies to a `_CiteSeal` folder there. Microsoft has no add-only permission; the app's code limits what it does (see the Dropbox answer). |
| `offline_access` | No | Keeps the person signed in between sessions. |

Some organisations turn off user consent. Their administrators then grant consent once for everyone.

Before this change the app asked for `Files.Read.All`. People who connected OneDrive before must connect again to
let the app add its copies; until they do, the app keeps working and keeps those copies on their computer.

### Branding & properties

| Field | Value |
|---|---|
| Logo | `logos/citeseal-215.png` (215 × 215 PNG, 15 KB, no transparency). Microsoft documents these limits for an enterprise application's logo (exactly 215 × 215, PNG, at most 100 KB); the app registration page is believed to use the same. |
| Home page URL | `https://citeseal.org` |
| Terms of service URL | **To decide** |
| Privacy statement URL | **To decide** (see the draft) |
| Publisher domain | `citeseal.org` |

**Verifying the publisher domain:** publish this file at
`https://citeseal.org/.well-known/microsoft-identity-association.json`, served as `application/json`, with the
application (client) ID from the registration's Overview page:

```json
{
  "associatedApplications": [
    { "applicationId": "<the app's client ID>" }
  ]
}
```

On this site that is `site/public/.well-known/microsoft-identity-association.json`. Check that the host serves the
`.well-known` folder and sets the content type.

### Publisher verification (shows a verified badge on the consent screen)

1. A Microsoft AI Cloud Partner Program account for the publisher, fully verified, and its partner global account's
   Partner One ID.
2. The tenant associated with that account; the email domain used for the partner account must be `citeseal.org`
   or another DNS-verified domain in the tenant.
3. Sign in with multifactor authentication as an Application Administrator or Cloud Application Administrator who is
   also a Partner Admin or Account Admin in Partner Center.
4. On **Branding & properties**, under Publisher verification, enter the Partner One ID and save.

It is free.

---

## Box

Sources: [publishing an app](https://developer.box.com/guides/getting-started/publish-app),
[integrations](https://developer.box.com/guides/applications/integrations). Box's public docs do not give
character limits or image sizes for the App Center listing; the Publishing tab in the Developer Console shows them.

### The app in the Developer Console

| Field | Value |
|---|---|
| App type | Platform app, **User Authentication (OAuth 2.0)** |
| Redirect URI | `http://localhost:47823/oauth/callback`. Remove the default `https://app.box.com`. |
| Application scopes | **Read and write all files and folders stored in Box** (`root_readwrite`). Nothing under Administrative or Developer actions. |
| Make API calls using the as-user header | Off |
| CORS domains | Empty |
| App icon | `logos/citeseal-1024.png` (or the largest the form accepts) |

Box requires a client secret for this kind of app, which a desktop app cannot keep. With the app's built-in
registration, the secret is held by the token exchange at `https://cloud.citeseal.org/oauth/box/token`, which passes
the sign-in through and keeps nothing. Set `BOX_CLIENT_ID` and `BOX_CLIENT_SECRET` there after any change.

Before this change the scope was **Read all files and folders**. People who connected Box before must connect again
to let the app add its copies.

### App Center listing (Publishing tab)

| Field | Value |
|---|---|
| Name | CiteSeal |
| Short description | The short description above |
| Long description | The long description above |
| Categories | To decide (suggested above) |
| Screenshots | The four listed above |
| App icon | `logos/citeseal-1024.png` |
| "Add" button address | `https://citeseal.org/early-access/` while the app is pre-release; later the download page |

Box says an app must be finished and ready for production use before it is listed. Questions: `integrate@box.com`.
