# 8. Limits and troubleshooting

## What the app does not do

- **Authenticate documents.** It reports signs worth following up; it cannot establish that a document, signature
  or picture is genuine.
- **Listen to audio**, in videos or audio files.
- **Read spreadsheets, archives or older Office formats** (.doc, .xls, .ppt). They are acquired and fingerprinted
  only.
- **OCR languages other than English**, or read HEIC photographs.
- **Read handwriting into quotable text with certainty.** A [formatted transcript](05-file-types.md#formatted-transcripts)
  can be quoted, but it is the model's reading; check it against the original. See [chapter 5](05-file-types.md#handwriting).
- **Watch a whole video for you.** The assistant samples frames. You can play a video yourself and capture frames
  (see [chapter 6](06-findings-evidence-audit.md#reviewing-a-video)).
- **Files over 200 MB** are not acquired.
- **Verify OneDrive for Business fingerprints.** That service reports a fingerprint type the app records but does
  not yet recompute; the app's own SHA-256 is still computed and checked.
- **Highlighting words on a picture, or highlighting video.** A scanned PDF can be highlighted by words OCR read or
  by drawing an area, and a picture file (JPEG, PNG) by drawing an area only (see
  [chapter 6](06-findings-evidence-audit.md#highlighting-and-commenting)). A video is reviewed by capturing frames.
- **Quoting an area in a finding.** A finding quotes words; an area highlight has none. On a video you capture frames and put notes on the picture; a frame cannot be quoted in a
  finding.
- **Reproducing a document's layout in a frozen copy.** It carries the text only. For a scan, a
  [formatted transcript](05-file-types.md#formatted-transcripts) keeps headings, lists and tables.
- **Unlimited steps on one message.** The assistant takes at most 60 steps (each a call to the AI model) per message.
  If it reaches that, it pauses and shows **The assistant has paused** with **Keep going** and **Stop here**.
  **Keep going** sends a message asking it to carry on where it left off.
- **Several people writing in one session.** A session belongs to the person who started it; teammates watch it live.
- **Instant updates of everything.** Typing and the assistant's answer arrive live. New projects, findings and people arrive within about 20 seconds, or as soon as you act.
- **Re-keying a project when someone is removed.** They keep the key their computer already had.
- **Changing your files.** In cloud storage the app adds only its own copies, in its `_CiteSeal` folder, including
  documents the assistant was asked to save (see [chapter 3](03-cloud-storage.md#what-the-app-adds-to-your-storage)).
  It never replaces, moves or deletes a file. A folder on this computer gets only the documents the assistant was
  asked to save, as new files in its own `_CiteSeal` folder.
- **Other formats for saved documents.** The assistant saves what it wrote as Markdown only, not as Word or PDF.
- **Captured frames in exports.** Frames captured from a video, with their comments and notes, are in the audit log
  and on the Evidence tab, but are not yet in the PDF report or the JSON export.
- **CiteSeal Cloud without an access code.** Creating a workspace there needs a code while it is open by invitation.
  It has no single sign-on yet, and does not yet send the change notices that produce notifications.

## Troubleshooting

| What you see | Likely cause and what to do |
|---|---|
| The app quits at start with "Secure storage unavailable" | The operating system keychain is not available. Unlock or enable it and start again. |
| A document in a shared project "cannot be opened" | Your own Dropbox, OneDrive or Box account is not connected, or has not been given access to the project's folder. You can still read the findings, quotes, sessions and log. Ask whoever shared the project for access to the folder, then connect that account under **Settings > Cloud storage**. The same message appears if the file was moved or deleted where it is stored. |
| **Save and test** fails for a model | Wrong key, wrong address or a model name the key cannot use. Use **Show available models** to pick a valid name. |
| The assistant replies but never opens anything | The model does not support tool calling. Choose a different model. |
| "Looked at picture" fails | The model or endpoint does not accept pictures. Use a model with vision for that session. |
| The browser sign-in to a cloud provider ends with an error | The redirect address or permissions in the provider's app registration do not match [chapter 3](03-cloud-storage.md). |
| "is outside the folder this source is limited to" | The assistant tried to reach a file outside the project's folder. Add that folder as a source if it should be in scope. |
| A finding was not recorded: "citations could not be verified" | The quote was not word for word on that page. The assistant normally re-reads and tries again; if not, ask it to. |
| "no longer matches its recorded SHA-256" | The stored copy of a document on this computer was damaged or changed. Do not rely on it; acquire the file again and keep the audit entry. |
| A video "could not be decoded on this computer" | Its encoding is not supported here. Metadata still works; convert a copy outside the app if you need to see frames, and note that the copy is not the original. |
| "Only the person who started this session can add to it" | In a shared workspace, start your own session instead. |
| "Verify …'s computer first" when adding someone to a project | Their computer's code has not been confirmed on yours. Ask them for the code under Settings > Workspace server and tick it under Settings > Team. |
| "has not joined from a computer yet" | They were invited but have not used their link. Add them to the project after they join. |
| "This invite link is not valid" | It was used already or is more than seven days old. Ask for a new one. |
| "The server's log for this project does not check out" | What the server sent does not match its own chain. Nothing from it was accepted. Tell whoever runs the server; do not rely on newer shared entries until it is explained. |
| A shared project says it is waiting for its key | A teammate who has the project needs to verify your computer and open their app. |
| "has changed at its source since it was acquired" | The file is no longer what was fingerprinted. Open it again to record the current version; the earlier record stays. Turn on sealed copies if you need originals preserved. |
| "not found in the folders chosen" when moving a project to the team | A document on record is not in the cloud folder you chose, or its copy there differs from what was reviewed. Copy the original there, or tick **Leave these behind**. |
| "The move has started but not all of it has reached the server yet" | The connection dropped during a move. Press **Move to the team** again when you are back online; nothing is sent twice. |
| Verify reports a broken audit chain | An entry was altered or removed outside the app. Treat the log from that entry onward as unreliable and keep the file as it is for examination. |
