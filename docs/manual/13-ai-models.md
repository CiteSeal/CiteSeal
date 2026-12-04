# 13. AI models

The assistant is whichever model you connect. You can connect several and choose one per session.

## Connecting a model

Go to **Settings › AI models** (or the first step on Home). Choose a provider (the company or service that runs the
model), fill in the form and press **Save and test**.

![Provider picker](../screens/providers.png)

The **Provider** list shows providers in five groups, most protective of your documents first. Zero data retention
(ZDR) means the provider says it keeps nothing you send it.

| Group | Providers | Notes |
|---|---|---|
| Zero data retention | Fireworks, Cerebras, DeepInfra, Groq, Together AI, OpenRouter | US providers that run openly published models, including the Qwen, GLM, DeepSeek and Kimi families. Fireworks, Cerebras and DeepInfra state they keep nothing by default (at DeepInfra, not for the Google and Anthropic models it resells). Groq and Together AI have a switch on your account with them; turn it on there, because the app cannot. OpenRouter passes each request on to one of many hosts, and has a **Zero-retention hosts only** switch, on by default. |
| Frontier models, US | Claude (Anthropic), OpenAI, Google Gemini, Azure OpenAI | The largest current models, from the major US providers. What you send is kept for a limited time so the provider can check for misuse. Zero retention only by agreement with the provider (Gemini offers none on its developer API). |
| Europe | Mistral | Processed in the EU. Zero retention on request. |
| Chinese model makers | Z.ai, Z.ai Coding Plan, Qwen, Qwen Token Plan, DeepSeek, Moonshot (Kimi) | Check where each processes data. Qwen lets you choose a region; your documents go to that region. The two subscription plans (Z.ai Coding Plan and Qwen Token Plan) are sold for other uses; check their terms allow document review. For sensitive material, prefer the same model on a zero-retention provider. |
| On your own hardware or network | Ollama, LM Studio, Other endpoint | Nothing is sent to a third party. "Other endpoint" is any other provider that accepts requests in OpenAI's chat format, such as a gateway your organization runs or a server using vLLM. |

For **Other endpoint**, the form starts with a **Display name**: what the model is called in the model menu and the
audit log, such as the provider's name. If it is empty, the model id is used. A named provider's name is filled in;
you can change it under **More options**.

For **Claude** and **OpenAI**, **Model** is a list fetched from the provider as soon as there is a key to ask with
(the stored one, or one you are typing). Claude's list uses Anthropic's own model names. OpenAI's starts with GPT-5,
GPT-5 mini and GPT-5 nano where your key can use them, then every other chat model it offers. Until the list
arrives, or if the provider cannot be reached, the app offers its own short list, with **Show all models** to try
the provider again:

- Claude Opus 5.5 (the default), Sonnet 5.5, Haiku 5.5 and Fable 5.2
- GPT-5 (the default), GPT-5 mini and GPT-5 nano

The larger models read most carefully; the smaller ones answer faster and cost less. To switch a connected model,
press **Edit** on it and choose another. Its display name (**Claude** or **OpenAI** to start with) stays as it is;
change it yourself if you want it to name the model.

For other providers, **Show available models** asks the provider which models your access key can use, so you need
not type a model name from memory.

When you edit a model with a saved access key (the provider calls it an API key), the key box says "A key is saved".
Leave it empty to keep that key, or type a new one to replace it. Without a saved key, it says "No key saved".

Each saved model takes one line: its name, model id and tags (short marks for how the provider keeps your data,
explained under "Tags and flags" below). The address is shown only for **Other endpoint**, since a named provider's
address never changes. Hover over the line for the rest: where the key is kept, the context size and any other
options. The button on the right reads **Add API key** when the model still needs one, and **Test connection**
otherwise. While a test runs, the seal is drawn on the model's line; when the model answers, the seal is pressed on
in green, with how long it took. **⋯** holds **Edit**, **Make default** and **Remove model**.

### Tags and flags

Each provider in the **Provider** list carries a tag and a flag:

- **ZDR** (green): the provider states it keeps nothing you send and none of the model's replies by default.
- **ZDR setting** (green): zero retention is a switch on your own account with the provider. Until you turn it on,
  the provider's standard retention applies.
- **ZDR on request** (gray): only for customers the provider approves. Without that, what you send is kept for a time.
- **A flag** (United States, European Union, Singapore or China) shows where the provider says it processes
  requests. No flag means it depends on your account (Azure) or is your own hardware. Qwen's flag follows the region
  you choose. OpenRouter is a US company, but the host it passes a request to may be elsewhere.

The same tag and flag appear beside each model you have connected.

### Privacy settings the app sends for you

Where a provider accepts a privacy setting on the request itself, the app always sends it:

- **OpenAI:** asks that the conversation is not saved in your account's dashboard.
- **OpenRouter:** never routes to a host that stores or trains on data. With **Zero-retention hosts only** on, it
  routes only to hosts that declare zero retention, so some models, mostly free ones, become unavailable.

Other providers decide retention by account, not by request, so there is nothing for the app to send. Each model
call in the audit log records the settings sent and the region.

### Private or public

Every provider in the **Provider** list is marked:

- **Private:** the model runs on hardware you control, so document text is not sent to a third party. Ollama,
  LM Studio, and any model running on this computer or at an address on a private network.
- **Public:** a provider run by someone else receives the text and pictures the assistant opens.
- **Not classified:** an address the app does not recognize that is not on a private network. Treat it as public
  unless you know who runs it.

The **i** beside each provider summarizes what that provider says it does with your data. The provider's form
repeats the summary, with links to its **Terms of use** and, where it has one, its **Data handling** page. The
summaries are a starting point and carry the date they were last checked; the provider's own pages are what count.

You may use a public provider. The app does not block it, but records it (see "Keeping track of what was sent").

### What the model must be able to do

- **Call tools.** The assistant works by calling tools (list a folder, open a document, record a finding). A model
  without tool calling cannot review anything.
- **Accept pictures**, if you want it to look at photographs, scans, handwriting or video frames. A model that cannot
  accept pictures still reads text, including the text the app recognizes in scans (OCR).

### Context size and when a session is summarized

Under **More options** in a model's form are two settings for long sessions. Most people can leave both empty.

- **Context size (tokens)** is how many tokens the model takes in one request (a token is about three quarters of a
  word). If empty, the app uses the figure in the provider's list of models, or the usual figure for the model's
  family; the hint under the box says which. Set it for a model on your own server or another endpoint the app
  knows nothing about, or when your provider serves less than the model's makers publish. You can type it as
  `32000`, `32,000` or `32k`.
- **Summarize at (% of context)** is how full a session may get before the app has the model summarize it
  ([chapter 2](02-projects-and-sessions.md#long-sessions)). If empty, it is 70%, and never more than 400,000 tokens.
  You can set any figure from 20% to 95%, and the 400,000-token cap then no longer applies. Lower sends the model
  less each time, so it costs less and answers sooner, but summarizes more often. Higher keeps more of the session
  word for word, but leaves less room for a long document read in one step. The hint under the box gives the result
  in tokens.

The model list shows either setting once it is set, for example "32,000-token context · summarized at 60%".

### Thinking that cannot be read

Thinking can come back encrypted in two ways. When the provider sends thinking the app knows is encrypted, there is
nothing to open, and the session shows only how long the model thought (see
[chapter 2](02-projects-and-sessions.md#reading-a-session)). This section is about the other case: some
OpenAI-compatible providers send encrypted thinking the app cannot tell apart from text, so it shows under
**Thinking** in a session as a long run of random characters.

For a model on such a provider, tick **Don't read the model's thinking** under **More options** (OpenAI-compatible
models only). Its thinking is then not shown: while the model thinks, the session shows **Thinking** with three
pulsing dots until the answer starts. The thinking is not kept with the session and not shared with your team. Each
answer's audit log entry still says that thinking came back, with its length and fingerprint, so the record shows it
was received. The model list shows "thinking not read" for that model. Answers received before you ticked it keep
the thinking they had.

## The workspace setup

In a workspace on CiteSeal Cloud ([chapter 10](10-teams.md#creating-a-workspace-on-citeseal-cloud)), an owner can set
up one model for everyone who runs reviews. Owners and reviewers see it at the top of **Settings › AI models**, under
**Workspace setup**; viewers do not. It is a CiteSeal Cloud feature: on a workspace server you run yourself
([chapter 16](16-running-a-server.md)) it is not shown, and each person connects their own models.

- **Setting it up.** An owner presses **Set up for the workspace**, chooses **Claude (Anthropic API)** or
  **OpenAI-compatible endpoint**, and fills in the display name, model id, base URL, API key and data-handling note.
  **Save for the workspace** stores it. **Change** edits it; leave the API key empty to keep the one it has.
  **Remove** takes it away for everyone. Only owners see these buttons.
- **Using it.** Owners and reviewers see it listed with their own models, under its display name, and a new session
  starts on it. Anyone can pick another model for a session, and that session keeps the model it was given. A session
  started on the workspace setup cannot continue once the setup is removed: pick another model for it. A shared
  session runs with the model its starter chose, as always. Projects do not have a model of their own.
- **Where it is kept.** The setup, API key included, is encrypted on the owner's computer before it goes to the
  workspace server. Only owners' and reviewers' computers can open it; the server cannot. Your computer keeps it in
  memory only and reads it again from the server, so it is never saved in your computer's password store (Keychain
  on a Mac, Credential Manager on Windows).
- **When someone loses access.** When an owner or reviewer is made a viewer or removed, or one of their computers is
  removed, an owner's app locks the setup again with a new key the next time it refreshes. What they could already
  read stays with them, so also replace the API key with your provider and enter the new one under **Change**.
- **A new computer** of an owner or reviewer is given the setup by the next owner's or reviewer's app that refreshes,
  once that computer has been verified (see [chapter 10](10-teams.md#verification-codes)).

### Offers from CiteSeal staff

CiteSeal staff can offer your workspace a ready-made setup. Owners see it under **Workspace setup** as
"Offered by CiteSeal staff on" a date, with the model, its address and whether it comes with an API key. Nothing
uses it until an owner presses **Accept offer**. Accepting stores it as the workspace setup, replacing any current
one, locked again by the owner's computer, so the setup in use is always one an owner's computer vouches for.
**Decline** removes the offer. An offer is made for the owners' computers at the time; an owner who has since joined
from another computer sees it but must accept it from one of those.

**A new workspace that comes with its setup.** When CiteSeal staff create a CiteSeal Cloud workspace for you, they
can include the setup. The link that makes you its first owner is then longer: after the usual part it has a "." and
the key to the setup. Staff encrypt the setup in their browser with that key, and the key goes into the link but is
never sent to CiteSeal Cloud, so the server holds the setup but cannot open it. When you join with the link, the
app opens the setup and stores it as the workspace setup, locked again by your computer. There is no offer to
accept. The welcome screen skips its AI model step. Keep the link as private as the API key it unlocks. Joining with
the shorter link, without the part after the ".", leaves the setup waiting as an offer that no computer can open.

Saving, removing, accepting and declining the workspace setup are recorded in your computer's audit log. A setup
taken in from an invite link is recorded as an accepted offer, marked as coming from the link.

## What is sent to the model

- The text of each document the assistant opens, and its file name and the folder it is in.
- A picture, each time the assistant chooses to look at one: a photograph, a scanned page, a video frame or a sheet
  of video frames.
- A picture of a page, when you ask a model to read the exhibit labels on the pages of a file that holds several
  documents ([chapter 3](03-files.md#having-a-model-read-the-titles)): only the pages you chose, after you have been told
  how many and to which model.
- Your questions and the project name and description.
- What you wrote, when the assistant reads it: notes and findings, comments on highlights and captured frames, and
  the grounds for links, with your name beside each
  ([chapter 2](02-projects-and-sessions.md#what-the-assistant-can-do)).
- The brief the assistant writes for each helper it hands a task to
  ([chapter 2](02-projects-and-sessions.md#delegated-tasks)).
- Your field and what you said you use CiteSeal for, if you chose them
  ([chapter 1](01-getting-started.md#your-field)). Your email and organization are not sent, and your name only
  beside what you wrote.

Access keys are saved encrypted on this computer and are never sent anywhere except to their own provider.

### When a provider refuses what it is sent

Some providers screen what they are sent before any model reads it, and refuse text for its content: Qwen
("data_inspection_failed"), Azure OpenAI's content filter, OpenAI's content policy. Case files often hold exactly what
these filters are made to stop, such as a police report of a homicide or a sexual assault.

Sending the same text to the same provider is refused again, so the app does not. It takes the text the model was
last given out of what it sends, one result at a time, and asks again. The model is told that it was not sent those
pages, goes on with the rest, and lists in its answer or report what was not read. In the session, the step that
read the text is marked **not sent · refused by the provider**; point at it to see which provider and why. The pages
stay in the project, and the audit log records each refusal with the provider's own code and words.

To have the refused pages read, choose a model from another provider for the session and ask it to read them.
That sends those pages to that provider. The app never moves to another model by itself.

## Zero retention and no training

For sensitive material, choose a provider that neither keeps what you send nor trains its models on it. These are
separate promises, and where the data is processed is a third; check each one.

- **Run the model yourself** (Ollama, LM Studio, your own server). Nothing leaves your network.
- **Use a provider from the Zero data retention group.** Fireworks, Cerebras and DeepInfra state it by default; for Groq
  and Together AI, switch it on in your account with them first. Or use a provider you have a zero-retention
  agreement with. Check that the exact model you want is covered.
- **OpenRouter with "Zero-retention hosts only" on.** Only hosts that say they keep nothing you send are used, so some
  models are unavailable. OpenRouter relies on each host's word and doesn't guarantee it. When it is on, each model
  call in the audit log is marked as having asked for it.

The app cannot check any provider's promise. Record what you have confirmed in the data-handling note.

## Keeping track of what was sent

- **When you start a session**, the screen says whether the chosen model is private or public, and that what the
  assistant reads will be sent to it.
- **A small mark beside a model's name** in a session shows the same at a glance: a green circle for a private
  provider, a yellow warning triangle for a public one or one the app does not recognize. Hover over it, or move to
  it with Tab, for the words. Settings spells it out as **Private**, **Public** or **Not classified**.
- **Every model call is logged before it is made**, with the model, its address, whether it is private or public,
  how much text was sent, and which documents' content and which pictures it carried. A call carries the whole
  conversation, so a document read early in a session is sent again with each later call. The one exception is the
  short request that gives a new session its title: it sends only your first message, to the same model, and is not
  logged.
- **The audit log records**, for each document, the models that received its content and whether a picture of it
  was sent. It is built from the calls logged on this computer.
- **The export** includes these log entries. The PDF report also lists every model the project used with its
  data-handling note and a copy of its provider's published policy pages, taken when the report is made (see
  [chapter 12](12-audit-evidence-and-export.md#exporting-a-review)).

## The data-handling note

Each model has a free-text **Data-handling note**, for example "Zero data retention addendum signed 2026-03".
The note is written to the audit log with every call to that model. The app records what you type; it cannot check
that it is true.
