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
| OpenRouter | A relay to many models. Your documents pass through OpenRouter and then the model's own provider. |
| Ollama, LM Studio | Models running on your own computer. No key, nothing leaves the machine. |
| Custom | Any endpoint that speaks the OpenAI chat format: an internal gateway, vLLM and so on. |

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

## The data-handling note

Each model has a free-text **Data-handling note**, for example "Zero data retention addendum signed 2026-03".
The note is written to the audit log with every call to that model. The app records what you type; it cannot check
that it is true.
