import type { ImageRef } from '../../shared/types';
import { imageKey, type ModelImage } from '../forensics/images';
import type { ModelProvider, ModelTurn, ToolSpec } from '../models/types';

/** What the model that looks at a picture for a session is told. */
export const LOOK_PROMPT = `You look at pictures for a document reviewer's assistant, which cannot see them itself. You are shown one picture: a photograph, a screenshot, a page of a scan, or a moment of a video, from the documents of a case.
- Say what kind of picture it is, then what it shows, in plain sentences.
- Write out every word on it that can be read, exactly as written, keeping the order and the line breaks of anything laid out in lines. Handwriting too. Write [illegible] for a word that cannot be read, and mark a word you are unsure of with [?] after it.
- Describe what is not text in square brackets: [signature], [stamp: RECEIVED MAR 30 2006], [photograph of a vehicle], [redacted].
- Say where things sit on the page when it matters (top right, in the margin, over the text).
- Then answer what the assistant asked about the picture, from what is visible only. If it cannot be told from the picture, say so.
- Do not guess or add what is not there. What you write is your reading of the picture, not a quotation of a document.`;

/** The one tool the conversation refers to; it is never run, it only carries the picture. */
const SHOW: ToolSpec = {
  name: 'view_image',
  description: 'Shows the picture.',
  inputSchema: { type: 'object', properties: {} },
};

/**
 * One picture shown to a model that sees, for a session whose own model does not: what it reads there and what it
 * says to `asked`, in its words. Throws what the provider throws.
 */
export async function lookAt(
  provider: ModelProvider,
  image: ModelImage,
  ref: ImageRef,
  label: string,
  asked: string,
  signal: AbortSignal,
): Promise<{ text: string; servedModel: string }> {
  const at = new Date().toISOString();
  const turns: ModelTurn[] = [
    {
      role: 'user',
      text: `The assistant asks you to look at ${label}.${asked ? ` What it wants to know: ${asked}` : ''}`,
      by: '',
      at,
    },
    {
      role: 'assistant',
      text: '',
      toolCalls: [{ id: 'look', name: SHOW.name, input: {} }],
      profileId: '',
      model: '',
      at,
    },
    {
      role: 'tool',
      results: [{ id: 'look', name: SHOW.name, content: `${label} follows.`, isError: false, images: [ref] }],
    },
  ];
  const res = await provider.run({
    system: LOOK_PROMPT,
    turns,
    tools: [SHOW],
    images: new Map([[imageKey(ref), image]]),
    signal,
    onText: () => {},
  });
  const text = res.text.trim();
  if (res.stop === 'refusal' || !text) throw new Error('The model that looks at pictures gave no answer.');
  return { text, servedModel: res.servedModel };
}
