import path from 'node:path';
import type { EvidenceRecord, ImageRef } from '../../shared/types';
import type { EvidenceStore } from '../evidence';
import { IMAGE_EXT, pdfPageImage, VIDEO_EXT } from '../extract';
import { detectType } from './metadata';
import { spreadTimes, withVideo } from './video';

export interface ModelImage {
  mediaType: string;
  base64: string;
}
/** Shrinks and re-encodes a picture for a model. Returns null when the bytes are not a picture it can decode. */
export type PrepareImage = (
  bytes: Buffer,
  /** The long side to shrink to, in pixels; the full reading size when absent. */
  longSide?: number,
) => { mediaType: string; bytes: Buffer } | null | Promise<{ mediaType: string; bytes: Buffer } | null>;

export const imageKey = (ref: ImageRef) =>
  `${ref.evidenceId}#${ref.page ?? ''}${ref.atSeconds !== undefined ? `@${ref.atSeconds}` : ''}${ref.sheet ? `~${ref.sheet.start}-${ref.sheet.end}x${ref.sheet.count}` : ''}${ref.size ? `^${ref.size}` : ''}`;

/** The moments shown on a sheet of frames. */
export const sheetTimes = (sheet: NonNullable<ImageRef['sheet']>) => spreadTimes(sheet.start, sheet.end, sheet.count);

/** The long side of a survey-size picture, in pixels: enough to tell what a page is, not to read handwriting. */
export const SMALL_LONG_SIDE = 768;

const MAX_RAW_BYTES = 4 * 1024 * 1024;

/** The picture a reference points at, ready to show to a model. Throws when there is none. */
export async function evidenceImage(
  evidence: EvidenceStore,
  rec: EvidenceRecord,
  ref: Omit<ImageRef, 'evidenceId'>,
  prepare?: PrepareImage,
): Promise<ModelImage> {
  const ext = path.extname(rec.name).toLowerCase();
  const { page } = ref;
  await evidence.ensure(rec);
  let bytes: Buffer;
  if (VIDEO_EXT.has(ext) || ref.atSeconds !== undefined || ref.sheet) {
    const open = evidence.video;
    if (!open) throw new Error('Videos cannot be decoded in this session.');
    if (!VIDEO_EXT.has(ext)) throw new Error(`"${rec.name}" is not a video.`);
    const { sheet } = ref;
    const at = ref.atSeconds ?? 0;
    // Already a JPEG of a size models accept, so it goes out as it is.
    const jpeg = await evidence.derived(
      rec,
      sheet ? `sheet-${sheet.start}-${sheet.end}-${sheet.count}.jpg` : `frame-${Math.round(at * 1000)}.jpg`,
      (video) =>
        withVideo(open, video, rec.name, async (v) => {
          if (sheet) return v.sheet(sheetTimes(sheet));
          if (at > v.info.duration)
            throw new Error(
              `"${rec.name}" is ${v.info.duration.toFixed(1)} seconds long; there is no frame at ${at} seconds.`,
            );
          return (await v.frames([at], 1568))[0].jpeg;
        }),
    );
    return { mediaType: 'image/jpeg', base64: jpeg.toString('base64') };
  }
  if (ext === '.pdf') {
    const image = await pdfPageImage(evidence.readVerified(rec), page ?? 1);
    if (!image)
      throw new Error(`Page ${page ?? 1} of "${rec.name}" has no picture on it. Use read_pages for its text.`);
    bytes = image;
  } else if (evidence.isHeicPhoto(rec)) {
    // Models do not take HEIC: they are shown the PNG copy of the main picture.
    bytes = evidence.readVerified(await evidence.pictureCopy(rec));
  } else if (IMAGE_EXT.has(ext) || ['jpeg', 'png', 'webp', 'gif'].includes(detectType(evidence.readVerified(rec)))) {
    bytes = evidence.readVerified(rec);
  } else {
    throw new Error(`"${rec.name}" is not a picture, a PDF or a video.`);
  }
  const prepared = await prepare?.(bytes, ref.size === 'small' ? SMALL_LONG_SIDE : undefined);
  if (prepared) return { mediaType: prepared.mediaType, base64: prepared.bytes.toString('base64') };
  const type = detectType(bytes);
  if (!['jpeg', 'png', 'webp', 'gif'].includes(type) || bytes.length > MAX_RAW_BYTES) {
    throw new Error(`"${rec.name}" could not be converted into a picture the model accepts.`);
  }
  return { mediaType: `image/${type}`, base64: bytes.toString('base64') };
}
