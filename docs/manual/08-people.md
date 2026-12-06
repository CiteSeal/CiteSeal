# 8. People

The **People** tab holds the project's who's who: the people and organizations in the documents, listed separately,
each by name. Each entry has the name the documents use most, what the documents say they are (their **role**, such as
"Chief Executive, Acme Corp"), the **other names** the documents use for them ("Ms. Diaz", "A. Diaz", an email
address), and the passages that name them, checked word for word like a finding's quotes.

The assistant builds the who's who and you confirm or reject each entry; you can add entries of your own. Two more
things are done here:

- **Matching names by hand.** A name the chronology or the email uses that no entry has can be made another name of
  someone already listed (see [Matching names by hand](#matching-names-by-hand)).
- **[Who wrote to whom](#who-wrote-to-whom)**, chosen at the left of the row of filters at the top of the tab, counts
  who wrote to whom in the project's email and WhatsApp chats.

That row, with **Who's who** and **Who wrote to whom**, the filter and **Add someone**, stays at the top while the list
scrolls, and the words in the filter stay when you switch between the two views. The line under it counts the people
and organizations listed and links to the names the chronology uses that are not listed yet ("401 names from the
chronology to add").

![Who's who: each person with their role, other names and quote, and beside them the facts of the chronology that name them](../screens/people.png)

Beside each entry are the facts in the [chronology](06-chronology.md) that name them by any of their names, in date
order: how many, the span they cover, the first few (**Show all** lists the rest), the documents those facts quote and
the issues they bear on. Click a fact to open it in the chronology, or **Open in the chronology** to see the
chronology filtered to that person.

## Building the who's who

Ask the assistant, for example "Build a who's who of these documents", or press **Ask the assistant
to build one** on the empty tab. While an assistant is already at work in one of the project's sessions, the empty
tab says so and offers **Go to the session** instead, and the people it adds appear as it saves each step. Its
entries start as **proposed**. Every name it gives, the entry's own and each other
name, must appear in one of the passages it quotes; the app checks that as well as the quotes. It adds another name to
someone only when the documents make clear it is the same person; when that is only likely, it is told to ask you.

## Adding someone yourself

Press **Add someone**, give the name and say whether it is a person or an organization.
The role, other names, a note and quotes are optional. A note is your own remark, shown as **Reviewer's note**, not as
what the documents say. Press **Add to who's who** to save. An entry you write carries your name and starts as
confirmed.

**One name, one entry.** No two entries in a project share a name, whatever the capitals or spacing, because the
chronology could not tell them apart. A name another entry already has is refused, with the name of that entry. A
rejected entry's names can be used again.

## Matching names by hand

The documents rarely use one name for a person. When a name belongs to someone the who's who already lists, you can
make it another name of that person. This is done in two places, each with its own button:

- for a name the chronology uses, under **Names the chronology uses that are not listed yet**, described here: choose
  **Same as…** and press **Merge**;
- for a person or address the emails name, under [Not in the who's who](#not-in-the-whos-who) in **Who wrote to
  whom**: choose **Same as…** and press **Match**.

Either way the name becomes one of that person's other names, and you can take it off again by editing the entry.

**Names the chronology uses that are not listed yet** are gathered at the end of the tab, each with how many facts use
it; the line under the filters links there. The words typed in the filter narrow these names too, and the heading then
says how many of them match ("4 of 401"). For each one, you say who it is:

- **Add** starts a new entry with that name.
- **Same as…** matches the name to someone already listed, which is how "T. Becker" and "Tom Becker" become one
  person. Choose who it is: the row then says what will happen, and **Add** gives way to **Merge** and **Cancel**.
  Nothing changes until you press **Merge**, which makes the name another name of the person you chose, so its facts
  become theirs. Merging counts as a change to that entry: if someone else's entry was confirmed, the row says it will
  go back to proposed, for someone to confirm as it then reads.

You stay where you are, so you can work down the list. Where the row was, a line says what was merged and how many
facts joined. **See them** takes you to that person with those facts marked; **Undo** takes the name back off and
returns it to the list. The line stays until your next merge. To take back an older merge, edit that entry and remove
the name from its other names.

In the chronology, a person in the who's who is found by any of their names: choosing **Ana Diaz** in the person
menu, or clicking a name that says "Ms. Diaz", shows every fact that names her either way.

## Checking and changing an entry

Each entry's buttons, and who recorded it, are under its name. They work as for a
fact: **Confirm**, **Reject** and **Reopen**, and **Edit** for the name, kind, role, other names and note, while the
quotes stay as checked. A change to someone else's entry puts it back to proposed, for someone to confirm as it now reads,
unless only the note changed; one you wrote stays confirmed in your name. Type in the search box to find someone by
name, role, other names or note, or open **Filters** to show only people, only organizations, or entries of one
status.

## What the assistant corrects itself

As with a fact in the chronology, the assistant can correct an entry it
proposed while it is still proposed and untouched by a person: the name, the kind, the role, the other names and the
quotes, each new quote checked and every name still found in one of them. It can also withdraw an entry that should
not be there, which sets it aside as rejected, not deleted. Its reason shows on the entry ("Amended by the assistant
… : …"), and the audit log keeps what the entry said before. It cannot change or withdraw an entry a person wrote,
confirmed, rejected or changed. See [chapter 6](06-chronology.md#when-the-assistant-corrects-its-own-facts).

## Who wrote to whom

**Who wrote to whom**, at the left of the row of filters on the People tab, shows who wrote to whom, how often and when, in the email and
the WhatsApp chats the project has read. You can read it by people or by conversation, open any pair or conversation
to list its messages, and match the people it names to the who's who by hand.

It has three parts: [By people](#by-people), [Not in the who's who](#not-in-the-whos-who) and
[By conversation](#by-conversation). To narrow any of the lists, filter by a name, an address or a subject.

### What is counted

- **Email.** It counts every message in the project's email files and mailboxes (Outlook data files included) and
  their attachments, every earlier message they quote or forward, and every message of an email thread printed to PDF
  (see [chapter 14](14-file-types.md#email)).
- **WhatsApp chats.** It counts the WhatsApp chats the project has read too (see
  [chapter 14](14-file-types.md#whatsapp-chat-exports)). The rules for a chat are gathered under
  [How a WhatsApp chat is counted](#how-a-whatsapp-chat-is-counted).

Nothing is downloaded or read again for it; a document the project has not read yet is not counted.

The same message is often found in several places: in its own email file, quoted in a reply, in a mailbox, printed in a
PDF. It is counted once, and listed with each place it was found, the email's own copy first; each opens the document
there. A message found only quoted in another is counted as that email gives it, which its sender could have edited.

Dates are read as each email writes them, in English and the main European languages. A date written only in numbers
that could be day first or month first (03/04/2023) is not read, and the message is listed with the date as written.

### How a WhatsApp chat is counted

- Who a message was sent to: each message someone sent in a chat is counted as sent to everyone else who wrote in
  that chat (in a group, all the others), never as copied (Cc). WhatsApp's own lines are no one's. Someone in the chat
  who never wrote in it is not counted as a recipient, since the export does not name them.
- Who the people are: a chat gives no addresses. Its people are named as the exporting phone saved them, or by phone
  number, and a phone number among someone's other names finds them however it is spaced ("+1 555-123-4567" is
  "+1 (555) 123 4567").
- Conversations: a chat is one conversation, named for whom it is with when the name of its file or archive says
  ("WhatsApp chat: Ana Diaz"), otherwise for who wrote in it.
- Counted once: a chat exported twice is counted once, message by message, as an email found in several places is,
  while two messages alike in one chat (the same "ok" twice in a minute) stay two.
- Dates: a chat's dates are read in the order the chat itself shows, or kept as written when it does not show one.

### By people

**By people** lists each sender and each person they wrote to, the busiest first: how many messages, how many of
them with the person only copied (Cc), the dates of the first and last, and a line marking when each was written. A
person in the who's who is shown by their who's-who name, with a check mark, found by their name or by an email
address among their other names; anyone else is shown as their name and address. Open a pair to list its messages.

### Not in the who's who

**Not in the who's who**, above the pairs, counts the people and addresses the emails name that no entry has. Open
it to list them, those in the most messages first, and say who each one is:

- **Same as…** chooses someone already listed. The row then says what the match will do, and **Match** makes it:
  the address (or the name, where the emails give no address) becomes one of that person's other names, and their
  messages are shown under the who's-who name from then on. A line says what was matched, with **Undo**.
- **Add** makes a new entry by the name the emails give, with the address among its other names.

A match is a change to the who's-who entry like any other: it is logged, shared with the team, and an entry
someone else confirmed goes back to proposed, as the row says before you match. To take a match off later, edit the
person on **Who's who** and remove the address from their other names. The filter narrows this list too.

### By conversation

**By conversation** groups the messages by subject, without "Re:", "Fwd:" and their translations, the latest first,
with the people in each. Open one to list its messages in date order.
