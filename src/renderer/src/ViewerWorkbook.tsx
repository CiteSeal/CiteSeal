import { type ComponentProps, useState } from 'react';
import { recall, remember } from './remembered';
import { type PickedCell, type Seek, SheetSection } from './ViewerSheet';
import type { Mark } from './ViewerPages';

// What a workbook's review screen keeps and draws beyond the sheet grid itself (ViewerSheet): the cell chosen, the
// mark to bring into view, the wrap choice, the bar naming the cells, and the sheets laid out one after another.

/** A cell chosen on a sheet, with the document it was chosen in, so it is forgotten when another is opened. */
export type ChosenCell = PickedCell & { evidenceId: string };

/**
 * What belongs to a workbook alone: the cell chosen on a sheet (named in the bar above it), the highlight or citation
 * to bring into view on its sheet, and whether cells are shown in full (remembered on this computer).
 */
export function useWorkbook() {
  const [cell, setCell] = useState<ChosenCell | null>(null);
  const [sought, setSought] = useState<Seek | null>(null);
  const [wrap, setWrap] = useState(() => recall('citeseal:sheet-wrap') === 'on');
  const toggleWrap = () =>
    setWrap((on) => {
      remember('citeseal:sheet-wrap', on ? 'off' : 'on');
      return !on;
    });
  /** Bring a mark's cells into view on its sheet, letting go of the chosen cell. Asking again goes there again. */
  const seekMark = (id: string) => {
    setCell(null);
    setSought((s) => ({ id, n: (s?.n ?? 0) + 1 }));
  };
  return { cell, setCell, sought, wrap, toggleWrap, seekMark };
}

/** The bar above a workbook: the cells named (the chosen one, with its formula, or a citation's) and the wrap switch. */
export function SheetBar(props: { named?: string; chosen: ChosenCell | null; wrap: boolean; onWrap(): void }) {
  const { named, chosen, wrap } = props;
  return (
    <>
      {named && (
        <output className="name-box" aria-label="Cells" title={chosen?.formula ?? named}>
          <span>{named}</span>
          {chosen?.formula !== undefined && <code>{chosen.formula}</code>}
        </output>
      )}
      <button
        aria-pressed={wrap}
        title={wrap ? 'Show each cell on one line' : 'Show each cell in full, on as many lines as it takes'}
        onClick={props.onWrap}
      >
        Wrap text
      </button>
    </>
  );
}

/** A workbook's sheets, one after another, each a grid with its marks and the cell chosen on it. */
export function SheetPages(props: {
  sections: string[];
  marksFor(page: number): Mark[];
  active: string | null;
  wrap: boolean;
  chosen: ChosenCell | null;
  sought: Seek | null;
  evidenceId: string;
  onPick(id: string): void;
  onCell(cell: ChosenCell): void;
  onSelect: ComponentProps<typeof SheetSection>['onSelect'];
}) {
  const { chosen } = props;
  return (
    <>
      {props.sections.map((text, i) => (
        <SheetSection
          key={i + 1}
          n={i + 1}
          text={text}
          marks={props.marksFor(i + 1)}
          active={props.active}
          wrap={props.wrap}
          current={chosen?.page === i + 1 ? chosen.ref : null}
          seek={props.sought}
          onPick={props.onPick}
          onCell={(picked) => props.onCell({ ...picked, evidenceId: props.evidenceId })}
          onSelect={props.onSelect}
        />
      ))}
    </>
  );
}
