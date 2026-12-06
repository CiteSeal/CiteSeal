# 11. Automated checks

The **Automated checks** tab reads every file in the project's folders and checks them against each other, on this
computer, without sending anything to a model. It finds copies, versions of one document, values that appear in more
than one file, and single files worth a second look. Press **Download and check all files** (**Read and check all files**
when every folder of the project is on this computer; **Check again** once there are results). For each file that is
new, or has changed since it was last read, the check:

1. **downloads it** from Dropbox or OneDrive, a piece at a time, so the download never fills this computer's
   memory; a file in a folder on this computer is read where it is, and nothing in the folder is changed;
2. **fingerprints it and records it as evidence**, as when the assistant opens a document, with the access in the
   audit log. The log names **The app** as the one who read it, for the person who ran the check or added the folder,
   for example: "The app opened “51-Affidavit.pdf” for Rey Rodrigues (to check it against the other files) on
   reys-laptop.local." The person is not recorded as having opened a file they never opened;
3. **reads its text** (by OCR for a scan) into the search index, so every word of it can be searched (see
   [Searching every document](03-files.md#searching-every-document)).

Then it **compares every document on record** with the others, as described below.

A later check reads only what is new or changed: a file already read at the version its folder holds now is not read
or downloaded again, and the app keeps what the comparison worked out from each document. The downloaded copy is removed
from this computer once read, unless **Keep a sealed copy of every document opened** (Settings › Cloud storage, see [No
copies are kept, unless you ask](12-audit-evidence-and-export.md#no-copies-are-kept-unless-you-ask)) is on. One check
takes on up to 5,000 files.

While it runs, the tab says what it is doing ("Reading the files in the project's folders", "Downloading and reading
the files in the project's folders", then "Comparing 117 documents against each other") and how many of the total are
done, for example "53 of 117 files". Below that is one mark for each file: filled once it is read, outlined for the
file being read now (named beside **reading now**), and gray for those still to read; a key under the marks says so.
While the documents are compared the marks stand for documents, filled as each is checked. The check keeps running if
you go to another tab, and its progress is there when you come back. The first check of a large project takes a while,
since every file is read, and downloaded first from cloud storage.

When the check ends, the line at the top says how many documents were compared and how many files were read in that
check. Under it the tab lists, with the reason, every file that could not be read (an unknown format, larger than the
200 MB limit, saved with a [password to open](14-file-types.md#documents-saved-with-a-password-to-open) that has not
been given) and every folder this computer could not reach.

A spreadsheet (.xlsx, .xls or .ods), a Word 97–2003 document (.doc) or an email (.msg, .mbox) listed there by an
earlier version of the app, which could not read it, is read at the next check; so is an .eml, which it read as the
raw message.

The latest results are kept with the project, so they are still there when you reopen the app. In a project shared
through a workspace server, they go to your teammates too, encrypted like the rest of the project: they see the
latest check, whoever ran it, with that person's name beside the date.

**A check runs by itself when you add a folder,** but only reads folders on this computer: for a Dropbox or OneDrive
folder nothing is downloaded until you press the button. Open the Automated checks tab to watch it.

Under the date of the check, at the top of the tab, are four counts; click one to jump to its list. Each list's
title stays at the top while you scroll through it.

- **Copies** counts the entries listed under **Copies**.
- **Versions** counts the entries listed under **Versions of one another**.
- **Shared values** counts the values listed under **In more than one file**.
- **Worth a second look** counts the points listed under **Worth a second look**.

Long lists show their first entries and a **Show all** button. The lists, strongest signs first:

- **Copies:** the same bytes under different names or paths, and different files holding the same words (a PDF and the
  Word file it was printed from, for example), ignoring spacing, capitals and quote styles.
- **Versions of one another:** files sharing most of their wording, such as drafts and redlines, oldest first where the
  file records a date, each with how alike it is to its closest version. Ask the assistant to compare two of them to see
  what changed. A plain-text file that is someone else's reading of another file, such as an OCR text of a scan kept
  beside it under the same name, is not listed here: it is a copy of that document, not a version of it, and is shown
  as its text copy on the Files tab (see [chapter 3](03-files.md#text-copies-in-your-folders)), which takes two readings
  of one scan for a copy even when they share fewer runs of words than this list asks for.
- **In more than one file:** values found in two or more files: numbers next to a label such as "Invoice No.", "PO",
  "Case No." or "Account", IBANs, sums of 1,000 or more, and email addresses. Open one to see the words around it in
  each file, and click a file to open it at that page. Values found in almost every file, such as a letterhead's
  address, are listed last.
- **Worth a second look:** points about single files. These are what the assistant's metadata inspection reports (an
  editing tool as the producer, incremental saves, tracked changes, a renamed file type), plus a date written in the
  text that is later than the file's recorded creation date, a file modified before it was created, and versions of one
  document made with different software.

Only dates that cannot be misread (2024-06-15, June 15, 2024, 15 June 2024) are compared; 06/07/2024 is left out
because it could be day first or month first. Each result is a lead to read and confirm, not a finding. The assistant
can run the same comparison over the documents on record (**Cross-checked files** in a session), and is told to start
there when a review covers many files; it does not download the folders itself.
