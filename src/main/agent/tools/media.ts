import { z } from 'zod';
import type { ImageRef, Turn } from '../../../shared/types';
import { clock } from '../../../shared/time';
import { VIDEO_EXT } from '../../extract';
import { sheetTimes } from '../../forensics/images';
import { inspectMetadata } from '../../forensics/metadata';
import { hasSoundtrack, SPEECH_LANGUAGES } from '../../forensics/speech';
import { nameKey } from '../../../shared/people';
import { PROVIDER_PRESETS } from '../../../shared/providers';
import { SPEECH_HOSTS } from '../../speechHosts';
import { modelBytes, SPEECH_MODEL } from '../../speechModel';
import { type AgentTool, defineTool, THIS_COMPUTER, type ToolKit, WithImages } from './define';

/** The model servers speech can be sent to, by company, and the model they run: for the tool's description. */
const hostNames = Object.keys(SPEECH_HOSTS)
  .map((id) => PROVIDER_PRESETS.find((p) => p.id === id)?.label ?? id)
  .join(', ');
const hostModels = [...new Set(Object.values(SPEECH_HOSTS).map((h) => h.label))].join(' or ');

/**
 * The place the reviewer last chose for writing out speech in this session, read from their own messages: an
 * answer to a question (the "question\n→ answer" blocks an answer card sends) or a whole message that is exactly
 * one place's label. An answer naming two places at once is no choice. Only the reviewer's words count, so the
 * assistant cannot choose for them.
 */
export function reviewerChoice(turns: Turn[], places: { on: string; option_label: string }[]): string | undefined {
  const byLabel = new Map(places.map((p) => [nameKey(p.option_label), p.on]));
  let chosen: string | undefined;
  for (const t of turns) {
    if (t.role !== 'user') continue;
    for (const block of t.text.split('\n\n')) {
      const arrow = block.indexOf('\n→ ');
      const answers = arrow >= 0 ? block.slice(arrow + 3).split('; ') : [block];
      const named = new Set(answers.map((a) => byLabel.get(nameKey(a))).filter((p) => p !== undefined));
      if (named.size === 1) chosen = [...named][0];
    }
  }
  return chosen;
}

// Pictures, scans, recordings and videos: looking at them, and having them written out.
export function mediaTools(kit: ToolKit): AgentTool[] {
  const { ctx, evidence, open, store } = kit;
  // How often each picture was shown in this run (the tools are made afresh for every turn). A model that has
  // had a picture dropped from its conversation can ask for the same one over and over and never answer, so a
  // third request is refused rather than asked nicely to stop.
  const shown = new Map<string, number>();
  const MOST_VIEWS = 2;

  return [
    defineTool(
      'view_image',
      'Look at a picture yourself: a photograph or screenshot acquired with open_document, the scan on one page of a ' +
        'PDF, or one moment of a video. Use it to describe what a picture shows, to read handwriting, to check OCR text ' +
        'against the original, and to look for signs of alteration such as mismatched fonts, misaligned text, erased areas ' +
        'or a pasted signature. The picture is sent to the model endpoint this review runs on. Describe only what is ' +
        'visible; what you see is your observation, not a verified quote. ' +
        'The default size is for reading text and handwriting. Use detail "small" to survey: what kind of page this is, ' +
        'whether there is a sticker or a photograph. Small pictures cost about a quarter as much, so more of them stay attached.',
      z.object({
        evidence_id: z.string(),
        page: z.number().int().min(1).optional().describe('For a PDF: which page. Omit for an image file.'),
        at_seconds: z
          .number()
          .min(0)
          .optional()
          .describe('For a video: the moment to look at, in seconds from the start.'),
        detail: z
          .enum(['page', 'small'])
          .optional()
          .describe(
            '"page" (default) is the size for reading text. "small" is for surveying, and ignored for a video.',
          ),
        look_for: z
          .string()
          .max(1000)
          .optional()
          .describe(
            'What you want to know from the picture, in a sentence. When another model looks at it for you, it answers this.',
          ),
      }),
      async ({ evidence_id, page, at_seconds, detail, look_for }) => {
        // Checked before the document is opened: a refused look is not an access, so nothing is logged for it.
        // A page looked at small may then be read at full size, so the two sizes are counted apart.
        const key = `${evidence_id}|${page ?? ''}|${at_seconds ?? ''}|${detail === 'small' ? 'small' : ''}`;
        if ((shown.get(key) ?? 0) >= MOST_VIEWS) {
          throw new Error(
            `This picture was already shown to you twice in this turn, so it is not shown again. What you noted from it stands: either answer with what you read, or tell the reviewer that this page could not be read.`,
          );
        }
        const rec = await open(evidence_id, 'view_image');
        if (!ctx.loadImage) throw new Error('Pictures cannot be shown to the model in this session.');
        const isVideo = VIDEO_EXT.has(rec.name.slice(rec.name.lastIndexOf('.')).toLowerCase());
        const ref: ImageRef = {
          evidenceId: rec.id,
          ...(isVideo ? { atSeconds: at_seconds ?? 0 } : page ? { page } : {}),
          ...(detail === 'small' && !isVideo ? { size: 'small' as const } : {}),
        };
        shown.set(key, (shown.get(key) ?? 0) + 1);
        // The session's model does not read pictures: the project's model that does looks for it.
        if (ctx.look) {
          const where = isVideo
            ? `the moment at ${clock(ref.atSeconds ?? 0)} of`
            : ref.page
              ? `page ${ref.page} of`
              : '';
          const label = `${where} "${rec.name}"`.trim();
          const seen = await ctx.look(ref, label, look_for ?? '');
          return {
            evidence_id: rec.id,
            name: rec.name,
            sha256: rec.sha256,
            ...(ref.page ? { page: ref.page } : {}),
            ...(ref.atSeconds !== undefined ? { at: clock(ref.atSeconds), at_seconds: ref.atSeconds } : {}),
            looked_at_by: seen.model,
            what_it_saw: seen.text,
            note:
              `You do not read pictures, so ${seen.model} looked at it for you; this is its reading. Say so when you rely ` +
              'on it, and do not quote it as the words of the document: where a word matters, the reviewer should check the picture.',
          };
        }
        await ctx.loadImage(ref);
        return new WithImages(
          {
            evidence_id: rec.id,
            name: rec.name,
            sha256: rec.sha256,
            ...(ref.page ? { page: ref.page } : {}),
            ...(ref.atSeconds !== undefined ? { at: clock(ref.atSeconds), at_seconds: ref.atSeconds } : {}),
            note: 'The picture follows.',
          },
          [ref],
        );
      },
    ),

    defineTool(
      'transcribe_document',
      'Have a scan or photographed document written out as a Markdown transcript in the ' +
        'layout of the original: headings, paragraphs, lists, tables, emphasis, form fields, and signatures, stamps and ' +
        "handwriting marked in brackets. It is made the way the project's settings say: from the text read by OCR, by the " +
        'model this review runs on, or from page pictures, each sent in a call of its own to a model that reads pictures. The transcript is ' +
        'kept as evidence beside the original and can be read, searched and cited like any document. Use it when a scan ' +
        'or photograph has tables, forms or a layout that plain OCR text loses, or when the reviewer asks for one. ' +
        'Not needed for a PDF that has its own text. Pages with no picture keep the text taken from the file.',
      z.object({
        evidence_id: z.string(),
        again: z
          .boolean()
          .optional()
          .describe('Make a new transcript even though one exists. Only when the reviewer asks.'),
      }),
      async ({ evidence_id, again }) => {
        const rec = await open(evidence_id, 'transcribe_document');
        if (!ctx.transcribe) throw new Error('Transcripts cannot be made in this session.');
        const existing = evidence.transcriptOf(rec);
        if (existing && !again) {
          return {
            evidence_id: existing.id,
            name: existing.name,
            sha256: existing.sha256,
            made_by: existing.derivedFrom?.engine,
            already_existed: true,
            note: 'A transcript of this document already exists. Read it with read_pages; pass again: true only if the reviewer wants a new one.',
          };
        }
        const { record, transcribed, fromFile, failed } = await ctx.transcribe(rec);
        return {
          evidence_id: record.id,
          name: record.name,
          sha256: record.sha256,
          made_by: record.derivedFrom?.engine,
          pages_transcribed: transcribed,
          ...(fromFile.length ? { pages_with_text_from_the_file: fromFile } : {}),
          ...(failed.length
            ? {
                pages_that_failed: failed,
                failed_note: 'These pages keep the earlier OCR text, marked in the transcript.',
              }
            : {}),
          note: "Read it with read_pages. It is a model's reading of the pages, not the original: when you quote it, say it is from the transcript, and check names, dates and amounts with view_image. A stamp, seal, sticker, signature or handwritten note is read as its own words with its kind named, and a quote of those words is checked as it stands; the last page of a transcript made by this app is about the transcript, not a page of the original.",
        };
      },
    ),

    defineTool(
      'transcribe_speech',
      'Write out what is said in a sound recording (MP3, WAV, M4A, OGG, FLAC) or in the soundtrack of a video, with the ' +
        'time each line was spoken. It can be done in one of two places, and the reviewer decides which. ' +
        `"this_computer": a speech recognizer (${SPEECH_MODEL.label}) on the reviewer's own computer; no sound leaves it, but ` +
        `the first time the recognizer's model (about ${Math.round(modelBytes(SPEECH_MODEL) / 1e6)} MB) is downloaded once from huggingface.co, and it takes ` +
        `about a minute for every ten minutes of recording. Or a model server the reviewer has connected (${hostNames}): ` +
        `a larger model (${hostModels}), faster and usually more accurate, but the ` +
        'pieces of the recording that hold sound are sent to that company. Call it without on and, when there is a ' +
        'choice to make and the reviewer has not made it yet, it answers with the places it can be done instead of ' +
        'starting: ask the reviewer with ask_reviewer, giving each place as an option whose label is its option_label, ' +
        'word for word. The tool reads their answer from this session and only works where they chose: on is refused ' +
        'for any other place. Once they have chosen, call it without on and it uses their choice for every recording ' +
        'in this session until they choose again. The transcript is kept as evidence beside the ' +
        'recording and can be read, searched and cited like any text document; each line starts with its times, as ' +
        '"[0:42 - 0:51]". The recognizer can mishear names and numbers, can write words nobody said over noise, and ' +
        'does not tell speakers apart.',
      z.object({
        evidence_id: z.string(),
        language: z
          .string()
          .optional()
          .describe(
            `The language spoken, as a code: ${SPEECH_LANGUAGES.map((l) => `${l.code} (${l.label})`).join(', ')}. Defaults to en. Ask the reviewer if you cannot tell.`,
          ),
        on: z
          .string()
          .optional()
          .describe(
            `Where to write it out: "${THIS_COMPUTER}", or the id of a model server from the places this tool listed. Leave it out to use the place the reviewer chose; any other place is refused.`,
          ),
        again: z
          .boolean()
          .optional()
          .describe(
            'Make a new transcript even though one exists. Only when the reviewer asks, or the first was made in the wrong language.',
          ),
      }),
      async ({ evidence_id, language, on, again }) => {
        const rec = await open(evidence_id, 'transcribe_speech');
        if (!ctx.transcribeSpeech || !ctx.speechPlaces)
          throw new Error('Speech cannot be written out in this session.');
        if (!hasSoundtrack(rec.name)) throw new Error(`"${rec.name}" is not a sound recording or a video.`);
        const existing = evidence.speechTranscriptOf(rec);
        if (existing && !again) {
          return {
            evidence_id: existing.id,
            name: existing.name,
            sha256: existing.sha256,
            made_by: existing.derivedFrom?.engine,
            already_existed: true,
            note: 'A speech transcript of this recording already exists. Read it with read_pages; pass again: true only if the reviewer wants a new one.',
          };
        }
        const places = ctx.speechPlaces();
        const local = places.thisComputer;
        const choices = [
          {
            on: THIS_COMPUTER,
            option_label: 'On this computer',
            what: `${local.model}, on the reviewer's computer. No sound leaves it.`,
            ...(local.ready
              ? {}
              : {
                  first_downloads: `The speech model, about ${Math.round(local.downloadBytes / 1e6)} MB, once, from ${local.source}. Nothing about the reviewer or the documents is sent.`,
                }),
          },
          ...places.servers.map((s) => ({
            on: s.id,
            option_label: `On ${s.host}'s servers, through "${s.name}"`,
            what: `${s.model}, on ${s.host}'s servers, through the connection "${s.name}". Faster and usually more accurate; the pieces of the recording that hold sound are sent to ${s.host}.`,
          })),
        ];
        if (on !== undefined && !choices.some((c) => c.on === on)) {
          throw new Error(
            `"${on}" is not a place speech can be written out. Use one of: ${choices.map((c) => c.on).join(', ')}.`,
          );
        }
        let place: string | undefined;
        if (local.ready && places.servers.length === 0) {
          // Nothing to decide: the only place is this computer, the model is already here, and nothing is sent or fetched.
          place = THIS_COMPUTER;
        } else {
          const chosen = reviewerChoice(store.loadChat(ctx.chatId).turns, choices);
          if (on !== undefined && on !== chosen) {
            const label = choices.find((c) => c.on === on)!.option_label;
            const last = choices.find((c) => c.on === chosen)?.option_label;
            throw new Error(
              `The reviewer has not chosen "${label}" in this session${last ? `: their choice is "${last}". Leave on out to use it, or` : '. Nothing was written out.'} ` +
                'ask them with ask_reviewer, giving each place as an option labeled with its option_label word for word. ' +
                `The places: ${choices.map((c) => `"${c.option_label}" (${c.what}${'first_downloads' in c ? ` First downloads: ${c.first_downloads}` : ''})`).join('; ')}.`,
            );
          }
          place = chosen;
          if (!place) {
            return {
              evidence_id: rec.id,
              name: rec.name,
              started: false,
              needs_reviewer_choice: true,
              where_it_can_be_done: choices,
              note:
                'Nothing was written out yet. Ask the reviewer with ask_reviewer where to do it: one question, with one ' +
                'option for each place above, labeled with its option_label word for word and described by what it ' +
                'sends or downloads. Their answer is read from this session; then call again, without on.',
            };
          }
        }
        const { record, result } = await ctx.transcribeSpeech(rec, language ?? 'en', place);
        return {
          evidence_id: record.id,
          name: record.name,
          sha256: record.sha256,
          made_by: record.derivedFrom?.engine,
          ...(place === THIS_COMPUTER && !local.ready ? { speech_model_downloaded: true } : {}),
          recording_seconds: Math.round(result.duration),
          lines: result.segments.length,
          ...(result.quietSeconds >= 1 ? { seconds_too_quiet_to_hold_speech: Math.round(result.quietSeconds) } : {}),
          note: "Read it with read_pages. It is a recognizer's hearing of the recording, not the recording: when you quote it, say it is from the speech transcript, give the time, and tell the reviewer to listen to that moment before relying on a name, a number or an exact wording. It does not say who is speaking; do not guess.",
        };
      },
    ),

    defineTool(
      'video_overview',
      'See what a video shows: one picture with frames spread evenly across the video (or across the part between ' +
        'start_seconds and end_seconds), each labeled with its time. Use it first on any video, then narrow the range to ' +
        'look closer at a part, or use view_image with at_seconds for one moment at full size. The picture is sent to the ' +
        'model endpoint this review runs on. Frames between the ones shown are not seen, and sound is not examined, so ' +
        'say which moments you looked at.',
      z.object({
        evidence_id: z.string(),
        start_seconds: z.number().min(0).optional(),
        end_seconds: z.number().min(0).optional(),
        frames: z.number().int().min(2).max(16).optional().describe('How many frames to show. Default 12.'),
      }),
      async ({ evidence_id, start_seconds, end_seconds, frames }) => {
        const rec = await open(evidence_id, 'video_overview');
        if (!ctx.loadImage) throw new Error('Pictures cannot be shown to the model in this session.');
        const report = await inspectMetadata(evidence.readVerified(rec), rec.name);
        const known = Number(report.fields['Duration (seconds)']);
        const text = await evidence.text(rec).catch(() => null);
        // The container's own duration when it states one; otherwise the span the text samples covered.
        const duration = known > 0 ? known : text?.times?.length ? text.times[text.times.length - 1] + 1 : 0;
        if (!(duration > 0) && end_seconds === undefined) {
          throw new Error(
            'The length of this video is not recorded in the file. Pass end_seconds to say how far to look.',
          );
        }
        const start = Math.min(start_seconds ?? 0, Math.max(0, duration - 0.1));
        const end = Math.max(start + 0.1, duration > 0 ? Math.min(end_seconds ?? duration, duration) : end_seconds!);
        const sheet = { start: Number(start.toFixed(2)), end: Number(end.toFixed(2)), count: frames ?? 12 };
        const ref: ImageRef = { evidenceId: rec.id, sheet };
        await ctx.loadImage(ref);
        return new WithImages(
          {
            evidence_id: rec.id,
            name: rec.name,
            sha256: rec.sha256,
            ...(duration > 0 ? { duration: clock(duration), duration_seconds: duration } : {}),
            frames_shown_at_seconds: sheetTimes(sheet),
            note: 'The picture follows: frames in reading order, left to right then top to bottom, each labeled with its time.',
          },
          [ref],
        );
      },
    ),
  ];
}
