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
| Create a project | Name it and say what the review is about. | [4](04-projects-and-reviews.md) |
| Add documents | Choose a folder on this computer, or a folder in Dropbox, OneDrive or Box. | [3](03-cloud-storage.md) |
| Ask your first question | Open the project and start a review. | [4](04-projects-and-reviews.md) |

The model step stays open after you save so you can see the test result. A green result means the app reached the
endpoint and got a reply from the model you named.

## Working entirely on this computer

Nothing has to leave the machine. In step 1 choose **Ollama** or **LM Studio**, which run a model on your own
computer, and in step 3 choose **A folder on this computer**. No cloud account or app registration is needed,
and the public-address lookup described in [chapter 6](06-findings-evidence-audit.md) is skipped.
If you use a hosted model with a local folder, the files stay where they are but the text the reviewer reads is
sent to that model.

## Finding your way around

- **Sidebar:** Home, your projects, the person you are acting as, and **Settings**.
- **Settings:** AI models, Cloud storage, Workspace server, Team.
- **A project:** tabs for Review, Findings, Sources, Evidence, Audit log and Team, and an **Export review** button.

## Trying the cloud screens without a cloud account

To review local files, just choose a folder on this computer in step 3. Separately, for trying the cloud sign-in
screens, the app can treat a folder as if it were a cloud drive. Start it like this:

```bash
FORENSIC_HARNESS_DEMO_DRIVE=/path/to/some/documents npm run dev
```

"Connecting" a provider then opens that folder with no sign-in. This works only when running from source.
