# 10. Working as a team

This chapter covers who can do what in a project, and how a team shares projects across computers: creating or
joining a workspace, verifying computers, sharing a project, moving one in from this computer, watching and sharing
sessions, and what the server can and cannot see. A project's members are under **Project settings** › **Team**, in
its **⋯** menu; the rest is set up under Settings.

## Roles

| A person can | Owner | Reviewer | Viewer |
|---|---|---|---|
| Read projects they belong to, their findings, evidence and sessions | Yes. On one computer with no server, an owner reads every project, member of it or not | Yes | Yes |
| Start sessions, send in shared sessions, confirm or reject findings, answers in review tables, facts in the chronology and entries in who's who; set up review tables | Yes | Yes | No |
| Reply under highlights and captured frames, and resolve their threads | Yes | Yes | No |
| Tag highlights, link passages, and make or change boards | Yes | Yes | No |
| Make transcripts, and delete a transcript or text version that came out wrong ([chapter 3](03-files.md#deleting-a-transcript-or-text-version)) | Yes | Yes | No |
| Connect their own cloud account, create a project | Yes | Yes | No |
| Rename a project or change its description | Yes | Yes | No |
| Delete a project | Yes | No | No |
| Add or change AI models, remove cloud connections | Yes | On a server: their own. On one computer: no | On a server: their own. On one computer: no |
| Use the workspace's AI model setup (CiteSeal Cloud) | Yes | Yes | No |
| Set, change or remove the workspace's AI model setup; accept or decline an offered one (CiteSeal Cloud) | Yes | No | No |
| Add, change or remove people; choose who is on a project | Yes | No | No |
| Read this computer's whole audit log | Yes | No | No |

There must always be at least one owner.

## On one computer

Without a server, **Settings › Team** lists the people who share this computer under **People on this computer**
(add one with **Add a person**). Each person listed there is a profile on this computer. **Acting as**, in the menu
under your name at the bottom of the sidebar, switches between them. There is no sign-in, so the app records who did
what on trust. This mode suits one person or a trial.

## Across computers: the workspace server

A team shares projects through a workspace server. There are two kinds, and the app treats them the same:

- **A server someone in your organization runs** (see [chapter 16](16-running-a-server.md)).
- **A workspace on CiteSeal Cloud**, run by the makers of the app at `cloud.citeseal.org`. You can create one from
  the app (see below). For now it is open by invitation, so you need an access code.

Either way the server only passes things along. Your computer locks (encrypts) a shared project's audit log and
conversations before it sends them, and only the project's members' computers have the key. Whoever runs the server
cannot read them.

While you are connected, your local workspace is set aside. It is not uploaded, unless you
[move a project into the team](#moving-a-project-from-this-computer-to-the-team), and it comes back when you
disconnect.

While the app fetches the server's copy, the menu under your name says **Connecting to
the server…**, then **Connected to the server**. A red bar at the top appears only when something is wrong: the
server cannot be reached, or it refused a request ([chapter 15](15-limits-and-troubleshooting.md)).

### Creating a workspace on CiteSeal Cloud

1. Open **Settings › Workspace server** and choose **Start a new workspace**.
2. Name the workspace. The app suggests an address from the name, such as `cloud.citeseal.org/acme-review`, which
   you can change. An address is 3 to 32 lowercase letters, digits and single hyphens.
3. Check your name, add an email address if you want to be reachable about the workspace, and enter the **access
   code** you were given.
4. Press **Create workspace**. It can take a few seconds.

![The form for creating a workspace on CiteSeal Cloud, in Settings](../screens/cloud-create.png)

You become the workspace's first owner. There is no password and no account: the keys on this computer prove you
are the owner, so add a second computer or a second owner before you rely on it (see
[Inviting people](#inviting-people-owners)). Then invite your team under **Settings › Team**.

Nothing is sent to CiteSeal Cloud until you press **Create workspace**. That one request carries the workspace's name and
address, your name, your email address if given, the access code and this computer's two public keys (codes that
identify this computer; its private keys never leave it).

If the address is taken or the code is not accepted, the app shows the service's answer and nothing changes.

### Joining

1. An owner sends you a one-time **invite link**. A CiteSeal Cloud link looks like
   `https://cloud.citeseal.org/your-team/join#…`; a link to your organization's own server starts with that server's
   address.
2. Open the link. Its page has two buttons:
   - **Open in CiteSeal** starts the app, or brings it forward, with the link already filled in. Nothing is joined
     yet: press **Join the workspace** in the app. The first time, your browser asks whether to open CiteSeal.
   - **Download CiteSeal** is for a computer that does not have the app. Install and open it, then come back to
     the page and press **Open in CiteSeal**, or paste the link as below.
3. Or paste the link yourself. Copy the whole address, the part after the `#` included, and paste it in the app:
   - the first time the app opens, on the welcome's first screen under **Have an invite link?**
     ([chapter 1](01-getting-started.md#the-welcome));
   - at any time, under **Settings › Workspace server**: choose **I have an invite link** (chosen when the screen
     opens), paste the link under **Invite link**, and press **Join the workspace**.

Joining can take a few seconds. The workspace knows who the link was made for, so your name comes with it. A link
to a new CiteSeal Cloud workspace can also bring the workspace's AI setup, and then there is no model to connect
([chapter 13](13-ai-models.md)). If the computer is already in a workspace, a link opened from its page is not used,
and the app says so.

The link's page never receives the secret part of the link, which is everything after the `#`: a browser keeps that
to itself. **Open in CiteSeal** hands the whole link to the app on your computer and to nothing else.

The app contacts a server only when you paste a link or an address and ask to connect. Once you are connected to a
CiteSeal Cloud workspace, the screen says so under the address.

There is no password. Your computer creates its own keys the first time and uses them to prove who it is from then
on. If your organization set the server up for your usual work login (single sign-on), use **Sign in with your
organization's account** with the server's address instead; an owner must have invited your email address.
CiteSeal Cloud does not offer single sign-on yet.

![Connected to a server, showing this computer's verification code](../screens/server-joined.png)

### Verification codes

Every computer has a 12-digit **verification code**, shown at the bottom of Settings › Workspace server. Before a
project can be shared with your computer, a teammate who already has the project asks you for the code and, if it matches
what their app shows, ticks it under **Settings › Team**.

![Team list with each person's computers and their codes](../screens/team-computers.png)

Do this over a channel you trust: in person, on a call, or in a chat you already use with that person. The check
makes sure a project's key goes to your teammate's real computer, not one that someone, including whoever runs the
server, slipped in under their name. Verify in both directions: a project you receive from someone whose computer
you have not verified shows a notice until you do.

### Inviting people (owners)

Under **Settings › Team**, press **Invite someone**, enter a name and a role, and send them the link that appears.
It works once and expires after seven days. **Add a computer** gives a link for the same person's second computer.

### Sharing a project

A project created while connected is a shared project. To choose who has it, open **Project settings** › **Team** in
its **⋯** menu, headed **Who can open this project**, and switch on each person who should have it. Each row shows
what that person's role lets them do and whether they have access. Each person's computer must be verified first; the
app tells you whose is not. If you are the only member, it offers **Invite a teammate**, which opens Settings › Team.

A shared project reads its documents from cloud folders only: a folder on one person's computer cannot be added.

Nobody sees a shared project until they are added to it, owners included, because seeing a project means holding
its key.

![A teammate's finding, as seen from another computer](../screens/shared-findings.png)

### Moving a project from this computer to the team

A project you started before joining stays on this computer. An
owner or reviewer can move it into the team workspace once, with its findings, highlights, file labels, sessions and
log.

1. On **Home**, under **Bring a project from this computer**, press **Show**, then **Move to the team…** beside the
   project.
2. If its documents are in a folder on this computer, or are files you added to the project, first copy them to
   Dropbox or OneDrive yourself; the app cannot do it for you. Then, under **Choose where these documents are
   now**, choose the cloud folder for each of the project's folders.
3. Press **Check the documents**. The app finds each document on record by its fingerprint, not its name, so a
   renamed or rearranged copy is still found. It reports how many were found and lists any it could not find. A file
   with the same name but different content is named, because it is not the document that was reviewed.
4. If some are missing, find them or tick **Leave these behind**: their records and findings move, but the team
   cannot open those files.
5. Press **Move to the team**.

The project then appears in the team workspace as yours, with nobody else on it. Add people under its **Project
settings** › **Team** as usual. Its folders on this computer are replaced by the cloud folders you chose, and each
document found there gets a log entry saying where it was and where it is now.

The people under **People on this computer** are not team accounts, so everything they did is credited to you in the
team. Each moved log entry keeps its original time and the name of the profile that made it.

If the move is cut off (the connection drops, say), press **Move to the team** again. It resumes where it stopped and
sends nothing twice.

When you disconnect, the copy on this computer is still there, marked **Moved to** the workspace with the date. It is
kept as it was and cannot be changed. A project can be moved only once.

### Watching a teammate's session live

Open a teammate's session while they work and you see it as it happens:

- **"… is typing"** while they write their next message.
- **Their question** the moment they send it.
- **Their assistant's answer as it is written**, including each document it opens.

![A teammate's assistant answering, seen live from another computer](../screens/live-answer.png)

The answer goes first to the person who asked, straight from the model to their computer. Their app locks it with
the project's key and passes it through the server to teammates who are online. The server cannot read it and does
not keep it. If you were offline, nothing is lost: the finished session is saved and shared as before. A dot beside
a session in the list means a teammate's assistant is answering in it now.

Only the person who started a session can write in it, unless they share it (see below).

### Sharing a session with owners and reviewers

The person who started a session can choose **Share with reviewers** from **Actions** at the top of it. The project's
reviewers and owners can then send in it, and it is marked **Shared**. Viewers can read it but not send.

- **One turn at a time.** If no one else's assistant is answering, the assistant answers your message. If one is,
  your message waits in the numbered list above the box until its turn. Behind this, Send puts your message in the
  session's queue on the workspace server, and your app tries for up to 30 seconds to start answering it.
- **Each message is answered on its sender's computer.** When the answer before it is finished, the next message goes
  to its sender's app. If that app has not picked it up after 30 seconds, for example because they went offline, the
  app of any owner or reviewer who has the session open answers it instead.
- **Every answer uses the settings of the person who started the session (the starter):** their AI model and its
  access key, and their sign-in to the project's Dropbox or OneDrive folders. The computer that answers a message uses
  these for that answer only; they are not saved on it. The exception is a folder in a Dropbox shared folder that is
  also in the Dropbox of the person whose computer is answering: their app reads it with their own sign-in. The settings
  are encrypted with a key that only owners' and reviewers' computers hold, so viewers and the server cannot read them.
  Changing the session's model changes it for everyone.
- **It survives a closed app.** The answer is saved to the server after every step. If the answering app closes or
  loses its connection, the message goes back to the front of the queue within a minute and is answered again from
  the last saved step.
- **Taking a reviewer's access away.** When someone is made a viewer or taken off the project, they cannot read the
  session's messages from the next answer on: the session is locked with a new key they do not have. What they could
  already read stays with them, so also change the access key with your AI provider.
- **Stop sharing** makes it the starter's alone again, keeping everything said in it. A message already queued in
  a shared session cannot be taken back.

### Notifications

A workspace server can tell your computer the moment something changes. The server you run yourself
([chapter 16](16-running-a-server.md)) does this. CiteSeal Cloud does not send these messages yet. With a server that
does not, there are no notifications; the app asks for teammates' changes every 20 seconds instead, so they appear
within that time.

With a server that sends them, the change appears at once, and when the app's window is not in front your operating
system notifies you of:

- a finding a teammate's assistant proposed, or a finding or note a teammate added
- a finding a teammate confirmed, rejected or reopened
- a comment or reply in which a teammate mentioned you with **@**, and a teammate's reply under a highlight or
  captured frame you made
- a project you were added to or removed from
- a new computer that needs verifying before it can be given a project's key

More than three changes in one project at once become one notification with a count. Clicking a notification brings
the app to the front.

The server's message says only that something changed, and where. It never carries a project's name, a finding or
a file name, because the server cannot read them. Your computer fetches the change, checks and unlocks it as usual,
and writes the notification itself.

To turn notifications off, use your operating system's notification settings for CiteSeal.

### What is shared and what stays on your computer

| Shared with the project's members, locked | Stays on each computer |
|---|---|
| The project's name, description and cloud folders | Your own AI model settings and access keys |
| Findings, review tables and their answers, the chronology, who's who, and who reviewed each | Cloud sign-ins |
| Evidence records (file, version, fingerprint, who acquired it) | The copies of the documents |
| The project's audit log, including every document access and model call | Your computer's private keys |
| Sessions (read-only to teammates unless shared) | Passwords that open [documents saved with one](14-file-types.md#documents-saved-with-a-password-to-open) |
| Highlights with their tags, linked passages, boards, captured frames and the replies under them | |

On CiteSeal Cloud, the workspace's AI model setup, with its access key, is shared with the workspace's owners and
reviewers, locked the same way (see [chapter 13](13-ai-models.md#the-workspace-setup)).

**Copies the app makes.** These are a [frozen copy](03-files.md#frozen-copies-of-text-documents), a formatted
transcript, OCR text, a frame captured from a video, and a document the assistant saved. Each is made on one computer,
and another computer could not make exactly the same file again. They do not go to the server. The app saves each one in
the shared cloud folder itself, in its own folder named `_CiteSeal` beside the source document (see
[chapter 9](09-sources-and-cloud-storage.md#what-the-app-adds-to-your-storage)). A teammate's app reads it from there
with their own account and checks it against the fingerprint in the evidence record before showing it. A copy that
does not match is refused.

The server itself keeps a readable list of accounts: names, roles, which computers each person uses, and who is in
which project.

Points that follow from this:

- **Each person uses their own cloud account** and their own AI model, except in a session shared with them. A
  shared folder is a particular folder in a particular Dropbox or OneDrive, and you need your own access to it. A
  Dropbox shared folder can be at a different place in each person's Dropbox; the app finds it in yours (see
  [chapter 9](09-sources-and-cloud-storage.md#dropbox-shared-folders-in-a-shared-project)).
- **It works offline.** What you do while the server is unreachable is kept on your computer and sent later.
- **The app checks the server.** Each entry it receives carries a fingerprint of the one before it, so a changed or
  deleted entry shows, and each must unlock with the project's key. If the server changed, dropped or reordered
  anything, the app says so and accepts nothing further.
- **Replies written at the same time both stand.** If you and a teammate reply under the same highlight while
  one of you is offline, both replies appear, in the order they were written.
- **Fingerprint conflicts are flagged.** If two people acquire the same file version and get different
  fingerprints, both records are marked in the audit log.
- **Removing someone** stops them receiving anything new. They keep what their computer already downloaded. The app
  asks you to confirm first.
- **Keep two people in every project that matters.** If every computer that holds a project's key is lost, nobody
  can recover its shared data.
