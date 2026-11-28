import { ASK_TOOL } from './types';

/** What each of the assistant's tools is called on screen and in the exported report. */
export const TOOL_LABEL: Record<string, string> = {
  [ASK_TOOL]: 'Asked you',
  list_sources: 'Listed sources',
  list_folder: 'Listed folder',
  search_files: 'Searched files',
  open_document: 'Opened document',
  read_pages: 'Read pages',
  search_document: 'Searched document',
  record_finding: 'Recorded finding',
  list_findings: 'Listed findings',
  list_evidence: 'Listed evidence',
  inspect_metadata: 'Inspected metadata',
  compare_documents: 'Compared documents',
  extract_facts: 'Extracted dates and amounts',
  view_image: 'Looked at picture',
  video_overview: 'Looked through video',
  search_project: 'Searched all documents',
  highlight_passage: 'Highlighted a passage',
  freeze_document: 'Froze a copy',
  label_files: 'Labelled files',
  link_files: 'Linked files',
  list_file_labels: 'Listed file labels',
};
