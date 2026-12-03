/**
 * A compound file ([MS-CFB]): the container Office saved its documents in before zip packages, holding named
 * streams in a small file system of its own. Excel 97–2003 keeps a workbook in one (xls.ts), Word 97–2003 a document
 * (doc.ts). Every sector number and size is checked before it is used, and every chain is checked for loops, so a
 * malformed or hostile file stops with the error `malformed` makes, never a read past its end or a hang.
 */

const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;

/** The streams of a compound file, by name. */
export function compoundStreams(buf: Buffer, malformed: (what: string) => Error): Map<string, Buffer> {
  if (buf.length < 512) throw malformed('too short');
  const sectorSize = 1 << buf.readUInt16LE(0x1e);
  const miniSize = 1 << buf.readUInt16LE(0x20);
  if (sectorSize !== 512 && sectorSize !== 4096) throw malformed('sector size');
  if (miniSize !== 64) throw malformed('mini sector size');
  const sectors = Math.floor((buf.length - sectorSize) / sectorSize) + 1;
  const sector = (id: number) => {
    if (id >= sectors) throw malformed('a sector past the end');
    const at = (id + 1) * sectorSize;
    return buf.subarray(at, Math.min(at + sectorSize, buf.length));
  };

  // The sectors that hold the allocation table: 109 in the header, the rest in a chain of DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const id = buf.readUInt32LE(0x4c + i * 4);
    if (id !== FREE && id !== END_OF_CHAIN) fatSectors.push(id);
  }
  let difat = buf.readUInt32LE(0x44);
  for (let n = 0; difat !== END_OF_CHAIN && difat !== FREE; n++) {
    if (n > sectors) throw malformed('a loop in the DIFAT');
    const s = sector(difat);
    for (let i = 0; i < sectorSize / 4 - 1; i++) {
      const id = s.readUInt32LE(i * 4);
      if (id !== FREE && id !== END_OF_CHAIN) fatSectors.push(id);
    }
    difat = s.readUInt32LE(sectorSize - 4);
  }
  const fat: number[] = [];
  for (const id of fatSectors) {
    const s = sector(id);
    for (let i = 0; i + 4 <= s.length; i += 4) fat.push(s.readUInt32LE(i));
  }
  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    for (let id = start; id !== END_OF_CHAIN; id = table[id]) {
      if (id === FREE || id >= table.length || out.length > table.length) throw malformed('a broken chain');
      out.push(id);
    }
    return out;
  };
  const read = (start: number) => Buffer.concat(chain(start, fat).map(sector));

  // The directory: each entry's name, kind, first sector and size.
  const dir = read(buf.readUInt32LE(0x30));
  const entries: { name: string; type: number; start: number; size: number }[] = [];
  for (let at = 0; at + 128 <= dir.length; at += 128) {
    const len = Math.min(dir.readUInt16LE(at + 0x40), 64);
    entries.push({
      name: dir.toString('utf16le', at, at + Math.max(0, len - 2)),
      type: dir[at + 0x42],
      start: dir.readUInt32LE(at + 0x74),
      size: dir.readUInt32LE(at + 0x78),
    });
  }
  const root = entries.find((e) => e.type === 5);
  if (!root) throw malformed('no root entry');
  const cutoff = buf.readUInt32LE(0x38);
  const miniFat: number[] = [];
  const miniStart = buf.readUInt32LE(0x3c);
  if (miniStart !== END_OF_CHAIN && miniStart !== FREE) {
    const m = read(miniStart);
    for (let i = 0; i + 4 <= m.length; i += 4) miniFat.push(m.readUInt32LE(i));
  }
  const miniStream = root.start === END_OF_CHAIN ? Buffer.alloc(0) : read(root.start);

  const streams = new Map<string, Buffer>();
  for (const e of entries) {
    if (e.type !== 2) continue;
    let data: Buffer;
    if (e.size < cutoff) {
      data = Buffer.concat(
        chain(e.start, miniFat).map((id) => {
          if ((id + 1) * miniSize > miniStream.length) throw malformed('a mini sector past the end');
          return miniStream.subarray(id * miniSize, (id + 1) * miniSize);
        }),
      );
    } else data = read(e.start);
    if (data.length < e.size) throw malformed(`the "${e.name}" stream is cut short`);
    streams.set(e.name, data.subarray(0, e.size));
  }
  return streams;
}
