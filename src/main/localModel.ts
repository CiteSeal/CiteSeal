import path from 'node:path';
import type { Llama, LlamaContext, LlamaContextSequence, LlamaModel } from 'node-llama-cpp';
import { EMBEDDED_WINDOW } from '../shared/context';
import { type SpeechModel, speechModelPresent, verifySpeechModel } from './speechModel';

/**
 * The model built into the app: Qwen3.5 0.8B, quantized to 4 bits, run by llama.cpp (through node-llama-cpp)
 * inside the engine process. It does not ship with the app. It is downloaded once, after the person agrees,
 * and checked against its fingerprint before it is first loaded; from then on nothing about it touches the
 * network. It is downloaded and verified like the speech model (speechModel.ts).
 */
export const LOCAL_MODEL: SpeechModel = {
  id: 'qwen3.5-0.8b-q4_0',
  label: 'Qwen3.5 0.8B',
  noun: 'built-in model',
  repo: 'ggml-org/Qwen3.5-0.8B-GGUF',
  revision: '1c0b5292de5ccd62235595d1557c0d70d46c3d9d',
  files: [
    {
      path: 'Qwen3.5-0.8B-Q4_0.gguf',
      size: 563036064,
      sha256: '57d1997790d1744fba5b40a7317df71ea5e2acee28c47e78f0cce39c0703f8cf',
    },
  ],
};

export const localModelFile = (dir: string): string => path.join(dir, LOCAL_MODEL.id, LOCAL_MODEL.files[0].path);
export const localModelPresent = (dir: string): boolean => speechModelPresent(dir, LOCAL_MODEL);

/** node-llama-cpp is published only as an ES module; the engine is built as CommonJS, so it is loaded with import(). */
type NodeLlamaCpp = typeof import('node-llama-cpp');

/**
 * The model, loaded once and kept, and one context for it. Only one answer is written at a time: a second
 * session asking at the same moment waits its turn. A context is made for the window a profile asks for, and
 * made again only when another size is asked for.
 */
export class LocalModelRuntime {
  private lib: Promise<NodeLlamaCpp> | null = null;
  private loaded: Promise<{ llama: Llama; model: LlamaModel }> | null = null;
  private context: { size: number; ctx: LlamaContext; sequence: LlamaContextSequence } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir: string) {}

  library(): Promise<NodeLlamaCpp> {
    this.lib ??= import('node-llama-cpp');
    return this.lib;
  }

  private load(): Promise<{ llama: Llama; model: LlamaModel }> {
    this.loaded ??= (async () => {
      if (!localModelPresent(this.dir))
        throw new Error(
          `The built-in model is not on this computer yet. Download it under Settings › AI models (${LOCAL_MODEL.label}, about ${Math.round(LOCAL_MODEL.files[0].size / 1e6)} MB).`,
        );
      await verifySpeechModel(this.dir, LOCAL_MODEL);
      const { getLlama } = await this.library();
      // Prebuilt binaries only: the app never compiles llama.cpp on the reviewer's computer.
      const llama = await getLlama({ build: 'never', progressLogs: false, logLevel: 'error' as never });
      const model = await llama.loadModel({ modelPath: localModelFile(this.dir) });
      return { llama, model };
    })().catch((err: unknown) => {
      this.loaded = null;
      throw err;
    });
    return this.loaded;
  }

  /**
   * Runs `work` with the model and a context of `size` tokens, after any answer already being written. The one
   * sequence is kept between answers, so the part of a conversation the model has already read is not read again.
   */
  use<T>(
    size: number | undefined,
    work: (lib: NodeLlamaCpp, ctx: LlamaContext, sequence: LlamaContextSequence) => Promise<T>,
  ): Promise<T> {
    const turn = this.queue.then(async () => {
      const lib = await this.library();
      const { model } = await this.load();
      const want = size ?? EMBEDDED_WINDOW;
      if (this.context?.size !== want) {
        await this.context?.ctx.dispose();
        this.context = null;
        const ctx = await model.createContext({ contextSize: Math.min(want, model.trainContextSize), sequences: 1 });
        this.context = { size: want, ctx, sequence: ctx.getSequence() };
      }
      return work(lib, this.context.ctx, this.context.sequence);
    });
    this.queue = turn.catch(() => {});
    return turn;
  }

  /** Lets go of the model and its memory, as when the app quits. */
  async close(): Promise<void> {
    await this.queue;
    await this.context?.ctx.dispose();
    this.context = null;
    const loaded = await this.loaded?.catch(() => null);
    this.loaded = null;
    await loaded?.model.dispose();
    await loaded?.llama.dispose();
  }
}

let runtime: LocalModelRuntime | null = null;

/** Where the built-in model is kept, set once when the engine starts. Without it the built-in model cannot run. */
export function setLocalModelDir(dir: string): void {
  if (runtime) void runtime.close();
  runtime = new LocalModelRuntime(dir);
}

export function localRuntime(): LocalModelRuntime {
  if (!runtime) throw new Error('The built-in model cannot be run in this session.');
  return runtime;
}

export async function closeLocalModel(): Promise<void> {
  await runtime?.close();
}
