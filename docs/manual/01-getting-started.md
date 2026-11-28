# 1. Getting started

## Install and start

There is no installer yet; the app runs from its source code. You need Node.js and npm.

```bash
npm install
npm run build && npm start
```

The app stores its data (projects, evidence copies, audit log, encrypted keys) in your user profile on this
computer. It needs the operating system's keychain to store API keys and cloud sign-ins, and quits with a message if
the keychain is unavailable.

## The Home screen

Home walks you through four steps and ticks each one off. You can come back to it at any time from **Home** in the
sidebar.

![Home screen with the four setup steps](../screens/setup.png)

| Step | What you do | Chapter |
|---|---|---|
| Connect an AI model | Pick a provider, enter its key, **Save and test**. | [2](02-ai-models.md) |
| Connect cloud storage | Pick Dropbox, OneDrive or Box and sign in. | [3](03-cloud-storage.md) |
| Create a project | Name it, say what the review is about, choose a folder. | [4](04-projects-and-reviews.md) |
| Ask your first question | Open the project and start a review. | [4](04-projects-and-reviews.md) |

The model step stays open after you save so you can see the test result. A green result means the app reached the
endpoint and got a reply from the model you named.

## Finding your way around

- **Sidebar:** Home, your projects, the person you are acting as, and **Settings**.
- **Settings:** AI models, Cloud storage, Workspace server, Team.
- **A project:** tabs for Review, Findings, Sources, Evidence, Audit log and Team, and an **Export review** button.

## Trying it without a cloud account

For a trial, the app can treat a folder on your computer as if it were a cloud drive. Start it like this:

```bash
FORENSIC_HARNESS_DEMO_DRIVE=/path/to/some/documents npm run dev
```

"Connecting" a provider then opens that folder with no sign-in. This works only when running from source.
