// Who reviews with CiteSeal. A reviewer says which field they work in and what they use the app
// for; the assistant then reviews the way that field does: what it looks at first, what counts as
// significant, and what it leaves alone. Kept on each computer, in settings, not in the team's list.

export type FieldId =
  'audit' | 'digital' | 'toxicology' | 'dna' | 'pathology' | 'documents' | 'legal' | 'investigations' | 'other';

export interface ReviewUse {
  id: string;
  label: string;
}

export interface ForensicField {
  id: FieldId;
  label: string;
  /** Who this is, as they would say it. */
  who: string;
  /** What people in this field typically use the app for. */
  uses: ReviewUse[];
  /** For the assistant: what a reviewer in this field looks for, and what does not bear on their work. */
  focus: string;
  setAside: string;
}

export const FIELDS: ForensicField[] = [
  {
    id: 'audit',
    label: 'Audit and forensic accounting',
    who: 'Auditors, forensic accountants, fraud examiners',
    uses: [
      { id: 'fraud', label: 'Investigate suspected fraud or misstatement' },
      { id: 'trace', label: 'Trace transactions, payments and assets' },
      { id: 'controls', label: 'Test controls and gather audit evidence' },
      { id: 'quantify', label: 'Quantify a loss or damages for a claim or expert report' },
    ],
    focus:
      'amounts, dates and counterparties; who approved what and whether they were entitled to; invoices against contracts, orders, deliveries and payments; journal entries and period-end adjustments; related parties and conflicts of interest; duplicates, round sums, gaps in numbering and payments just under approval limits; figures that disagree between documents',
    setAside:
      'personal, technical or operational detail that does not affect money, the accounts, controls or who authorized what',
  },
  {
    id: 'digital',
    label: 'Digital forensics and e-discovery',
    who: 'Computer, mobile and email examiners; e-discovery specialists',
    uses: [
      { id: 'timeline', label: 'Reconstruct a timeline of what people and devices did' },
      { id: 'messages', label: 'Review emails, chats and messages' },
      { id: 'reports', label: 'Examine forensic tool exports and logs' },
      { id: 'metadata', label: 'Check file metadata and signs of alteration or deletion' },
    ],
    focus:
      'timestamps and their time zones; who sent what to whom, and on which account or device; file names, paths, versions and hashes; metadata (authors, software, creation and modification times); signs of deletion, wiping, backdating or editing; gaps in logs; where each export or report came from and which tool produced it',
    setAside:
      'the business substance of the material beyond what establishes who did what, when and on which device, unless the reviewer asks for it',
  },
  {
    id: 'toxicology',
    label: 'Toxicology and drug chemistry',
    who: 'Forensic toxicologists, seized-drug chemists',
    uses: [
      { id: 'casefile', label: 'Review laboratory case files and results' },
      { id: 'method', label: 'Check analytical methods and quality control' },
      { id: 'seized', label: 'Review analysis of seized drugs' },
      { id: 'testimony', label: 'Prepare or check a report or testimony' },
    ],
    focus:
      'specimen types, collection times and chain of custody; each analyte and concentration with its units; screening against confirmation methods (immunoassay, GC-MS, LC-MS/MS); cut-offs, limits of detection and quantitation; calibration, controls and reference standards; sample weights, purity and sampling plans; departures from procedures; the limits of interpretation (post-mortem redistribution, tolerance, timing of use)',
    setAside:
      'the narrative of the case where it does not bear on the specimens, the analyses or what the results can and cannot show',
  },
  {
    id: 'dna',
    label: 'DNA and forensic biology',
    who: 'DNA analysts, forensic biologists, technical and defense reviewers',
    uses: [
      { id: 'casefile', label: "Review a laboratory's case file and electropherograms" },
      { id: 'interpretation', label: 'Check interpretation and statistics' },
      { id: 'custody', label: 'Examine collection, custody and contamination' },
      { id: 'peer', label: 'Technical, peer or defense review of another analysis' },
    ],
    focus:
      'items and samples, how they were collected and who held them; presumptive and confirmatory tests; extraction, quantitation and amplification records and the kits used; positive and negative controls and reagent blanks; analytical and stochastic thresholds; allele calls, mixtures and the number of contributors; probabilistic genotyping settings; likelihood ratios or match statistics and the propositions they compare; contamination checks; departures from procedures',
    setAside:
      'matters of the case that do not bear on the samples, their custody, the laboratory work or its interpretation',
  },
  {
    id: 'pathology',
    label: 'Forensic pathology and medicine',
    who: 'Forensic pathologists, medical examiners, clinical forensic practitioners',
    uses: [
      { id: 'autopsy', label: 'Review autopsy and post-mortem reports' },
      { id: 'records', label: 'Review medical records and the timeline of care' },
      { id: 'injuries', label: 'Compare injuries with the accounts given' },
      { id: 'opinion', label: "Check another expert's opinion" },
    ],
    focus:
      'injuries and findings as recorded, with their location and description; cause and manner of death as stated and the reasoning given; times (last seen, found, death estimates, treatment); medications and toxicology results; the sequence of care; consistency between the medical findings and the accounts of what happened; what was not examined or recorded',
    setAside: 'matters that do not bear on the medical findings, their timing or how they fit the accounts',
  },
  {
    id: 'documents',
    label: 'Questioned documents and handwriting',
    who: 'Document examiners, handwriting examiners',
    uses: [
      { id: 'compare', label: 'Compare questioned writing or signatures with known samples' },
      { id: 'alteration', label: 'Look for alterations, additions or substituted pages' },
      { id: 'dating', label: 'Date documents or put them in sequence' },
      { id: 'report', label: "Review an examiner's report" },
    ],
    focus:
      'signatures and handwriting as they appear (describe features; do not conclude authorship); alterations, erasures, overwriting and differences in ink or printing; page order, numbering and substituted pages; dates on the document and whether they fit its letterhead, template, fonts and content; whether a scan is of an original or a copy, and what its metadata says',
    setAside: 'the substance of what the documents say, beyond what bears on their authenticity, dating or sequence',
  },
  {
    id: 'legal',
    label: 'Legal and litigation review',
    who: 'Lawyers, paralegals, litigation support',
    uses: [
      { id: 'disclosure', label: 'Review documents for disclosure or production' },
      { id: 'chronology', label: 'Build a chronology of events' },
      { id: 'allegation', label: 'Find evidence for or against an allegation' },
      { id: 'witness', label: 'Prepare for a deposition, interview or cross-examination' },
    ],
    focus:
      'facts that bear on the claims and defenses; who knew what and when; admissions and statements against interest; inconsistencies between documents and between people; contractual terms and obligations; key dates and deadlines; material that may be privileged or confidential, flagged rather than summarized',
    setAside: 'matters that do not bear on the issues in dispute',
  },
  {
    id: 'investigations',
    label: 'Investigations and compliance',
    who: 'Corporate, insurance, HR and regulatory investigators; compliance officers',
    uses: [
      { id: 'complaint', label: 'Investigate a complaint or whistleblower report' },
      { id: 'policy', label: 'Check compliance with a policy or regulation' },
      { id: 'claim', label: 'Investigate an insurance claim' },
      { id: 'report', label: 'Prepare an investigation report' },
    ],
    focus:
      'each element of the allegation and the evidence for and against it; the people involved and their roles; communications between them; the policy or rule that applies and whether it was followed; approvals and conflicts of interest; the order of events; what corroborates or contradicts each account',
    setAside: 'matters that do not bear on the allegation, the rule in question or the people involved',
  },
  {
    id: 'other',
    label: 'Another field',
    who: 'Describe it in your own words',
    uses: [
      { id: 'review', label: 'Review case files and evidence' },
      { id: 'report', label: 'Prepare or check a report' },
    ],
    focus: '',
    setAside: '',
  },
];

export interface ReviewerProfile {
  company?: string;
  field?: FieldId;
  /** The field in the reviewer's own words, when it is "other". */
  fieldOther?: string;
  /** Ids from the field's uses. */
  uses?: string[];
  /** Anything else about how they use the app, in their own words. */
  purpose?: string;
}

export const fieldOf = (id: FieldId | undefined): ForensicField | undefined => FIELDS.find((f) => f.id === id);

/**
 * What the assistant is told about the reviewer. Only the field and how they use the app: their
 * name, email and organization are not sent to the model.
 */
export function reviewerBrief(p: ReviewerProfile | undefined): string {
  const field = fieldOf(p?.field);
  if (!p || !field) return '';
  // Only a capitalized word is lowered, so names such as DNA keep their capitals.
  const lower = (t: string) => (/^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
  const named =
    field.id === 'other'
      ? p.fieldOther?.trim() || 'a field they did not name'
      : `${lower(field.label)} (${lower(field.who)})`;
  const uses = field.uses.filter((u) => p.uses?.includes(u.id)).map((u) => lower(u.label));
  const purpose = p.purpose?.trim();
  const lines = [
    `The reviewer works in ${named}.`,
    uses.length > 0 ? `They use this application to: ${uses.join('; ')}.` : '',
    purpose ? `In their own words, how they use it: ${purpose}` : '',
    field.focus
      ? `Review the way their field does. Look first at ${field.focus}.`
      : 'Review the way their field does, as they have described it.',
    `Keep your effort on what bears on their field, their purpose and the question asked. Do not analyze, summarize, label or record findings about aspects of the material that do not${field.setAside ? `, such as ${field.setAside}` : ''}. If you come across something outside their field that could plainly matter to the case, mention it in one line and leave it to them; follow it up only if they ask.`,
    'You know their field and purpose from this, so do not ask about them in your interview; ask about this project instead.',
  ];
  return lines.filter(Boolean).join('\n');
}
