import JSZip from 'jszip';

/**
 * A plain Word document (.docx): headings, paragraphs of text runs (bold, italic, small, grey), quotations and
 * indented lines, pictures, and tables whose first row repeats on each page; a line at the foot of each page with
 * its number. Written whole by hand, as the workbooks are, so nothing else is needed to make one.
 */

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  /** Smaller text, for notes and details. */
  small?: boolean;
  /** Grey text, for what is said about the text rather than the text. */
  muted?: boolean;
  /** A monospace font, for fingerprints. */
  mono?: boolean;
}

/** A paragraph of runs, set in from the left (in twentieths of a point), marked as a quotation, or on a grey ground. */
export interface Paragraph {
  kind: 'paragraph';
  runs: Run[];
  indent?: number;
  quote?: boolean;
  shade?: boolean;
}

/** A picture, PNG or JPEG, at a size in points. */
export interface Picture {
  kind: 'image';
  data: Buffer;
  type: 'png' | 'jpeg';
  width: number;
  height: number;
}

/** One row of a grid: its cells, each as wide as `span` columns and holding paragraphs and pictures. */
export interface GridRow {
  /** A heading row: shaded, and repeated at the top of each page the table runs onto. */
  header?: boolean;
  cells: { span?: number; blocks: (Paragraph | Picture)[] }[];
}

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | Paragraph
  | Picture
  /** A line across the page. */
  | { kind: 'rule' }
  /** Cells hold paragraphs; widths are in twentieths of a point, to add up to the page's text width (9638 for A4). */
  | { kind: 'table'; widths: number[]; header: string[]; rows: Run[][][] }
  /** A table whose cells hold whole paragraphs of mixed runs, and pictures; rows may break across pages. */
  | { kind: 'grid'; widths: number[]; rows: GridRow[] };

/** The width of the text on the page, in twentieths of a point: A4 less the margins. */
export const TEXT_WIDTH = 9638;

const esc = (t: string) =>
  t
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

function run(r: Run): string {
  const props = [
    r.bold ? '<w:b/>' : '',
    r.italic ? '<w:i/>' : '',
    r.mono ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '',
    r.muted ? '<w:color w:val="666666"/>' : '',
    r.small ? '<w:sz w:val="16"/><w:szCs w:val="16"/>' : '',
  ].join('');
  // A line break inside a run is a <w:br/>.
  const parts = r.text.split('\n').map((t) => `<w:t xml:space="preserve">${esc(t)}</w:t>`);
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${parts.join('<w:br/>')}</w:r>`;
}

const paragraph = (runs: Run[], style?: string, p: Pick<Paragraph, 'indent' | 'quote' | 'shade'> = {}) => {
  // In the order the format asks for: style, borders, shading, indent.
  const props = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    p.quote ? '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="BBBBBB"/></w:pBdr>' : '',
    p.shade ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : '',
    p.indent ? `<w:ind w:left="${Math.round(p.indent)}"/>` : '',
  ].join('');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs.map(run).join('')}</w:p>`;
};

const RULE =
  '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr></w:pPr></w:p>';

/** The pictures of a document as they are met, each given the next number: its file, and its link from the text. */
class Pictures {
  readonly all: Picture[] = [];
  /** The picture drawn in line, at its size; a point is 12,700 of the format's units. */
  draw(p: Picture): string {
    this.all.push(p);
    const n = this.all.length;
    const cx = Math.round(p.width * 12700),
      cy = Math.round(p.height * 12700);
    return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.${p.type}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImage${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  }
}

const border =
  '<w:top w:val="single" w:sz="4" w:color="BBBBBB"/><w:bottom w:val="single" w:sz="4" w:color="BBBBBB"/><w:insideH w:val="single" w:sz="4" w:color="DDDDDD"/>';
const tableProps = (widths: number[]) =>
  `<w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths
    .map((w) => `<w:gridCol w:w="${w}"/>`)
    .join('')}</w:tblGrid>`;

function grid(t: Extract<Block, { kind: 'grid' }>, pictures: Pictures): string {
  const rows = t.rows
    .map((r) => {
      let at = 0;
      const cells = r.cells
        .map((c) => {
          const span = Math.max(1, Math.min(c.span ?? 1, t.widths.length - at));
          const width = t.widths.slice(at, at + span).reduce((a, b) => a + b, 0);
          at += span;
          const content = c.blocks
            .map((b) => (b.kind === 'image' ? pictures.draw(b) : paragraph(b.runs, undefined, b)))
            .join('');
          return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${r.header ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr>${content || '<w:p/>'}</w:tc>`;
        })
        .join('');
      return `<w:tr>${r.header ? '<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' : ''}${cells}</w:tr>`;
    })
    .join('');
  return `<w:tbl>${tableProps(t.widths)}${rows}</w:tbl><w:p/>`;
}

function table(t: Extract<Block, { kind: 'table' }>): string {
  const cell = (content: string, width: number, shade = false) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shade ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr>${content || '<w:p/>'}</w:tc>`;
  const head = `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${t.header
    .map((h, i) => cell(paragraph([{ text: h, bold: true, small: true }]), t.widths[i], true))
    .join('')}</w:tr>`;
  const rows = t.rows
    .map(
      (r) =>
        `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r
          .map((paras, i) =>
            cell(
              // Each item of a cell is a paragraph of its own.
              paras.map((p) => paragraph([p])).join(''),
              t.widths[i],
            ),
          )
          .join('')}</w:tr>`,
    )
    .join('');
  return `<w:tbl>${tableProps(t.widths)}${head}${rows}</w:tbl><w:p/>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
</w:styles>`;

/**
 * The document's bytes: A4, 2 cm margins. The same blocks make the same file. `footer` is written at the foot of
 * every page, followed by the page's number and how many there are.
 */
export async function docxBytes(blocks: Block[], title: string, options: { footer?: string } = {}): Promise<Buffer> {
  const pictures = new Pictures();
  const body = blocks
    .map((b) =>
      b.kind === 'heading'
        ? paragraph([{ text: b.text }], `Heading${b.level}`)
        : b.kind === 'paragraph'
          ? paragraph(b.runs, undefined, b)
          : b.kind === 'image'
            ? pictures.draw(b)
            : b.kind === 'rule'
              ? RULE
              : b.kind === 'grid'
                ? grid(b, pictures)
                : table(b),
    )
    .join('');
  const types = [...new Set(pictures.all.map((p) => p.type))];
  const footer = options.footer;
  const field = (name: string) =>
    `<w:r><w:rPr><w:color w:val="666666"/><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:color w:val="666666"/><w:sz w:val="16"/></w:rPr><w:instrText xml:space="preserve"> ${name} </w:instrText></w:r><w:r><w:rPr><w:color w:val="666666"/><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>`;
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types
      .map((t) => `<Default Extension="${t}" ContentType="image/${t}"/>`)
      .join(
        '',
      )}${footer ? '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : ''}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  );
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:creator>CiteSeal</dc:creator></cp:coreProperties>`,
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${pictures.all
      .map(
        (p, i) =>
          `<Relationship Id="rIdImage${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i + 1}.${p.type}"/>`,
      )
      .join(
        '',
      )}${footer ? '<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' : ''}</Relationships>`,
  );
  pictures.all.forEach((p, i) => zip.file(`word/media/image${i + 1}.${p.type}`, p.data));
  if (footer)
    zip.file(
      'word/footer1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p>${run({ text: `${footer} · page `, small: true, muted: true })}${field('PAGE')}${run({ text: ' of ', small: true, muted: true })}${field('NUMPAGES')}</w:p></w:ftr>`,
    );
  zip.file('word/styles.xml', STYLES);
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr>${footer ? '<w:footerReference w:type="default" r:id="rIdFooter"/>' : ''}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  );
  const date = new Date(Date.UTC(2000, 0, 1));
  for (const f of Object.values(zip.files)) f.date = date;
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
