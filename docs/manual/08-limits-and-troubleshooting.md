# 8. Limits and troubleshooting

## What the app does not do

- **Authenticate documents.** It reports signs worth following up; it cannot establish that a document, signature
  or picture is genuine.
- **Listen to audio**, in videos or audio files.
- **Read spreadsheets, archives or older Office formats** (.doc, .xls, .ppt). They are acquired and fingerprinted
  only.
- **OCR languages other than English**, or read HEIC photographs.
- **Read handwriting into quotable text.** See [chapter 5](05-file-types.md#handwriting).
- **Watch a whole video.** It samples frames.
- **Files over 200 MB** are not acquired.
- **Verify OneDrive for Business fingerprints.** That service reports a fingerprint type the app records but does
  not yet recompute; the app's own SHA-256 is still computed and checked.
- **Live updates between teammates.** Reopen a tab to see what others have added.

## Troubleshooting

| What you see | Likely cause and what to do |
|---|---|
| The app quits at start with "Secure storage unavailable" | The operating system keychain is not available. Unlock or enable it and start again. |
| **Save and test** fails for a model | Wrong key, wrong address or a model name the key cannot use. Use **Show available models** to pick a valid name. |
| The reviewer replies but never opens anything | The model does not support tool calling. Choose a different model. |
| "Looked at picture" fails | The model or endpoint does not accept pictures. Use a model with vision for that review. |
| The browser sign-in to a cloud provider ends with an error | The redirect address or permissions in the provider's app registration do not match [chapter 3](03-cloud-storage.md). |
| "is outside the folder this source is limited to" | The reviewer tried to reach a file outside the project's folder. Add that folder as a source if it should be in scope. |
| A finding was not recorded: "citations could not be verified" | The quote was not word for word on that page. The reviewer normally re-reads and tries again; if not, ask it to. |
| "no longer matches its recorded SHA-256" | The stored copy of a document on this computer was damaged or changed. Do not rely on it; acquire the file again and keep the audit entry. |
| A video "could not be decoded on this computer" | Its encoding is not supported here. Metadata still works; convert a copy outside the app if you need to see frames, and note that the copy is not the original. |
| "Only the person who started this review can add to it" | In a shared workspace, start your own review instead. |
| Verify reports a broken audit chain | An entry was altered or removed outside the app. Treat the log from that entry onward as unreliable and keep the file as it is for examination. |
