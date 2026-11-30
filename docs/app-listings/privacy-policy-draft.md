# CiteSeal privacy policy (draft)

> **Draft for review, not published.** Dropbox, Microsoft and Box each ask for a privacy policy specific to the
> app. This draft describes what the app does as of its current code. It has not been reviewed by a lawyer.
> Before publishing: fill in the bracketed parts, have it reviewed, and check every statement still matches the app.

**Last updated:** [date]
**Publisher:** [legal entity name and address]
**Contact:** hello@citeseal.org

CiteSeal is a desktop app for reviewing documents. It runs on your computer. This policy explains what it does with
your information, and in particular with the files it reads from Dropbox, Microsoft OneDrive and Box.

## The short version

- Your documents go from your cloud storage straight to your computer. They do not pass through our servers.
- We do not collect analytics, usage statistics or crash reports. The app has no advertising and does not sell or
  share your data.
- The text of the documents the AI assistant reads is sent to the AI model **you** choose. That provider's own
  policy applies to it.
- The app never changes, moves or deletes your files. It adds only copies it makes itself, in one folder named
  `_CiteSeal`.

## Your cloud storage

When you connect Dropbox, OneDrive or Box, you sign in with that provider in your own browser and approve the
access the app asks for. The app receives a sign-in token, which is stored encrypted on your computer with your
operating system's keychain. It is not sent to us.

With that access the app:

- **Lists** the folders you choose for a project, and the files in them.
- **Downloads** a file to your computer when it is opened, by you or by the AI assistant, and records its
  fingerprint (SHA-256) and the provider's version and hash for it.
- **Adds** copies it made from your documents (text read from a scanned page, a transcript, a PDF of an email's
  text, a frame captured from a video) as new files in a folder named `_CiteSeal` inside the project's folder, so
  that colleagues on the same project open the same copies.

It does not edit, overwrite, move, rename, share or delete any file, and it does not read outside the folders you
choose for a project.

**Box sign-ins** made with the app's built-in registration are completed through a service we run at
`cloud.citeseal.org`, because Box requires a secret that a desktop app cannot keep safely. The service adds that
secret to the sign-in request and passes Box's answer back. It does not store the request, the answer or your token,
and it does not see your files. Sign-ins made with your organization's own Box registration do not use it.

You can withdraw the app's access at any time: disconnect the account in the app's settings, and remove the app in
your Dropbox, Microsoft or Box account settings.

## What stays on your computer

By default the app does not keep copies of your documents. A document is held while it is being read or is open on
your screen, then deleted. What stays on your computer is: the fingerprints and details of the documents opened,
the log of what was done, findings, highlights and comments, the conversations with the AI assistant (including what
it quoted), the copies the app made itself, and, if you use search on a folder on your computer, the text kept for
searching it. If you turn on **Keep a sealed copy of every document opened**, the documents themselves are kept too.
All of this is in the app's data folder on your computer, and you can delete it.

## The AI model you choose

The app works with an AI model that you connect: one run by a provider such as Anthropic or OpenAI, or one running
on your own computer or network. When the AI assistant reads a document, the document's text (and, when it looks at
one, a picture of a page or a video frame) is sent to that model. We do not receive it. The provider's own terms and
privacy policy apply, and the app shows you which models are run by someone else before you use them.

## Team workspaces

If you join a team workspace, on a server your organization runs or on CiteSeal Cloud, the app sends that server the
project's findings, log, highlights and conversations, **encrypted on your computer** with a key only the computers
of the project's members hold. The server cannot read them. It does keep, in readable form, the names and email
addresses of the workspace's members, their roles, which computers they use, which projects they are on, and when
encrypted items were sent and how large they were. Documents are never sent to it. CiteSeal Cloud stores this in
[region/provider]; [retention period and deletion on request].

## Other requests the app makes

- **Your computer's public internet address** is looked up from `icanhazip.com` (run by Cloudflare), at most once
  every ten minutes, so the log can record which network a document was opened from. The service learns only that
  your computer asked. It is skipped when nothing leaves your computer, and whoever installs the app can switch it
  off or name another service.
- **When you make a PDF report**, the app fetches the published privacy and terms pages of the AI providers the
  project used, to include them as they stood that day.

## Children

The app is not intended for children under [16].

## Changes

We will post changes to this policy at this address and change the date above.

## Contact

[legal entity], [address], hello@citeseal.org
