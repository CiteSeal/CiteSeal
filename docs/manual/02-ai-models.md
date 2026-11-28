# 2. AI models

The reviewer is whichever model you connect. You can connect several and choose one per review.

## Connecting a model

Go to **Settings > AI models** (or the first step on Home), choose a provider, fill in the form and press
**Save and test**.

![Provider picker](../screens/providers.png)

| Provider | Notes |
|---|---|
| Anthropic (Claude) | Needs an API key. The default choice. |
| OpenAI, Azure OpenAI, Google Gemini, Mistral, DeepSeek, Moonshot, Groq | Need an API key. |
| Z.ai | Two entries: the regular API and the coding plan. The coding plan is meant for coding tools; check its terms before using it for document review. |
| Qwen (Alibaba Model Studio) | Choose a region; your documents go to that region. |
| Qwen Token Plan | For a Qwen Token Plan subscription key, which uses its own address. Check that the plan's terms allow document review. |
| Fireworks, Together AI, Cerebras | US hosts of open models, including Qwen and GLM families. Each offers or states zero data retention; confirm it for your account. |
| OpenRouter | A relay to many models. Your documents pass through OpenRouter and then the model's own provider. Has a **Zero-retention hosts only** switch, on by default. |
| Ollama, LM Studio | Models running on your own computer. No key, nothing leaves the machine. |
| Custom | Any endpoint that speaks the OpenAI chat format: an internal gateway, vLLM and so on. |

### Private or public

Every provider in the picker is marked:

- **Private:** the model runs on hardware you control, so document text is not sent to a third party. Ollama,
  LM Studio, and any endpoint on this computer or a private network address.
- **Public:** a hosted service run by someone else receives the text and pictures the reviewer opens.
- **Not classified:** an address the app does not recognise that is not on a private network. Treat it as public
  unless you know who runs it.

The **i** beside each provider shows a short summary of what that provider says it does with your data. The form
for a provider repeats it with links to the provider's **Terms of use** and, where it has one, its **Data handling**
page. The summaries are a starting point and carry the date they were last checked; the provider's own pages are
what count.

You may use a public provider. The app does not block it; it records it (see "Keeping track of what was sent").

**Show available models** asks the endpoint which models your key can use, so you do not have to type a model name
from memory.

### What the model must be able to do

- **Call tools.** The reviewer works by calling tools (list a folder, open a document, record a finding). A model
  without tool calling cannot review anything.
- **Accept pictures**, if you want it to look at photographs, scans, handwriting or video frames. A model without
  vision still reads text, including text read by OCR on your computer.

## What is sent to the model

- The text of each document the reviewer opens, and its file name and path.
- A picture, each time the reviewer chooses to look at one: a photograph, a scanned page, a video frame or a sheet
  of video frames.
- Your questions and the project name and description.

API keys are stored encrypted on this computer and are never sent anywhere except to their own provider.

## Zero retention and no training

If the material is sensitive, choose an endpoint that neither keeps your prompts nor trains on them. These are
separate promises, and where the data is processed is a third; check each one.

- **Run the model yourself** (Ollama, LM Studio, your own server). Nothing leaves your network.
- **Use a host that states zero retention**, such as Fireworks, Together AI or Cerebras, or a provider you have a
  zero-retention agreement with. Check that the exact model you want is covered.
- **OpenRouter with "Zero-retention hosts only" on.** Every request is refused unless a host that declares zero
  retention can serve the model, so some models are unavailable. The switch relies on what each host declares.
  When it is on, each model call in the audit log is marked as having asked for it.

The app cannot check any provider's promise. Record what you have confirmed in the data-handling note.

## Keeping track of what was sent

- **When you start a review**, the screen says whether the chosen model is private or public, and that what the
  reviewer reads will be sent to it.
- **Every model call is logged before it is made**, with the model, its address, whether it is private or public,
  how much text was sent, which documents' content it carried and which pictures. A call carries the whole
  conversation, so a document read early in a review is sent again with each later call.
- **The Evidence tab has a "Sent to" column** listing, for each document, the models that received its content and
  whether a picture of it was sent. It is built from the calls logged on this computer.
- **The export** includes these log entries.

## The data-handling note

Each model has a free-text **Data-handling note**, for example "Zero data retention addendum signed 2026-03".
The note is written to the audit log with every call to that model. The app records what you type; it cannot check
that it is true.
