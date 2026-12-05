import { errorText } from '../shared/text';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The speech model: which files it is made of, where they come from, and the fingerprint each must
 * have. It does not ship with the app. The first transcript asks before fetching it, once, and from
 * then on nothing about speech touches the network. A file that does not match its fingerprint is
 * never used.
 */
export interface SpeechModel {
  id: string;
  /** What it is called on screen and on every transcript it makes. */
  label: string;
  /** Where the files are published, and the exact revision they are taken from. */
  repo: string;
  revision: string;
  files: { path: string; size: number; sha256: string }[];
  /** What it is called in messages about it ("the search model"); the speech model when not said. */
  noun?: string;
}

/** OpenAI's Whisper "base", multilingual, as converted to ONNX by the onnx-community project. MIT licence. */
export const SPEECH_MODEL: SpeechModel = {
  id: 'whisper-base',
  label: 'Whisper base',
  repo: 'onnx-community/whisper-base',
  revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
  files: [
    { path: 'config.json', size: 2243, sha256: 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b' },
    {
      path: 'generation_config.json',
      size: 3832,
      sha256: '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0',
    },
    {
      path: 'preprocessor_config.json',
      size: 339,
      sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
    },
    {
      path: 'tokenizer.json',
      size: 2480466,
      sha256: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
    },
    {
      path: 'tokenizer_config.json',
      size: 282682,
      sha256: '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573',
    },
    {
      path: 'onnx/encoder_model.onnx',
      size: 82468078,
      sha256: 'a9f3b752833b49e880dec91ee5b6d936112be7c3ea07c221024ba493439f46fe',
    },
    {
      path: 'onnx/decoder_model_merged_quantized.onnx',
      size: 53693315,
      sha256: 'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b',
    },
  ],
};

export const modelBytes = (model: SpeechModel): number => model.files.reduce((n, f) => n + f.size, 0);
export const modelFileUrl = (model: SpeechModel, file: string): string =>
  `https://huggingface.co/${model.repo}/resolve/${model.revision}/${file}`;

function sha256OfFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    fs.createReadStream(file)
      .on('data', (d) => hash.update(d))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject);
  });
}

/** Whether every file is in the folder with the size it should have. Quick; fingerprints are checked by verifySpeechModel. */
export function speechModelPresent(dir: string, model: SpeechModel = SPEECH_MODEL): boolean {
  return model.files.every((f) => {
    try {
      return fs.statSync(path.join(dir, model.id, f.path)).size === f.size;
    } catch {
      return false;
    }
  });
}

/** Checks every file against its fingerprint. Throws, naming the file, if one is missing or is not what it should be. */
export async function verifySpeechModel(dir: string, model: SpeechModel = SPEECH_MODEL): Promise<void> {
  for (const f of model.files) {
    const file = path.join(dir, model.id, f.path);
    if (!fs.existsSync(file))
      throw new Error(
        `The ${model.noun ?? 'speech model'} is incomplete: "${f.path}" is missing from ${path.join(dir, model.id)}.`,
      );
    if ((await sha256OfFile(file)) !== f.sha256) {
      throw new Error(
        `The ${model.noun ?? 'speech model'} file "${f.path}" in ${path.join(dir, model.id)} does not match its expected SHA-256 and will not be used. Delete the folder and download the model again.`,
      );
    }
  }
}

export type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/**
 * Fetches the files that are not already there, each to a temporary name, and puts a file in place
 * only once its fingerprint matches. Safe to run again after it was interrupted.
 */
export async function downloadSpeechModel(
  dir: string,
  options: {
    fetch: Fetch;
    signal?: AbortSignal;
    onProgress?(doneBytes: number, totalBytes: number): void;
    model?: SpeechModel;
  },
): Promise<void> {
  const model = options.model ?? SPEECH_MODEL;
  const total = modelBytes(model);
  let done = 0;
  for (const f of model.files) {
    const file = path.join(dir, model.id, f.path);
    if (fs.existsSync(file) && fs.statSync(file).size === f.size && (await sha256OfFile(file)) === f.sha256) {
      done += f.size;
      options.onProgress?.(done, total);
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const part = `${file}.part`;
    let res: Response;
    try {
      res = await options.fetch(modelFileUrl(model, f.path), { signal: options.signal });
    } catch (err) {
      if (options.signal?.aborted) throw new Error('The download was cancelled.', { cause: err });
      throw new Error(
        `The ${model.noun ?? 'speech model'} could not be downloaded (${errorText(err)}). Check the internet connection and try again.`,
        { cause: err },
      );
    }
    if (!res.ok || !res.body)
      throw new Error(
        `The ${model.noun ?? 'speech model'} could not be downloaded: huggingface.co answered ${res.status} for "${f.path}".`,
      );
    const hash = createHash('sha256');
    const out = fs.createWriteStream(part);
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { done: finished, value } = await reader.read();
        if (finished) break;
        hash.update(value);
        if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
        done += value.length;
        options.onProgress?.(Math.min(done, total), total);
      }
      await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
    } catch (err) {
      out.destroy();
      fs.rmSync(part, { force: true });
      if (options.signal?.aborted) throw new Error('The download was cancelled.', { cause: err });
      throw new Error(
        `The download of the ${model.noun ?? 'speech model'} stopped part way (${errorText(err)}). Try again: files already fetched are kept.`,
        { cause: err },
      );
    }
    if (hash.digest('hex') !== f.sha256) {
      fs.rmSync(part, { force: true });
      throw new Error(
        `What was downloaded for "${f.path}" does not match the fingerprint the app expects, so it was thrown away. Nothing was installed from it.`,
      );
    }
    fs.renameSync(part, file);
  }
}
