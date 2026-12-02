export interface VideoInfo {
  duration: number;
  width: number;
  height: number;
}
export interface VideoFrame {
  /** Seconds from the start of the video. */ time: number;
  jpeg: Buffer;
}

/** One opened video. Close it when done; it holds the whole file in memory. */
export interface VideoSession {
  info: VideoInfo;
  /** Still pictures at the given moments, longest side at most maxSide pixels. */
  frames(times: number[], maxSide: number): Promise<VideoFrame[]>;
  /** One picture with the frames at the given moments laid out in a grid, each labeled with its time. */
  sheet(times: number[]): Promise<Buffer>;
  close(): void;
}

/**
 * Decodes a video on this computer. The app supplies one backed by its own
 * video decoder; nothing is sent anywhere. Absent in most tests.
 */
export type VideoOpener = (bytes: Buffer, fileName: string) => Promise<VideoSession>;

/** Evenly spaced moments across [start, end), at most `max` of them and no closer together than `minGap` seconds. */
export function spreadTimes(start: number, end: number, max: number, minGap = 0): number[] {
  const span = end - start;
  if (!(span > 0) || max < 1) return [Math.max(0, start)];
  const step = Math.max(minGap, span / max);
  const times: number[] = [];
  // Half a step in, so the first and last pictures are not the fade-in and the final frame.
  for (let t = start + Math.min(step, span) / 2; t < end && times.length < max; t += step) {
    times.push(Number(t.toFixed(2)));
  }
  return times;
}

export async function withVideo<T>(
  open: VideoOpener,
  bytes: Buffer,
  fileName: string,
  use: (v: VideoSession) => Promise<T>,
): Promise<T> {
  const session = await open(bytes, fileName);
  try {
    return await use(session);
  } finally {
    session.close();
  }
}
