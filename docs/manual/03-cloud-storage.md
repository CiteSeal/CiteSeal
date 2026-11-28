# 3. Cloud storage

The app reads documents from Dropbox, OneDrive and Box. Access is read-only in three ways: it asks the provider for
read-only permission, it contains no code that writes, and it blocks any request that is not on a list of read
operations.

## Before you connect: register an app with the provider

Each provider requires an "app registration" that your organisation owns. This is a one-time task, usually for an
administrator. **Settings > Cloud storage** shows step-by-step instructions for each provider with the values to
copy. In short:

| Provider | What to create | Permissions |
|---|---|---|
| Dropbox | A scoped app | `files.metadata.read`, `files.content.read`, `account_info.read` |
| OneDrive | A Microsoft Entra ID app, platform "Mobile and desktop" | Delegated `Files.Read.All`, `User.Read`, `offline_access` |
| Box | A Custom App with OAuth 2.0 user authentication (needs a client secret) | "Read all files and folders" only |

All three use the redirect address `http://localhost:47823/oauth/callback`.

Provider consoles change; if a step in the app does not match what you see, the names above are what to look for.

## Connecting

1. In **Settings > Cloud storage**, choose the provider and enter the values from its registration.
2. Press connect. Your browser opens the provider's sign-in page.
3. Sign in and approve. The browser hands control back to the app.

The connection appears in the list with the account it belongs to. You can connect more than one provider.
Removing a connection deletes the stored sign-in from this computer; it does not affect files or evidence already
acquired.

## What the app can see

Connecting an account lets the app read what that account can read. A project narrows this: each project source is
one folder, and the reviewer cannot list, search or open anything outside it.
