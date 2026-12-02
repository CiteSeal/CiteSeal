import { memo, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { cueAt, type SpeechCue, speechCues, speechRows, type SpeechRow } from '../../shared/speechLines';
import type { ViewedDocument } from '../../shared/types';
import { api } from './api';
import { locate, type Mark } from './ViewerPages';

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const NO_MARKS: Mark[] = [];

/**
 * The speech transcript of the recording on screen, read beside it: its text as stored, its lines
 * with their times, and those lines as subtitles. Read again whenever the recording is, so findings
 * and facts that quote it stay current. Null when there is none, or it cannot be read here.
 */
export function useSpeechTranscript(projectId: string, doc: ViewedDocument | null) {
  const [speech, setSpeech] = useState<ViewedDocument | null>(null);
  const id = doc?.media ? doc.speechId : undefined;
  useEffect(() => {
    if (!id) {
      setSpeech(null);
      return;
    }
    let canceled = false;
    setSpeech((s) => (s?.record.id === id ? s : null));
    void api.viewDocument(projectId, id).then(
      (v) => {
        if (!canceled) setSpeech(v.record.id === id && v.kind === 'text' ? v : null);
      },
      (err: unknown) => {
        // A transcript made on another computer is not kept on this one: the recording is shown without it.
        console.warn('[speech transcript] could not be read', err);
        if (!canceled) setSpeech(null);
      },
    );
    return () => {
      canceled = true;
    };
  }, [projectId, id, doc]);

  // The same text read again gives the same lines, so the pane and the subtitles are not rebuilt.
  const text = speech?.sections?.join('\u0000');
  const rows = useMemo(() => (text === undefined ? null : text.split('\u0000').map(speechRows)), [text]);
  const cues = useMemo(() => (rows ? speechCues(rows) : null), [rows]);
  return { speech, rows, cues };
}

const cueText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The transcript's lines shown over the video as subtitles, each at its time. They can be turned
 * off, here or from the player's own menu, and the choice is remembered on this computer.
 */
export function useSubtitles(video: RefObject<HTMLVideoElement | null>, cues: SpeechCue[] | null, media: unknown) {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem('citeseal:subtitles') !== 'off';
    } catch {
      return true;
    }
  });
  // A track cannot be taken off a player once added, so each player gets one and its lines are replaced.
  const made = useRef<{ el: HTMLVideoElement; track: TextTrack } | null>(null);
  const wanted = useRef(on);
  wanted.current = on;
  useEffect(() => {
    const el = video.current;
    if (!el || !cues) return;
    if (made.current?.el !== el) made.current = { el, track: el.addTextTrack('subtitles', 'Speech transcript') };
    const { track } = made.current;
    // Its lines can only be changed while it is not disabled.
    track.mode = 'hidden';
    for (const old of Array.from(track.cues ?? [])) track.removeCue(old);
    // Ended a moment early, so a line is gone before the next one, starting on the same second, is shown.
    for (const c of cues) if (c.until > c.start) track.addCue(new VTTCue(c.start, c.until - 0.05, cueText(c.text)));
    track.mode = wanted.current ? 'showing' : 'hidden';
    // Turned on or off from the player's own menu.
    const onChange = () => setOn(track.mode === 'showing');
    el.textTracks.addEventListener('change', onChange);
    return () => el.textTracks.removeEventListener('change', onChange);
  }, [video, cues, media]);
  useEffect(() => {
    if (made.current && made.current.el === video.current) made.current.track.mode = on ? 'showing' : 'hidden';
    try {
      localStorage.setItem('citeseal:subtitles', on ? 'on' : 'off');
    } catch {
      /* not remembered */
    }
  }, [video, on]);
  return { subtitles: on, setSubtitles: setOn };
}

/** Bring a line of the transcript into view in its pane: the one in that section that starts at that second. */
export function showSpeechLine(pane: HTMLElement | null, page: number, start: number) {
  const line = pane?.querySelector<HTMLElement>(`[data-page="${page}"] [data-start="${start}"]`);
  if (!pane || !line) return;
  const top = line.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
  pane.scrollTo({ top: Math.max(0, top - pane.clientHeight / 3), behavior: still() ? 'auto' : 'smooth' });
}

interface Handlers {
  onSeek(seconds: number): void;
  onPick(id: string): void;
  onSelect(page: number, quote: string, at: { x: number; y: number }): void;
}

/**
 * The transcript beside its recording. The line being said is marked and kept in view; choosing a
 * line plays from it; selecting words highlights or quotes them against the transcript, as on its own page.
 */
export function SpeechPane(
  props: {
    pane: RefObject<HTMLDivElement | null>;
    name: string;
    rows: SpeechRow[][];
    marks: Map<number, Mark[]>;
    active: string | null;
    /** Where the player is, in seconds. */
    now: number;
    readOnly: boolean;
    onScroll(): void;
    /** Open the transcript as a document of its own. */
    onOpen(): void;
  } & Handlers,
) {
  const { pane, rows } = props;
  // The sections are redrawn only when their own line or marks change, so they are given handlers that stay the same.
  const latest = useRef<Handlers>(props);
  latest.current = props;
  const handlers = useMemo<Handlers>(
    () => ({
      onSeek: (s) => latest.current.onSeek(s),
      onPick: (id) => latest.current.onPick(id),
      onSelect: (page, quote, at) => latest.current.onSelect(page, quote, at),
    }),
    [],
  );

  /** The timed lines in order, each with where it is drawn. */
  const timed = useMemo(
    () =>
      rows
        .flatMap((section, i) => section.map((row, j) => ({ row, i, j })))
        .filter((x) => x.row.start !== undefined)
        .sort((a, b) => a.row.start! - b.row.start!),
    [rows],
  );
  const second = Math.floor(props.now);
  const current = useMemo(() => {
    const at = cueAt(
      timed.map((x) => ({ start: x.row.start!, until: 0, text: '' })),
      second,
    );
    return at < 0 ? null : timed[at];
  }, [timed, second]);
  /** The one line Tab stops on; the arrow keys go from line to line. */
  const stop = current ?? timed[0] ?? null;

  // The line being said is kept in view, unless the reader is selecting words or has just moved the pane themselves.
  const touched = useRef(0);
  const touch = () => {
    touched.current = Date.now();
  };
  const key = current ? `${current.i}:${current.j}` : '';
  useEffect(() => {
    const box = pane.current;
    if (!box || !current || Date.now() - touched.current < 4000) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && box.contains(sel.anchorNode)) return;
    const line = box.querySelector<HTMLElement>('.spoken-line.current');
    if (!line) return;
    const [l, b] = [line.getBoundingClientRect(), box.getBoundingClientRect()];
    if (l.top >= b.top + 8 && l.bottom <= b.bottom - b.height / 4) return;
    box.scrollTo({
      top: Math.max(0, l.top - b.top + box.scrollTop - b.height / 3),
      behavior: still() ? 'auto' : 'smooth',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const line = e.target instanceof HTMLElement && e.target.matches('.spoken-line.timed') ? e.target : null;
    if (!line) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      props.onSeek(Number(line.dataset.start));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      touch();
      const all = [...(pane.current?.querySelectorAll<HTMLElement>('.spoken-line.timed') ?? [])];
      all[all.indexOf(line) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  };

  return (
    <section className="spoken-pane" aria-label="Speech transcript">
      <div className="spoken-pane-head">
        <div>
          <h2>Speech transcript</h2>
          <span className="muted small">
            {timed.length === 0
              ? 'No speech was recognized in this recording.'
              : props.readOnly
                ? 'Written by a speech recognizer, which can mishear. Choose a line to play from it.'
                : 'Written by a speech recognizer, which can mishear. Choose a line to play from it; select words to highlight or quote them.'}
          </span>
        </div>
        <button className="small" title={`Open ${props.name} as a document of its own`} onClick={props.onOpen}>
          Open the transcript
        </button>
      </div>
      <div
        className="spoken-lines"
        ref={pane}
        onScroll={props.onScroll}
        onWheel={touch}
        onPointerDown={touch}
        onKeyDown={onKeyDown}
      >
        {rows.map((section, i) => (
          <SpeechSection
            key={i}
            n={i + 1}
            rows={section}
            marks={props.marks.get(i + 1) ?? NO_MARKS}
            active={props.active}
            current={current?.i === i ? current.j : -1}
            stop={stop?.i === i ? stop.j : -1}
            {...handlers}
          />
        ))}
      </div>
    </section>
  );
}

/** One stored section of the transcript, line by line, with what is marked on it. */
const SpeechSection = memo(function SpeechSection(
  props: {
    n: number;
    rows: SpeechRow[];
    marks: Mark[];
    active: string | null;
    /** Which of its lines is being said, or -1. */
    current: number;
    /** Which of its lines Tab stops on, or -1. */
    stop: number;
  } & Handlers,
) {
  const body = useRef<HTMLDivElement>(null);
  const [rects, setRects] = useState<{ mark: Mark; rect: DOMRect }[]>([]);
  // The lines reflow with the pane's width, so the marks are found again whenever its size changes.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const place = () =>
      setRects(
        props.marks.flatMap((mark) => (mark.quote ? locate(el, mark.quote).map((rect) => ({ mark, rect })) : [])),
      );
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => watch.disconnect();
  }, [props.marks, props.rows]);

  const onMouseUp = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !body.current) return;
    const quote = sel.toString().trim();
    if (!quote || !body.current.contains(sel.anchorNode) || !body.current.contains(sel.focusNode)) return;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    props.onSelect(props.n, quote, { x: r.left + r.width / 2, y: r.top });
  };
  const onClick = (e: React.MouseEvent) => {
    if (!window.getSelection()?.isCollapsed || !body.current) return;
    const o = body.current.getBoundingClientRect();
    const [x, y] = [e.clientX - o.left, e.clientY - o.top];
    // A click on marked words chooses the mark, which plays from its line; anywhere else on a line plays from it.
    const hit = rects.find(({ rect }) => x >= rect.x && x <= rect.right && y >= rect.y && y <= rect.bottom);
    if (hit) return props.onPick(hit.mark.id);
    const line = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('.spoken-line.timed') : null;
    if (line) props.onSeek(Number(line.dataset.start));
  };
  return (
    <div className="spoken-section" data-page={props.n} onMouseUp={onMouseUp} onClick={onClick}>
      <div className="marks" aria-hidden="true">
        {rects.map(({ mark, rect }, i) => (
          <span
            key={`${mark.id}-${i}`}
            className={`mark mark-${mark.kind}${props.active === mark.id ? ' active' : ''}`}
            style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
          />
        ))}
      </div>
      <div ref={body} className="spoken-body">
        {props.rows.map((row, j) =>
          row.start === undefined ? (
            <div key={j} className="spoken-line">
              {row.text}
            </div>
          ) : (
            <div
              key={j}
              className={`spoken-line timed${j === props.current ? ' current' : ''}`}
              data-start={row.start}
              role="button"
              tabIndex={j === props.stop ? 0 : -1}
              aria-current={j === props.current ? 'true' : undefined}
            >
              <span className="spoken-stamp">{row.text.slice(0, row.stamp)}</span>
              {row.text.slice(row.stamp)}
            </div>
          ),
        )}
      </div>
    </div>
  );
});
