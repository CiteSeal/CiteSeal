import { errorText } from '../../shared/text';
import path from 'node:path';

/**
 * Embedded metadata: what a file says about itself, as opposed to what the
 * cloud provider says about it. Everything here is read from the acquired
 * bytes on this computer. Embedded metadata is easy to edit or strip, so the
 * report states facts and flags points worth a second look; it proves nothing
 * on its own.
 */
export interface MetadataReport {
  /** What the bytes are, judged from their first bytes rather than the file name. */
  detectedType: string;
  fields: Record<string, string | number | boolean>;
  /** Plain-language points a reviewer may want to follow up. */
  observations: string[];
}

const EDITORS =
  /photoshop|lightroom|gimp|affinity|pixelmator|snapseed|picsart|facetune|canva|paint\.net|acrobat|pdfsam|ilovepdf|smallpdf|sejda|foxit|nitro|pdf-?xchange|pdfescape/i;

export function detectType(bytes: Buffer): string {
  const ascii = (from: number, to: number) => bytes.subarray(from, to).toString('latin1');
  if (ascii(0, 5) === '%PDF-') return 'pdf';
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg';
  if (ascii(1, 4) === 'PNG') return 'png';
  if (ascii(0, 3) === 'GIF') return 'gif';
  if (ascii(0, 4) === 'II*\0' || ascii(0, 4) === 'MM\0*') return 'tiff';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(0, 2) === 'BM') return 'bmp';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12).toLowerCase();
    return /^(heic|heix|hevc|mif1|msf1|avif)/.test(brand) ? 'heif' : 'mp4';
  }
  if (bytes.readUInt32BE(0) === 0x1a45dfa3) return 'matroska';
  if (bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) return 'ole';
  return 'unknown';
}

const EXPECTED: Record<string, string[]> = {
  pdf: ['.pdf'],
  jpeg: ['.jpg', '.jpeg'],
  png: ['.png'],
  gif: ['.gif'],
  tiff: ['.tif', '.tiff'],
  webp: ['.webp'],
  bmp: ['.bmp'],
  heif: ['.heic', '.heif', '.avif'],
  mp4: ['.mp4', '.mov', '.m4v', '.m4a', '.3gp'],
  matroska: ['.mkv', '.webm'],
  zip: ['.docx', '.xlsx', '.pptx', '.zip', '.odt', '.ods', '.odp', '.epub'],
  ole: ['.doc', '.xls', '.ppt', '.msg'],
};

const tag = (xml: string, name: string): string | undefined => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`).exec(xml);
  return m?.[1].trim() || undefined;
};

/** PDF dates look like D:20240131093000+01'00'. */
export function parsePdfDate(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?\s*([Zz]|[+-]\d{2})?'?(\d{2})?/.exec(raw.trim());
  if (!m) return raw;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', tz, tzm = '00'] = m;
  const zone = !tz ? '' : /z/i.test(tz) ? 'Z' : `${tz}:${tzm}`;
  return `${y}-${mo}-${d}T${h}:${mi}:${s}${zone}`;
}

async function pdf(bytes: Buffer, report: MetadataReport): Promise<void> {
  const { getMeta, getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { info } = await getMeta(doc);
  const f = report.fields;
  const i = info as unknown as Record<string, unknown>;
  for (const key of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'PDFFormatVersion']) {
    if (typeof i[key] === 'string' && i[key]) f[key] = i[key] as string;
  }
  const created = parsePdfDate(i.CreationDate as string | undefined);
  const modified = parsePdfDate(i.ModDate as string | undefined);
  if (created) f.Created = created;
  if (modified) f.Modified = modified;
  f.Pages = doc.numPages;

  const raw = bytes.toString('latin1');
  const saves = raw.match(/%%EOF/g)?.length ?? 0;
  f['Times saved (%%EOF markers)'] = saves;
  f['Digital signature'] = /\/Type\s*\/Sig\b|\/ByteRange\s*\[/.test(raw);
  f['Fillable form'] = /\/AcroForm\b/.test(raw);
  f.Encrypted = /\/Encrypt\b/.test(raw);
  f['Embedded script'] = /\/JavaScript\b|\/JS\b/.test(raw);

  if (created && modified && created !== modified)
    report.observations.push(`The PDF records a modification (${modified}) after its creation (${created}).`);
  if (saves > 1)
    report.observations.push(
      `The file was saved ${saves} times with incremental updates. Earlier states of the document may still be present inside the file.`,
    );
  if (f['Digital signature'] && saves > 1)
    report.observations.push(
      'The file carries a digital signature and has incremental updates. Check whether any update was made after signing.',
    );
  for (const key of ['Creator', 'Producer']) {
    if (typeof f[key] === 'string' && EDITORS.test(f[key] as string))
      report.observations.push(`${key} is "${f[key]}", a tool that can edit existing PDFs.`);
  }
  if (!created && !modified && !f.Producer)
    report.observations.push('The PDF carries no dates and no producer. Metadata may have been removed.');
}

async function office(bytes: Buffer, report: MetadataReport): Promise<void> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(bytes);
  const read = async (name: string) => (await zip.file(name)?.async('string')) ?? '';
  const core = await read('docProps/core.xml');
  const app = await read('docProps/app.xml');
  const f = report.fields;
  const put = (label: string, value: string | undefined) => {
    if (value) f[label] = value;
  };
  if (!core && !app) {
    f.Entries = Object.keys(zip.files).length;
    report.observations.push('This is a ZIP container without Office document properties.');
    return;
  }
  put('Title', tag(core, 'dc:title'));
  put('Author', tag(core, 'dc:creator'));
  put('Last modified by', tag(core, 'cp:lastModifiedBy'));
  put('Created', tag(core, 'dcterms:created'));
  put('Modified', tag(core, 'dcterms:modified'));
  put('Last printed', tag(core, 'cp:lastPrinted'));
  put('Revision', tag(core, 'cp:revision'));
  put('Application', [tag(app, 'Application'), tag(app, 'AppVersion')].filter(Boolean).join(' ') || undefined);
  put('Company', tag(app, 'Company'));
  put('Template', tag(app, 'Template'));
  put('Total editing minutes', tag(app, 'TotalTime'));

  const body = await read('word/document.xml');
  if (body) {
    const insertions = body.match(/<w:ins\b/g)?.length ?? 0;
    const deletions = body.match(/<w:del\b/g)?.length ?? 0;
    f['Tracked insertions'] = insertions;
    f['Tracked deletions'] = deletions;
    const comments = (await read('word/comments.xml')).match(/<w:comment\b/g)?.length ?? 0;
    f.Comments = comments;
    if (insertions + deletions > 0)
      report.observations.push(
        `The document still contains ${insertions + deletions} tracked changes. Deleted text is stored in the file and is not part of the text the assistant read.`,
      );
    if (comments > 0)
      report.observations.push(`The document contains ${comments} comments, which are not part of the extracted text.`);
  }
  const author = f.Author;
  const editor = f['Last modified by'];
  if (author && editor && author !== editor)
    report.observations.push(`Created by "${author}" but last saved by "${editor}".`);
  if (f['Total editing minutes'] === '0' || f.Revision === '1')
    report.observations.push(
      'Revision 1 with no editing time: the content was probably pasted or generated into a new file rather than typed in it.',
    );
}

async function image(bytes: Buffer, report: MetadataReport): Promise<void> {
  const exifr = (await import('exifr')).default;
  let data: Record<string, unknown> | undefined;
  try {
    data = await exifr.parse(bytes, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: false });
  } catch {
    data = undefined;
  }
  const f = report.fields;
  if (!data || Object.keys(data).length === 0) {
    report.observations.push(
      'The image carries no embedded metadata. That is normal for screenshots and for images that passed through messaging apps or social media, which remove it.',
    );
    return;
  }
  const str = (v: unknown) =>
    v instanceof Date ? v.toISOString() : typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;
  const put = (label: string, ...keys: string[]) => {
    for (const k of keys) {
      const v = str(data[k]);
      if (v) {
        f[label] = v;
        return;
      }
    }
  };
  put('Camera make', 'Make');
  put('Camera model', 'Model');
  put('Lens', 'LensModel');
  put('Software', 'Software', 'CreatorTool');
  put('Taken', 'DateTimeOriginal');
  put('Digitized', 'CreateDate');
  put('Modified', 'ModifyDate', 'MetadataDate');
  put('Width', 'ExifImageWidth', 'ImageWidth');
  put('Height', 'ExifImageHeight', 'ImageHeight');
  put('Artist', 'Artist', 'creator');
  put('Copyright', 'Copyright', 'rights');
  put('Description', 'ImageDescription', 'description');
  if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
    f.Latitude = Number(data.latitude.toFixed(6));
    f.Longitude = Number(data.longitude.toFixed(6));
    report.observations.push('The image records the GPS position where it was taken.');
  }
  if (typeof f.Software === 'string' && EDITORS.test(f.Software))
    report.observations.push(
      `Software is "${f.Software}", an editing tool. The image was saved from an editor at least once.`,
    );
  if (f.Taken && f.Modified && f.Taken !== f.Modified)
    report.observations.push(`The image was modified (${f.Modified}) after it was taken (${f.Taken}).`);
  if (!f['Camera make'] && !f['Camera model'] && !f.Taken)
    report.observations.push(
      'No camera or capture time is recorded, so the image is probably not an untouched camera original.',
    );
}

// ---------- MP4 / QuickTime ----------

interface Atom {
  type: string;
  start: number;
  end: number;
}

function atoms(bytes: Buffer, from: number, to: number): Atom[] {
  const out: Atom[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = bytes.readUInt32BE(at);
    const type = bytes.subarray(at + 4, at + 8).toString('latin1');
    let header = 8;
    if (size === 1 && at + 16 <= to) {
      size = Number(bytes.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = to - at;
    if (size < header || at + size > to) break;
    out.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return out;
}

/** Seconds since 1904-01-01, the QuickTime epoch. Zero means "not set". */
const macDate = (seconds: number) =>
  seconds === 0 ? undefined : new Date((seconds - 2082844800) * 1000).toISOString();

function video(bytes: Buffer, report: MetadataReport): void {
  const f = report.fields;
  const top = atoms(bytes, 0, bytes.length);
  const ftyp = top.find((a) => a.type === 'ftyp');
  if (ftyp)
    f.Brand = bytes
      .subarray(ftyp.start, ftyp.start + 4)
      .toString('latin1')
      .trim();
  const moov = top.find((a) => a.type === 'moov');
  if (!moov) {
    report.observations.push('No movie header was found, so the file may be truncated or still being written.');
    return;
  }
  const inMoov = atoms(bytes, moov.start, moov.end);
  const mvhd = inMoov.find((a) => a.type === 'mvhd');
  if (mvhd) {
    const v1 = bytes[mvhd.start] === 1;
    const p = mvhd.start + 4;
    const created = v1 ? Number(bytes.readBigUInt64BE(p)) : bytes.readUInt32BE(p);
    const modified = v1 ? Number(bytes.readBigUInt64BE(p + 8)) : bytes.readUInt32BE(p + 4);
    const timescale = bytes.readUInt32BE(v1 ? p + 16 : p + 8);
    const duration = v1 ? Number(bytes.readBigUInt64BE(p + 20)) : bytes.readUInt32BE(p + 12);
    const c = macDate(created);
    const m = macDate(modified);
    if (c) f.Created = c;
    if (m) f.Modified = m;
    if (timescale > 0) f['Duration (seconds)'] = Number((duration / timescale).toFixed(2));
    if (!c)
      report.observations.push(
        'The recording time is not set. Phones and cameras set it; re-encoding and many editing or download tools clear it.',
      );
    if (c && m && c !== m) report.observations.push(`The movie header was modified (${m}) after creation (${c}).`);
  }
  const tracks: string[] = [];
  for (const trak of inMoov.filter((a) => a.type === 'trak')) {
    const inTrak = atoms(bytes, trak.start, trak.end);
    const mdia = inTrak.find((a) => a.type === 'mdia');
    if (!mdia) continue;
    const inMdia = atoms(bytes, mdia.start, mdia.end);
    const hdlr = inMdia.find((a) => a.type === 'hdlr');
    const kind = hdlr ? bytes.subarray(hdlr.start + 8, hdlr.start + 12).toString('latin1') : '?';
    const minf = inMdia.find((a) => a.type === 'minf');
    const stbl = minf && atoms(bytes, minf.start, minf.end).find((a) => a.type === 'stbl');
    const stsd = stbl && atoms(bytes, stbl.start, stbl.end).find((a) => a.type === 'stsd');
    const codec = stsd
      ? bytes
          .subarray(stsd.start + 12, stsd.start + 16)
          .toString('latin1')
          .trim()
      : '?';
    let label = `${kind === 'vide' ? 'video' : kind === 'soun' ? 'audio' : kind} (${codec})`;
    const tkhd = inTrak.find((a) => a.type === 'tkhd');
    if (kind === 'vide' && tkhd) {
      const w = bytes.readUInt32BE(tkhd.end - 8) >>> 16;
      const h = bytes.readUInt32BE(tkhd.end - 4) >>> 16;
      if (w && h) label += ` ${w}x${h}`;
    }
    tracks.push(label);
  }
  if (tracks.length > 0) f.Tracks = tracks.join(', ');
  // Classic QuickTime user data: "©xyz" atoms holding short strings (make, model, software, location).
  const udta = inMoov.find((a) => a.type === 'udta');
  const NAMES: Record<string, string> = {
    '©mak': 'Camera make',
    '©mod': 'Camera model',
    '©swr': 'Software',
    '©xyz': 'Location',
    '©day': 'Recorded',
    '©too': 'Encoder',
  };
  for (const a of udta ? atoms(bytes, udta.start, udta.end) : []) {
    const name = NAMES[a.type];
    if (!name || a.end - a.start < 5) continue;
    const len = bytes.readUInt16BE(a.start);
    const text = bytes
      .subarray(a.start + 4, Math.min(a.end, a.start + 4 + len))
      .toString('utf8')
      .trim();
    if (text) f[name] = text;
  }
  // Newer files keep the same facts as plain strings in a metadata list; pick the common ones out by pattern.
  const moovText = bytes.subarray(moov.start, Math.min(moov.end, moov.start + 2_000_000)).toString('latin1');
  const iso6709 = /[+-]\d{2}\.\d{3,}[+-]\d{3}\.\d{3,}(?:[+-]\d+(?:\.\d+)?)?\//.exec(moovText);
  if (iso6709 && !f.Location) f.Location = iso6709[0];
  const encoder = /Lavf\d+\.\d+\.\d+|HandBrake [\d.]+/.exec(moovText);
  if (encoder && !f.Encoder) f.Encoder = encoder[0];
  if (f.Location) report.observations.push('The video records the GPS position where it was recorded.');
  if (typeof f.Encoder === 'string')
    report.observations.push(
      `Encoder is "${f.Encoder}": the file was produced by conversion software, not written directly by a camera.`,
    );
}

export async function inspectMetadata(bytes: Buffer, fileName: string): Promise<MetadataReport> {
  const detectedType = detectType(bytes);
  const report: MetadataReport = { detectedType, fields: {}, observations: [] };
  const ext = path.extname(fileName).toLowerCase();
  const expected = EXPECTED[detectedType];
  if (expected && ext && !expected.includes(ext)) {
    report.observations.push(
      `The name ends in "${ext}" but the content is ${detectedType.toUpperCase()}. The file was renamed or mislabelled.`,
    );
  }
  try {
    if (detectedType === 'pdf') await pdf(bytes, report);
    else if (detectedType === 'zip') await office(bytes, report);
    else if (['jpeg', 'png', 'tiff', 'webp', 'heif', 'gif', 'bmp'].includes(detectedType)) await image(bytes, report);
    else if (detectedType === 'mp4') video(bytes, report);
    else report.observations.push('This file type carries no embedded metadata that this tool reads.');
  } catch (err) {
    report.observations.push(
      `The embedded metadata could not be fully read (${errorText(err)}). A damaged or unusual structure is itself worth noting.`,
    );
  }
  return report;
}
