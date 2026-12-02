/**
 * Reading a speech transcript back: the times at the start of its lines are what tie its words to
 * moments in the recording. The transcript's text stays as stored; this only finds the lines and their times.
 */

/** One line of a stored speech transcript. Lines without times (its heading, blank lines) have no `start`. */
export interface SpeechRow {
  /** The line exactly as stored, times included. */
  text: string;
  /** Seconds from the start of the recording, to the second, as the line gives them. */
  start?: number;
  end?: number;
  /** How many characters at the start of `text` are its times, brackets included. */
  stamp?: number;
}

/** A line of speech and when it is shown as a subtitle. */
export interface SpeechCue {
  start: number;
  /** When it stops being shown: a second past its end, or sooner if the next line starts first. */
  until: number;
  text: string;
}

const LINE = /^(\[(\d+(?::\d\d){1,2}) - (\d+(?::\d\d){1,2})\])\s*(.*)$/;
const seconds = (clock: string) => clock.split(':').reduce((total, part) => total * 60 + Number(part), 0);
/** The same spacing rule quotes are matched under: none of it counts. */
const squash = (text: string) => text.normalize('NFKC').replace(/\s+/g, '');

/** The lines of one stored section of a speech transcript, in order. */
export function speechRows(section: string): SpeechRow[] {
  return section.split('\n').map((text) => {
    const m = LINE.exec(text);
    if (!m) return { text };
    const start = seconds(m[2]);
    return { text, start, end: Math.max(start, seconds(m[3])), stamp: m[1].length };
  });
}

/** Every timed line of a transcript as a subtitle, earliest first. */
export function speechCues(sections: SpeechRow[][]): SpeechCue[] {
  const timed = sections
    .flat()
    .filter((r) => r.start !== undefined && r.text.slice(r.stamp).trim() !== '')
    .sort((a, b) => a.start! - b.start!);
  return timed.map((r, i) => {
    const next = timed[i + 1]?.start;
    // Times are kept to the second, so a line is held a second past its end unless the next has begun.
    const held = r.end! + 1;
    const until = next !== undefined && next > r.start! ? Math.min(held, next) : held;
    return { start: r.start!, until, text: r.text.slice(r.stamp).trim() };
  });
}

/** The line being said at a moment: the last one to have started, or -1 before the first. */
export function cueAt(cues: SpeechCue[], now: number): number {
  let at = -1;
  for (let i = 0; i < cues.length && cues[i].start <= now; i++) at = i;
  return at;
}

/**
 * When the quoted words were said: from the start of the line the quote begins on to the end of the
 * line it finishes on. Null when the words are not in this section or sit only on lines without times.
 */
export function speechMoment(rows: SpeechRow[], quote: string): { start: number; end: number } | null {
  const wanted = squash(quote);
  if (!wanted) return null;
  // Each line's place in the section's text once spacing is removed.
  let flat = '';
  const spans = rows.map((row) => {
    const from = flat.length;
    flat += squash(row.text);
    return { row, from, to: flat.length };
  });
  const at = flat.indexOf(wanted);
  if (at < 0) return null;
  const touched = spans.filter((s) => s.to > at && s.from < at + wanted.length && s.row.start !== undefined);
  if (touched.length === 0) return null;
  return { start: touched[0].row.start!, end: touched.at(-1)!.row.end! };
}
