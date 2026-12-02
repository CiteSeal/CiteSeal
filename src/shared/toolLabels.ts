import { ASK_TOOL, HELPER_ASK_TOOL } from './types';

/** What each of the assistant's tools is called on screen and in the exported report. */
export const TOOL_LABEL: Record<string, string> = {
  [ASK_TOOL]: 'Asked you',
  [HELPER_ASK_TOOL]: 'Asked for guidance',
  list_sources: 'Listed sources',
  list_folder: 'Listed folder',
  search_files: 'Searched files',
  open_document: 'Opened document',
  read_pages: 'Read pages',
  search_document: 'Searched document',
  record_finding: 'Recorded finding',
  list_findings: 'Listed findings',
  list_evidence: 'Listed evidence',
  cross_check_files: 'Cross-checked files',
  inspect_metadata: 'Inspected metadata',
  compare_documents: 'Compared documents',
  extract_facts: 'Extracted dates and amounts',
  view_image: 'Looked at picture',
  transcribe_document: 'Made a formatted transcript',
  transcribe_speech: 'Wrote out the speech',
  video_overview: 'Looked through video',
  search_project: 'Searched all documents',
  search_conversation: 'Looked back in this session',
  highlight_passage: 'Highlighted a passage',
  freeze_document: 'Froze a copy',
  save_document: 'Saved a document',
  label_files: 'Labeled files',
  link_files: 'Linked files',
  list_file_labels: 'Listed file labels',
  read_finding: 'Read a finding',
  list_highlights: 'Read highlights and comments',
  reply_in_thread: 'Replied in a thread',
  add_to_chronology: 'Added to the chronology',
  list_chronology: 'Read the chronology',
  add_person: "Added to who's who",
  add_person_names: 'Added other names',
  list_people: "Read who's who",
  delegate_task: 'Delegated a task',
};

/**
 * Each tool as the reviewer knows it, for use in a sentence. The assistant is told to use these
 * words; anything that still names a tool is shown with them instead.
 */
export const TOOL_PLAIN: Record<string, string> = {
  [ASK_TOOL]: 'questions for you',
  [HELPER_ASK_TOOL]: "a helper's question",
  list_sources: 'the list of folders',
  list_folder: 'the folder listing',
  search_files: 'a file search',
  open_document: 'opening the document',
  read_pages: 'reading the pages',
  search_document: 'a search of the document',
  record_finding: 'findings',
  list_findings: 'the list of findings',
  list_evidence: 'the evidence records',
  cross_check_files: 'the cross-checks of all files',
  inspect_metadata: "the file's metadata",
  compare_documents: 'a comparison of the documents',
  extract_facts: 'the dates and amounts found',
  view_image: 'looking at the picture',
  transcribe_document: 'a formatted transcript',
  transcribe_speech: 'a speech transcript',
  video_overview: 'an overview of the video',
  search_project: 'a search of all the documents',
  search_conversation: 'looking back in this session',
  highlight_passage: 'highlights',
  freeze_document: 'a frozen copy',
  save_document: 'a saved document',
  label_files: 'file labels',
  link_files: 'links between files',
  list_file_labels: 'the file labels',
  read_finding: 'reading a finding',
  list_highlights: 'the highlights and comments',
  reply_in_thread: 'a reply in a thread',
  add_to_chronology: 'entries in the chronology',
  list_chronology: 'the chronology',
  add_person: "entries in who's who",
  add_person_names: "other names in who's who",
  list_people: "who's who",
  delegate_task: 'a task handed to a helper',
};

const TOOL_NAME = new RegExp(`\`?\\b(${Object.keys(TOOL_PLAIN).join('|')})\\b(\\(\\))?\`?`, 'g');

/** Text for the reviewer with any tool name replaced by what the app calls it. */
export const plainTools = (text: string): string => text.replace(TOOL_NAME, (_m, name: string) => TOOL_PLAIN[name]);
