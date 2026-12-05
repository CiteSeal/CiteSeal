import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MENTION_REMOVAL } from '../../shared/mentionLinks';
import { MentionPlaces } from './ViewerPanel';
import type { FileLink, Project } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { Empty, useSort } from './ui';
import { MOD_KEY, type FilesProps, reveal, FileName } from './filesShared';

// The Files tab's graph: files as points, their links as lines, laid out by a small force simulation.
// A map of the links: it can be zoomed and moved about, files settle where their links pull them,
// and a file or a link can be dragged to where it reads best. Where things are put is remembered
// on this computer only; it is a way of looking, not part of the project's record.

interface GNode {
  key: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pinned: boolean;
}

interface MapView {
  k: number;
  x: number;
  y: number;
}

const IDEAL = 170;

const ZOOM = { min: 0.15, max: 3 };

const clampZoom = (k: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, k));

const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One step of the layout: linked files pull together, all files push apart. Returns how much moved. */
function tick(nodes: GNode[], pairs: (readonly [number, number])[], alpha: number, held: Set<number>): number {
  const n = nodes.length;
  const fx = new Float64Array(n);
  const fy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // Names are written under each file, so files need more room side by side than one above another.
      const dx = (nodes[i].x - nodes[j].x) * 0.62 || 0.01;
      const dy = nodes[i].y - nodes[j].y || 0.01;
      const d2 = Math.max(dx * dx + dy * dy, 60);
      const push = ((IDEAL * IDEAL) / d2 / Math.sqrt(d2)) * 3;
      fx[i] += dx * push;
      fy[i] += dy * push;
      fx[j] -= dx * push;
      fy[j] -= dy * push;
    }
  }
  for (const [i, j] of pairs) {
    const dx = nodes[j].x - nodes[i].x;
    const dy = nodes[j].y - nodes[i].y;
    const d = Math.hypot(dx, dy) || 1;
    const pull = ((d - IDEAL) / d) * 0.09;
    fx[i] += dx * pull;
    fy[i] += dy * pull;
    fx[j] -= dx * pull;
    fy[j] -= dy * pull;
  }
  let moved = 0;
  nodes.forEach((p, i) => {
    if (p.pinned || held.has(i)) {
      p.vx = 0;
      p.vy = 0;
      return;
    }
    // A gentle pull to the middle keeps unlinked groups from drifting off.
    p.vx = (p.vx + (fx[i] - p.x * 0.012) * alpha) * 0.72;
    // Pulled harder up and down than sideways: the space it is drawn in is wider than it is tall.
    p.vy = (p.vy + (fy[i] - p.y * 0.035) * alpha) * 0.72;
    const speed = Math.hypot(p.vx, p.vy);
    const cap = speed > 40 ? 40 / speed : 1;
    p.x += p.vx * cap;
    p.y += p.vy * cap;
    moved += speed * cap;
  });
  return moved;
}

export function settle(nodes: GNode[], pairs: (readonly [number, number])[], steps: number): void {
  for (let s = 0; s < steps; s++) tick(nodes, pairs, Math.max(0.05, 1 - s / steps), new Set());
}

const graphStore = {
  read(projectId: string): Record<string, [number, number, number]> {
    try {
      return JSON.parse(localStorage.getItem(`citeseal:graph:${projectId}`) ?? '{}') as Record<
        string,
        [number, number, number]
      >;
    } catch {
      return {};
    }
  },
  write(projectId: string, nodes: GNode[]): void {
    try {
      localStorage.setItem(
        `citeseal:graph:${projectId}`,
        JSON.stringify(
          Object.fromEntries(nodes.map((p) => [p.key, [Math.round(p.x), Math.round(p.y), p.pinned ? 1 : 0]])),
        ),
      );
    } catch {
      /* no storage: the arrangement lasts until the tab is left */
    }
  },
};

export function FileGraph({
  ctx,
  project,
  files: given,
  readOnly,
  reload,
}: {
  ctx: Ctx;
  project: Project;
  files: FilesProps;
  readOnly: boolean;
  reload(): void;
}) {
  // A link just removed can still be put back (see Ctx.removeLater): it is not drawn, though still on record.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const index = useMemo(
    () => (gone.size ? { ...given.index, links: given.index.links.filter((l) => !gone.has(l.id)) } : given.index),
    [given.index, gone],
  );
  const [picked, setPicked] = useState<string | null>(null);
  const linked = useMemo(() => new Set(index.links.flatMap((l) => [l.from, l.to])), [index]);
  // Files a mention joins appear with the labeled ones, though nothing has labeled them.
  const known = useMemo(() => [...index.files, ...index.mentioned], [index]);
  const files = useMemo(() => known.filter((f) => linked.has(f.key)), [known, linked]);
  const noteOf = useMemo(() => new Map(files.map((f) => [f.key, f])), [files]);
  const name = (key: string) => known.find((f) => f.key === key)?.name ?? 'a file no longer listed';

  const nodes = useRef<GNode[]>([]);
  const pairs = useRef<(readonly [number, number])[]>([]);
  const [, redraw] = useState(0);
  const [view, setView] = useState<MapView>({ k: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 560 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const fitted = useRef(false);
  const measured = useRef(false);

  /** Show everything, with room for the names. */
  const fit = useCallback(() => {
    const ns = nodes.current;
    if (ns.length === 0) return;
    const { w, h } = sizeRef.current;
    const x0 = Math.min(...ns.map((p) => p.x)) - 110;
    const x1 = Math.max(...ns.map((p) => p.x)) + 110;
    const y0 = Math.min(...ns.map((p) => p.y)) - 40;
    const y1 = Math.max(...ns.map((p) => p.y)) + 60;
    const k = clampZoom(Math.min(w / (x1 - x0), h / (y1 - y0), 1.25));
    setView({ k, x: w / 2 - ((x0 + x1) / 2) * k, y: h / 2 - ((y0 + y1) / 2) * k });
  }, []);

  // The moving layout: runs while anything is still drifting or being dragged, then stops.
  const alpha = useRef(0);
  const held = useRef(new Set<number>());
  const frame = useRef<number | null>(null);
  const run = useCallback(() => {
    if (frame.current !== null) return;
    const step = () => {
      frame.current = null;
      const moved = tick(nodes.current, pairs.current, alpha.current, held.current);
      alpha.current *= 0.965;
      redraw((v) => v + 1);
      if (held.current.size > 0 || (alpha.current > 0.03 && moved > 0.05 * nodes.current.length))
        frame.current = requestAnimationFrame(step);
      else graphStore.write(project.id, nodes.current);
    };
    frame.current = requestAnimationFrame(step);
  }, [project.id]);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  // Files keep their place when the list changes; a new one starts beside a file it is linked to.
  useEffect(() => {
    const saved = graphStore.read(project.id);
    const before = new Map(nodes.current.map((p) => [p.key, p]));
    const fresh: GNode[] = [];
    const next = files.map((f, i): GNode => {
      const was = before.get(f.key);
      if (was) return was;
      const s = saved[f.key];
      if (s) return { key: f.key, x: s[0], y: s[1], vx: 0, vy: 0, pinned: s[2] === 1 };
      const a = (2 * Math.PI * i) / Math.max(1, files.length);
      const r = IDEAL * 0.5 * Math.sqrt(files.length);
      const node = { key: f.key, x: r * Math.cos(a), y: r * Math.sin(a) * 0.7, vx: 0, vy: 0, pinned: false };
      fresh.push(node);
      return node;
    });
    const at = new Map(next.map((p, i) => [p.key, i]));
    pairs.current = index.links
      .map((l) => [at.get(l.from), at.get(l.to)] as const)
      .filter((p): p is readonly [number, number] => p[0] !== undefined && p[1] !== undefined);
    if (fresh.length > 0 && fresh.length < next.length) {
      for (const node of fresh) {
        const i = at.get(node.key)!;
        const pair = pairs.current.find((p) => p[0] === i || p[1] === i);
        const near = pair && next[pair[0] === i ? pair[1] : pair[0]];
        if (near && !fresh.includes(near)) {
          node.x = near.x + 60;
          node.y = near.y + 50;
        }
      }
    }
    nodes.current = next;
    if (fresh.length === next.length) {
      // Nothing remembered: lay it out from scratch, at rest before it is first shown.
      settle(next, pairs.current, 320);
      fitted.current = false;
    } else if (fresh.length > 0) {
      if (calm()) settle(next, pairs.current, 120);
      else {
        alpha.current = 0.5;
        run();
      }
    }
    if (!fitted.current) {
      fitted.current = true;
      fit();
    }
    redraw((v) => v + 1);
  }, [files, index.links, project.id, fit, run]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const next = { w: el.clientWidth, h: el.clientHeight };
      sizeRef.current = next;
      setSize(next);
      // Fitted to the room once; after that the view is the person's own and a resized window leaves it alone.
      if (!measured.current) {
        measured.current = true;
        fit();
      }
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [fit, index.links.length === 0]);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    setView((v) => {
      const k = clampZoom(v.k * factor);
      const px = cx ?? sizeRef.current.w / 2;
      const py = cy ?? sizeRef.current.h / 2;
      return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
    });
  }, []);

  // Pinch, or the wheel with Cmd or Ctrl held, zooms about the pointer. Registered by hand because it must be able to stop the page scrolling.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // A plain scroll belongs to the page, or the table under the map could never be reached with the
      // pointer over it. Pinching on a trackpad (which arrives with ctrlKey set) or holding Cmd or Ctrl zooms.
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, index.links.length === 0]);

  const drag = useRef<{
    kind: 'pan' | 'nodes';
    ids: number[];
    lastX: number;
    lastY: number;
    moved: number;
    key?: string;
    edge?: string;
  } | null>(null);
  // A double-click is told here, from two presses on the same thing close together. The map holds the
  // pointer while a button is down (so a drag keeps going outside it), and the browser then reports
  // clicks as being on the map, not on the file or link, so its own double-click never reaches them.
  const lastPress = useRef<{ on: string; at: number } | null>(null);
  const showLinkRef = useRef<(linkId: string) => void>(() => {});
  const linkRows = useRef<HTMLTableSectionElement>(null);
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    const nodeKey = target.closest('[data-node]')?.getAttribute('data-node');
    const edgeId = target.closest('[data-edge]')?.getAttribute('data-edge');
    const at = new Map(nodes.current.map((p, i) => [p.key, i]));
    let ids: number[] = [];
    if (nodeKey) ids = [at.get(nodeKey)!];
    else if (edgeId) {
      // A link is moved by moving the two files it joins.
      const l = index.links.find((x) => x.id === edgeId);
      ids = l ? [at.get(l.from), at.get(l.to)].filter((i): i is number => i !== undefined) : [];
    }
    drag.current = {
      kind: ids.length > 0 ? 'nodes' : 'pan',
      ids,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: 0,
      key: nodeKey ?? undefined,
      edge: nodeKey ? undefined : (edgeId ?? undefined),
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer that cannot be captured still drags while it stays over the map */
    }
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.lastX;
    const dy = e.clientY - d.lastY;
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    d.moved += Math.abs(dx) + Math.abs(dy);
    if (d.moved < 4) return;
    if (d.kind === 'pan') {
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      return;
    }
    const k = viewRef.current.k;
    for (const i of d.ids) {
      const p = nodes.current[i];
      p.x += dx / k;
      p.y += dy / k;
      held.current.add(i);
    }
    if (calm()) redraw((v) => v + 1);
    else {
      alpha.current = Math.max(alpha.current, 0.35);
      run();
    }
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved < 4) {
      const on = d.key ? `file ${d.key}` : d.edge ? `link ${d.edge}` : null;
      const again = on !== null && lastPress.current?.on === on && performance.now() - lastPress.current.at < 450;
      lastPress.current = on && !again ? { on, at: performance.now() } : null;
      if (again) {
        // The second press: go to its line. (The first one selected the file; that is left as it is.)
        if (d.key) given.showInList(d.key);
        else showLinkRef.current(d.edge!);
        return;
      }
      if (d.key) setPicked((cur) => (cur === d.key ? null : d.key!));
      else if (d.kind === 'pan') setPicked(null);
      return;
    }
    lastPress.current = null;
    // What was put somewhere stays there.
    for (const i of d.ids) nodes.current[i].pinned = true;
    held.current.clear();
    graphStore.write(project.id, nodes.current);
    redraw((v) => v + 1);
  };

  const tidy = () => {
    for (const p of nodes.current) p.pinned = false;
    if (calm()) {
      settle(nodes.current, pairs.current, 320);
      graphStore.write(project.id, nodes.current);
      fit();
    } else {
      alpha.current = 1;
      run();
      setTimeout(fit, 900);
    }
    redraw((v) => v + 1);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const step = 60;
    if (e.key === '+' || e.key === '=') zoomAt(1.25);
    else if (e.key === '-') zoomAt(0.8);
    else if (e.key === '0') fit();
    else if (e.key === 'ArrowLeft') setView((v) => ({ ...v, x: v.x + step }));
    else if (e.key === 'ArrowRight') setView((v) => ({ ...v, x: v.x - step }));
    else if (e.key === 'ArrowUp') setView((v) => ({ ...v, y: v.y + step }));
    else if (e.key === 'ArrowDown') setView((v) => ({ ...v, y: v.y - step }));
    else return;
    e.preventDefault();
  };

  const nameOf = (key: string) => {
    const f = known.find((x) => x.key === key);
    return f ? f.title || f.name : '';
  };
  const linkSort = useSort<FileLink>(
    {
      from: (l) => nameOf(l.from),
      relation: (l) => l.relation,
      to: (l) => nameOf(l.to),
      note: (l) => l.note,
    },
    `citeseal:columns:links:${project.id}`,
  );
  if (index.links.length === 0) {
    return (
      <Empty icon="file" title="No links between files yet">
        Ask the assistant how the documents relate, for example: “Link each attachment to the email it came with, and
        each later version of a contract to the one before it.”
      </Empty>
    );
  }
  const pos = new Map(nodes.current.map((p) => [p.key, p]));
  const touches = (l: FileLink) => picked === null || l.from === picked || l.to === picked;
  // Two files may be joined more than once; each link then takes its own curve.
  const lanes = new Map<string, string[]>();
  for (const l of index.links) {
    const pair = [l.from, l.to].sort().join('\n');
    lanes.set(pair, [...(lanes.get(pair) ?? []), l.id]);
  }
  /** Go to a link's line in the table of grounds below the map. */
  const showLink = (l: FileLink) => {
    // The table lists only the picked file's links; make sure this one is among them.
    if (!touches(l)) setPicked(null);
    setTimeout(
      () => reveal([...(linkRows.current?.children ?? [])].find((r) => (r as HTMLElement).dataset.link === l.id)),
      60,
    );
  };
  showLinkRef.current = (linkId) => {
    const l = index.links.find((x) => x.id === linkId);
    if (l) showLink(l);
  };
  const far = view.k < 0.7;
  const unpinned = nodes.current.every((p) => !p.pinned);
  return (
    <>
      <div
        className="graph"
        ref={box}
        role="group"
        tabIndex={0}
        onKeyDown={onKeyDown}
        aria-label={`Map of ${files.length} files joined by ${index.links.length} links. Plus and minus zoom, the arrow keys move, zero shows everything.`}
      >
        <svg
          width={size.w}
          height={size.h}
          className={drag.current ? 'dragging' : ''}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <defs>
            <marker
              id="arrowhead"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0 0L10 5L0 10z" fill="context-stroke" />
            </marker>
          </defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {index.links.map((l) => {
              const a = pos.get(l.from);
              const b = pos.get(l.to);
              if (!a || !b) return null;
              const lane = lanes.get([l.from, l.to].sort().join('\n'))!;
              // Bend away from the straight line, to the same side whichever way the link points.
              const flip = l.from < l.to ? 1 : -1;
              const bend = (lane.indexOf(l.id) - (lane.length - 1) / 2) * 46 * flip;
              const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
              const [nx, ny] = [-(b.y - a.y) / d, (b.x - a.x) / d];
              const [cx, cy] = [(a.x + b.x) / 2 + nx * bend * 2, (a.y + b.y) / 2 + ny * bend * 2];
              // Stop short of the file so the arrowhead is not hidden under it.
              const ed = Math.hypot(b.x - cx, b.y - cy) || 1;
              const [ex, ey] = [b.x - ((b.x - cx) / ed) * 12, b.y - ((b.y - cy) / ed) * 12];
              const path = `M${a.x} ${a.y}Q${cx} ${cy} ${ex} ${ey}`;
              const lit = picked !== null && touches(l);
              return (
                <g
                  key={l.id}
                  data-edge={l.id}
                  className={`edge${l.mentions ? ' mention' : ''}${touches(l) ? '' : ' dim'}`}
                >
                  <path className="grab" d={path} />
                  <path d={path} markerEnd="url(#arrowhead)">
                    <title>{`${name(l.from)} ${l.relation} ${name(l.to)}`}</title>
                  </path>
                  {(!far || lit) && (
                    <text x={(a.x + b.x) / 2 + nx * bend} y={(a.y + b.y) / 2 + ny * bend - 5} textAnchor="middle">
                      {l.relation}
                    </text>
                  )}
                </g>
              );
            })}
            {nodes.current.map((p) => {
              const note = noteOf.get(p.key);
              if (!note) return null;
              const isPicked = picked === p.key;
              const dim =
                picked !== null &&
                !isPicked &&
                !index.links.some((l) => touches(l) && (l.from === p.key || l.to === p.key));
              return (
                <g
                  key={p.key}
                  data-node={p.key}
                  className={`node${isPicked ? ' picked' : ''}${p.pinned ? ' pinned' : ''}${dim ? ' dim' : ''}`}
                  transform={`translate(${p.x} ${p.y})`}
                  tabIndex={0}
                  role="button"
                  aria-pressed={isPicked}
                  aria-label={`${note.name}${note.category ? `, ${note.category}` : ''}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setPicked(isPicked ? null : p.key);
                    } else if (e.key === 'l') given.showInList(p.key);
                  }}
                >
                  <circle r="8" />
                  <text y="23" textAnchor="middle">
                    {note.name.length > 30 ? `${note.name.slice(0, 28)}…` : note.name}
                  </text>
                  {note.title && (!far || isPicked) && (
                    <text y="37" textAnchor="middle" className="sub">
                      {note.title.length > 36 ? `${note.title.slice(0, 34)}…` : note.title}
                    </text>
                  )}
                  <title>{`${note.title ? `${note.title}\n` : ''}${note.path}${note.category ? `\n${note.category}` : ''}${note.tags.length ? `\n${note.tags.join(', ')}` : ''}`}</title>
                </g>
              );
            })}
          </g>
        </svg>
        <div className="graph-tools">
          <div className="segmented">
            <button id="graph-zoom-out" aria-label="Zoom out" title="Zoom out" onClick={() => zoomAt(0.8)}>
              −
            </button>
            <button id="graph-zoom-in" aria-label="Zoom in" title="Zoom in" onClick={() => zoomAt(1.25)}>
              +
            </button>
            <button id="graph-fit" title="Show every file" onClick={fit}>
              Fit
            </button>
          </div>
          <button
            id="graph-tidy"
            className="small"
            disabled={unpinned}
            title="Let every file go back to where its links pull it"
            onClick={tidy}
          >
            Tidy up
          </button>
        </div>
      </div>
      <p className="muted small">
        Pinch, or hold {MOD_KEY} and scroll, to zoom; drag the background to move around. Drag a file or a link to put
        it where it reads best; it stays there, on this computer. Select a file to see only its links. Double-click a
        file to go to its line in the list, or a link to go to its line below. A dashed line is a link made by a
        mention: a comment or finding that mentions the other file.
        {index.files.length - files.length > 0 &&
          ` ${index.files.length - files.length} labeled file${index.files.length - files.length === 1 ? ' has no links and is' : 's have no links and are'} not drawn.`}
      </p>
      <div className="table-scroll">
        <table ref={linkSort.table}>
          <thead>
            <tr>
              {linkSort.th('from', 'File')}
              {linkSort.th('relation', 'Relation')}
              {linkSort.th('to', 'File')}
              {linkSort.th('note', 'Grounds')}
              {!readOnly && <th />}
            </tr>
          </thead>
          <tbody ref={linkRows}>
            {linkSort.sorted(index.links.filter(touches)).map((l) => (
              <tr key={l.id} data-link={l.id}>
                <td>
                  <FileName f={known.find((f) => f.key === l.from)} files={given} />
                </td>
                <td className="muted">{l.relation}</td>
                <td>
                  <FileName f={known.find((f) => f.key === l.to)} files={given} />
                </td>
                <td className="small">
                  {l.mentions ? (
                    <MentionPlaces
                      mentions={l.mentions}
                      onOpen={(m) => given.openRecord(m.evidenceId, m.page ?? m.atSeconds)}
                    />
                  ) : (
                    (l.note ?? '—')
                  )}
                </td>
                {!readOnly && (
                  <td>
                    {l.mentions ? (
                      <span className="muted small">{MENTION_REMOVAL}</span>
                    ) : (
                      <button
                        className="small"
                        onClick={() => {
                          setGone((g) => new Set(g).add(l.id));
                          ctx.removeLater(
                            'Link removed.',
                            async () => {
                              await api.removeFileLink(project.id, l.id);
                              reload();
                            },
                            () =>
                              setGone((g) => {
                                const next = new Set(g);
                                next.delete(l.id);
                                return next;
                              }),
                          );
                        }}
                      >
                        Remove link
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
