# 3. Where your documents are: this computer or cloud storage

A project reads documents from folders you add to it. A folder can be on this computer or in Dropbox, OneDrive or
Box, and one project can have several of either kind.

## A folder on this computer

Choose **A folder on this computer** and pick the folder. That is all: there is no account and nothing to register.

- Files are read where they are. Nothing is uploaded, moved or changed.
- The assistant can reach only what is inside that folder.
- Each file it opens is fingerprinted and recorded, like a cloud file. No second copy is kept unless you turn on
  sealed copies (see [chapter 6](06-findings-evidence-audit.md)).
- A file's version is taken from its size and last-modified time. If the file changes on disk and is opened again,
  a new evidence record is made and the earlier one is kept.
- Local folders are not available in a shared workspace, because teammates could not open them.

## Cloud storage

The app reads documents from Dropbox, OneDrive and Box. Access is read-only in three ways: it asks the provider for
read-only permission, it contains no code that writes, and it blocks any request that is not on a list of read
operations.

### Dropbox and OneDrive: just sign in

If the chooser shows **Ready to connect** under Dropbox or OneDrive, there is nothing to set up: choose it, press
**Sign in**, and approve read-only access in your browser. The provider shows the request as coming from the
CiteSeal app.

- The sign-in is stored on this computer only. Files are fetched from the provider straight to this computer;
  nothing passes through CiteSeal's servers.
- Your organisation may block apps it has not approved. If the provider says the app needs an administrator's
  approval, ask them to approve it, or use your organisation's own registration as described next.
- To use your own registration anyway, choose **Use your organisation's own app registration** on that screen. An
  ID you enter is used instead of the built-in one for new sign-ins; accounts already connected keep working.

If the chooser shows **Needs a one-time app registration**, this copy of the app has no built-in registration for
that provider.

### Box: sign in through CiteSeal Cloud, or with your own registration

Box works differently from the other two. It only completes a sign-in for an app that holds a secret key, and a key
cannot be kept safely inside an app on your computer. So there are two ways to connect Box:

- **Ready to connect.** The last step of the sign-in, and each later renewal of it, goes through CiteSeal Cloud
  (the screen names the address, `cloud.citeseal.org`), which adds the key and passes Box's answer back to your
  computer. This means the Box sign-in passes through that service. It states that it does not store or log it.
  Your files do not go through it: they are fetched from Box straight to this computer, as with the other
  providers. The app contacts the service only when you press to connect Box this way and when that sign-in is
  renewed, and the audit log entry for the connection names it.
- **Your organisation's own registration.** Choose **Use your organisation's own app registration** and enter your
  Box app's client ID and secret. The sign-in then goes to Box directly and CiteSeal Cloud is never contacted. Use
  this if a sign-in that can read your Box files must not pass through anyone else's service.

If Box shows **Needs a one-time app registration**, only the second way is available in this copy of the app.

### Registering your organisation's own app

A provider with no built-in registration requires an "app registration" that your organisation owns. This is a one-time task, usually for an
administrator. **Settings > Cloud storage** shows step-by-step instructions for each provider with the values to
copy. In short:

| Provider | What to create | Permissions |
|---|---|---|
| Dropbox | A scoped app | `files.metadata.read`, `files.content.read`, `account_info.read` |
| OneDrive | A Microsoft Entra ID app, platform "Mobile and desktop" | Delegated `Files.Read.All`, `User.Read`, `offline_access` |
| Box | A Custom App with OAuth 2.0 user authentication (needs a client secret) | "Read all files and folders" only |

All three use the redirect address `http://localhost:47823/oauth/callback`.

Provider consoles change; if a step in the app does not match what you see, the names above are what to look for.

### Connecting

1. Choose **A folder in cloud storage** when adding documents, or go to **Settings > Cloud storage**. Choose the provider and, if it asks for them, enter the values from its registration.
2. Press connect. Your browser opens the provider's sign-in page.
3. Sign in and approve. The browser hands control back to the app.

The connection appears in the list with the account it belongs to. You can connect more than one provider.
Removing a connection deletes the stored sign-in from this computer; it does not affect files or evidence already
acquired.

### What the app can see

Connecting an account lets the app read what that account can read. A project narrows this: each project source is
one folder, and the assistant cannot list, search or open anything outside it.
