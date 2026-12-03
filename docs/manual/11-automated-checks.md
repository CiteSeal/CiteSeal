# 11. Automated checks

The **Automated checks** tab downloads every file in the project's folders and checks them against each other, on
this computer, with no model involved. Press **Download and check all files** (**Check again** once there are results). For each file that is new, or
has changed since it was last read, the check:

1. **downloads it** from Dropbox or OneDrive (a file in a folder on this computer is read where it is);
2. **fingerprints it and records it as evidence**, as when the assistant opens a document, so it is on record from then
   on, with the access in the audit log;
3. **reads its text** (by OCR where it is a scan) and keeps it in the search index, so every word of it can be
   searched (see [Searching every document](03-files.md#searching-every-document));
4. then **compares every document on record** with the others, as described below.

A file already read at the version its folder holds now is not downloaded again, and what the comparison worked out
from each document is kept in the app's database, so a later check only downloads and reads what is new or changed.
The downloaded copy is removed from this computer once read, unless **Keep a sealed copy** (Settings › Cloud storage)
is on. Up to 5,000 files are taken on in one check.

While it runs, the tab names the file being downloaded and how many of the total are done, then the documents being
compared. A check keeps running if you go to another tab, and the progress is there again when you come back. The
first check of a large project takes a while: every file is downloaded and read, by OCR where it is a scan. The line
at the top then says how many documents were compared and how many were downloaded in that check. Files that could not
be read (an unknown format, larger than the download limit) and folders this computer could not reach are listed under
it, with the reason; nothing is left out silently.

The latest results are kept with the project, so they are still there when you reopen the app. In a project shared
through a workspace server, the results go to your colleagues too, encrypted like the rest of the project's log: they
see the latest check, whoever ran it, with that person's name beside the date. Nothing is sent to a model: the checks
run on this computer.

**A check runs by itself when you add a folder,** but only reads folders on this computer: for a Dropbox or OneDrive
folder nothing is downloaded until you press the button. Open the Automated checks tab to watch it.

The results open with four counts, **Copies**, **Versions**, **Shared values** and **Worth a second look**; click one to
jump to its list. Long lists show their first entries and a **Show all** button. The lists are, strongest signs first:

- **Copies:** the same bytes under different names or paths, and different files holding the same words (a PDF and
  the Word file it was printed from, for example), ignoring spacing, capitals and quote styles.
- **Versions of one another:** files that share most of their wording, such as drafts and redlines, oldest first
  where the file records a date, each with how alike it is to its closest version. Ask the assistant to compare two
  of them to see what changed.
- **In more than one file:** numbers next to a label such as "Invoice No.", "PO", "Case No." or "Account", IBANs, sums of
  1,000 or more, and email addresses found in two or more files. Open one to see the words around it in each file, and
  click a file to open it at that page. Values found in almost every file, such as a letterhead's address, are listed last.
- **Worth a second look:** points about single files. These are the same observations **inspect metadata** makes
  (an editing tool as the producer, incremental saves, tracked changes, a renamed file type), plus a date written in
  the text that is later than the date the file records being created, a file modified before it was created, and
  versions of one document made with different software.

Only dates written in a way that cannot be misread (2024-06-15, June 15, 2024, 15 June 2024) are compared; 06/07/2024
is left out because it could be either day first or month first. Each result is a lead to read and confirm, not a
finding. The assistant can run the same comparison (**Cross-checked files** in a session) over the documents on record, and is
told to start there when a review covers many files; it does not download the folders itself.
