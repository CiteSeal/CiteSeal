import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import type { SpeechPlaces } from '../src/main/agent/tools/define';
import { reviewerChoice } from '../src/main/agent/tools/media';
import type { Store } from '../src/main/store';
import {
  placeSegments,
  planPieces,
  QUIET_RMS,
  type SpeechRecogniser,
  speechTranscriptText,
  stamp,
  transcribeSpeech,
} from '../src/main/forensics/speech';
import { downloadSpeechModel, type SpeechModel, speechModelPresent, verifySpeechModel } from '../src/main/speechModel';
import { describeAudit } from '../src/shared/auditText';
import { fixture, tempDir } from './helpers';

describe('cutting a recording into pieces for the recogniser', () => {
  const step = 0.1;
  it('keeps a short recording whole', () => {
    expect(planPieces(new Array(110).fill(0.1), step, 11)).toEqual([{ start: 0, end: 11, quiet: false }]);
  });

  it('cuts in the quietest moment of the last third of each piece, never past 28 seconds', () => {
    const loud = new Array(700).fill(0.2);
    loud[230] = 0.001; // a pause at 23 seconds
    const pieces = planPieces(loud, step, 70);
    expect(pieces[0]).toEqual({ start: 0, end: 23.05, quiet: false });
    for (const p of pieces) expect(p.end - p.start).toBeLessThanOrEqual(28);
    expect(pieces.at(-1)!.end).toBe(70);
    // Nothing is left out and nothing is heard twice.
    for (let i = 1; i < pieces.length; i++) expect(pieces[i].start).toBe(pieces[i - 1].end);
  });

  it('marks a stretch with no sound above a whisper, so it is never given to the recogniser', () => {
    const loudness = [...new Array(280).fill(QUIET_RMS / 10), ...new Array(100).fill(0.2)];
    expect(planPieces(loudness, step, 38)).toEqual([
      { start: 0, end: 27.7, quiet: true },
      { start: 27.7, end: 38, quiet: false },
    ]);
    // A long pause in the middle is set aside too, with a little of it kept on each side of the speech.
    const paused = [
      ...new Array(100).fill(0.2),
      ...new Array(400).fill(0),
      ...new Array(100).fill(0.2),
      ...new Array(50).fill(0),
    ];
    expect(planPieces(paused, step, 65)).toEqual([
      { start: 0, end: 10.3, quiet: false },
      { start: 10.3, end: 49.7, quiet: true },
      { start: 49.7, end: 60.3, quiet: false },
      { start: 60.3, end: 65, quiet: true },
    ]);
    // A short pause is part of ordinary speech and stays with it.
    const breath = [...new Array(50).fill(0.2), ...new Array(10).fill(0), ...new Array(50).fill(0.2)];
    expect(planPieces(breath, step, 11)).toEqual([{ start: 0, end: 11, quiet: false }]);
  });
});

describe('placing what was heard in the recording', () => {
  it('adds the start of the piece, closes an open end at the end of the piece and drops empty lines', () => {
    const piece = { start: 60, end: 85, quiet: false };
    expect(
      placeSegments(piece, [
        { timestamp: [0, 4.2], text: ' We agreed to delay  the shipment.' },
        { timestamp: [4.2, 5], text: '   ' },
        { timestamp: [20, null], text: ' He signed the form' },
        { timestamp: [29, 31], text: ' late' },
      ]),
    ).toEqual([
      { start: 60, end: 64.2, text: 'We agreed to delay the shipment.' },
      { start: 80, end: 85, text: 'He signed the form' },
      { start: 85, end: 85, text: 'late' },
    ]);
  });

  it('writes times the same way on every line', () => {
    expect(stamp(65, false)).toBe('1:05');
    expect(stamp(65, true)).toBe('0:01:05');
    expect(stamp(3725, true)).toBe('1:02:05');
  });
});

const rec = { name: 'call.m4a', sha256: 'ab'.repeat(32) } as never;

describe('the stored speech transcript', () => {
  it('says what it is, how far to trust it, and gives a time on every line', () => {
    const text = speechTranscriptText(
      rec,
      'Whisper base, on this computer',
      'en',
      {
        duration: 95,
        quietSeconds: 20,
        segments: [
          { start: 0, end: 8.6, text: 'The invoice was sent to Meridian Holdings.' },
          { start: 42, end: 51, text: 'Nobody replied.' },
        ],
      },
      '2026-11-30T10:00:00.000Z',
    );
    expect(text).toContain('Speech transcript of "call.m4a"');
    expect(text).toContain(`Made from the file with SHA-256 ${'ab'.repeat(32)}`);
    expect(text).toContain(
      'Recognizer: Whisper base, on this computer, 2026-11-30T10:00:00.000Z. Language set to English.',
    );
    expect(text).toContain('The recording runs 1:35. 0:20 of it was too quiet to hold speech and was skipped.');
    expect(text).toContain('It does not say who is speaking.');
    expect(text).toContain(
      '\n[0:00 - 0:08] The invoice was sent to Meridian Holdings.\n[0:42 - 0:51] Nobody replied.\n',
    );
  });

  it('says so when nothing was said', () => {
    expect(
      speechTranscriptText(rec, 'Whisper base', 'pt', { duration: 12, quietSeconds: 12, segments: [] }, 'now'),
    ).toContain('[No speech was recognised in this recording.]');
  });
});

describe('making a speech transcript', () => {
  const heard: SpeechRecogniser = async (_bytes, _name, options) => {
    options.onProgress?.(0, 30, 'Writing out the speech');
    return {
      duration: 30,
      quietSeconds: 0,
      segments: [{ start: 1, end: 6, text: 'We agreed to delay the shipment.' }],
    };
  };
  const here = { ready: true, model: 'Whisper base', downloadBytes: 132_000_000, source: 'huggingface.co/x' };
  const setup = (places: SpeechPlaces = { thisComputer: here, servers: [] }) => {
    const fx = fixture();
    fx.drive.put(
      '/Case/call.m4a',
      Buffer.from([0, 0, 0, 32, 102, 116, 121, 112, 77, 52, 65, 32, 0, 0, 0, 0, 255, 241]),
    );
    const calls: string[] = [];
    const on: string[] = [];
    const tools = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'M / m',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
      speechPlaces: () => places,
      transcribeSpeech: (r, language, where) => {
        calls.push(language);
        on.push(where);
        return transcribeSpeech({ evidence: fx.evidence, recognise: heard }, r, 'agent:mem_1', {
          engine: 'Whisper base, on this computer',
          language,
        });
      },
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    const open = async (file: string) =>
      /"evidence_id":\s*"([^"]+)"/.exec(await tool('open_document').execute({ source_id: 'src_1', file_id: file }))![1];
    return { ...fx, tool, open, calls, on };
  };

  it('keeps it as a text document under the recording, readable and citable with its times', async () => {
    const { tool, open, store, audit, evidence, project, calls, on } = setup();
    const id = await open('/Case/call.m4a');
    const out = JSON.parse(await tool('transcribe_speech').execute({ evidence_id: id })) as {
      evidence_id: string;
      lines: number;
    };
    expect(out.lines).toBe(1);
    expect(calls).toEqual(['en']);
    // Nothing to decide: the model is here and no server is connected, so it was done on this computer.
    expect(on).toEqual(['this_computer']);
    const made = store.db.evidence.find((e) => e.id === out.evidence_id)!;
    expect(made).toMatchObject({
      name: 'call.m4a.speech.txt',
      derivedFrom: { evidenceId: id, method: 'speech-transcript', engine: 'Whisper base, on this computer' },
    });
    const derive = audit
      .readAll()
      .find((e) => e.action === 'evidence.derive' && (e.detail as { method: string }).method === 'speech-transcript')!;
    expect(describeAudit(derive, { member: () => 'Rey', evidence: () => 'call.m4a' })).toContain(
      'a transcript of the speech, written by Whisper base, on this computer',
    );

    const read = await tool('read_pages').execute({ evidence_id: made.id, start_page: 1 });
    expect(read).toContain('[0:01 - 0:06] We agreed to delay the shipment.');
    await tool('record_finding').execute({
      title: 'Shipment delayed by agreement',
      summary: 'The speaker says the delay was agreed.',
      severity: 'low',
      citations: [{ evidence_id: made.id, page: 1, quote: '[0:01 - 0:06] We agreed to delay the shipment.' }],
    });
    expect(store.db.findings[0].citations[0]).toMatchObject({ evidenceId: made.id });
    expect(await evidence.verifyAll(project.id)).toEqual({ checked: 2, failed: [], unreachable: 0 });

    // Asked again, the one already made is returned; a new one only when asked for.
    expect(JSON.parse(await tool('transcribe_speech').execute({ evidence_id: id }))).toMatchObject({
      evidence_id: made.id,
      already_existed: true,
    });
    await tool('transcribe_speech').execute({ evidence_id: id, language: 'pt', again: true });
    expect(calls).toEqual(['en', 'pt']);
  });

  it('refuses a file that has no sound, and a copy the app made', async () => {
    const { tool, open, evidence, store } = setup();
    const text = await open('/Case/contract.txt');
    await expect(tool('transcribe_speech').execute({ evidence_id: text })).rejects.toThrow(
      /not a sound recording or a video/,
    );
    const id = await open('/Case/call.m4a');
    const made = (
      await transcribeSpeech(
        { evidence, recognise: heard },
        store.db.evidence.find((e) => e.id === id)!,
        'mem_1',
        { engine: 'W', language: 'en' },
      )
    ).record;
    await expect(
      transcribeSpeech({ evidence, recognise: heard }, made, 'mem_1', { engine: 'W', language: 'en' }),
    ).rejects.toThrow(/Transcribe the original/);
  });

  /** The reviewer's answer on the question card, as the card sends it. */
  const answer = (store: Store, label: string) => {
    const chat = store.loadChat('chat_1');
    chat.turns.push({ role: 'user', text: `Where should the speech be written out?\n→ ${label}`, by: 'mem_1', at: '' });
    store.saveChat(chat);
  };
  const groq = { id: 'prof_groq', name: 'Groq', host: 'Groq', model: 'Whisper large v3 turbo' };

  it('asks where to do it when a model server could, and works only where the reviewer chose', async () => {
    const { tool, open, calls, on, store } = setup({ thisComputer: here, servers: [groq] });
    const id = await open('/Case/call.m4a');
    const asked = JSON.parse(await tool('transcribe_speech').execute({ evidence_id: id }));
    expect(asked).toMatchObject({ started: false, needs_reviewer_choice: true });
    expect(asked.where_it_can_be_done.map((c: { option_label: string }) => c.option_label)).toEqual([
      'On this computer',
      'On Groq\'s servers, through "Groq"',
    ]);
    expect(asked.where_it_can_be_done[1].what).toMatch(/sent to Groq/);

    // The assistant cannot pick a place the reviewer has not.
    await expect(tool('transcribe_speech').execute({ evidence_id: id, on: 'prof_groq' })).rejects.toThrow(
      /has not chosen "On Groq's servers, through "Groq"" in this session\. Nothing was written out/,
    );
    await expect(tool('transcribe_speech').execute({ evidence_id: id, on: 'prof_other' })).rejects.toThrow(
      /not a place speech can be written out/,
    );
    expect(calls).toEqual([]);

    answer(store, 'On Groq\'s servers, through "Groq"');
    await expect(tool('transcribe_speech').execute({ evidence_id: id, on: 'this_computer' })).rejects.toThrow(
      /their choice is "On Groq's servers, through "Groq""/,
    );
    const out = JSON.parse(await tool('transcribe_speech').execute({ evidence_id: id }));
    expect(out.lines).toBe(1);
    expect(on).toEqual(['prof_groq']);

    // A later answer replaces it.
    answer(store, 'on this computer');
    await tool('transcribe_speech').execute({ evidence_id: id, again: true });
    expect(on).toEqual(['prof_groq', 'this_computer']);
  });

  it('asks before fetching the speech model, and fetches it as part of the job once this computer is chosen', async () => {
    const { tool, open, on, store } = setup({ thisComputer: { ...here, ready: false }, servers: [] });
    const id = await open('/Case/call.m4a');
    const asked = JSON.parse(await tool('transcribe_speech').execute({ evidence_id: id }));
    expect(asked.needs_reviewer_choice).toBe(true);
    expect(asked.where_it_can_be_done).toEqual([
      expect.objectContaining({ on: 'this_computer', first_downloads: expect.stringMatching(/132 MB, once/) }),
    ]);
    await expect(tool('transcribe_speech').execute({ evidence_id: id, on: 'this_computer' })).rejects.toThrow(
      /has not chosen/,
    );
    answer(store, 'On this computer');
    const out = JSON.parse(await tool('transcribe_speech').execute({ evidence_id: id }));
    expect(out).toMatchObject({ speech_model_downloaded: true, lines: 1 });
    expect(on).toEqual(['this_computer']);
  });

  it('reads a choice only from the reviewer, and not from an answer that names two places', () => {
    const places = [
      { on: 'this_computer', option_label: 'On this computer' },
      { on: 'prof_groq', option_label: 'On Groq\'s servers, through "Groq"' },
    ];
    const user = (text: string) => ({ role: 'user' as const, text, by: 'mem_1', at: '' });
    expect(
      reviewerChoice([user('Q?\n→ On this computer; On Groq\'s servers, through "Groq"')], places),
    ).toBeUndefined();
    expect(
      reviewerChoice(
        [
          {
            role: 'assistant',
            text: 'On Groq\'s servers, through "Groq"',
            toolCalls: [],
            profileId: 'p',
            model: 'm',
            at: '',
          },
          user('Go ahead'),
        ],
        places,
      ),
    ).toBeUndefined();
    expect(reviewerChoice([user('Other question\n→ Yes\n\nWhere?\n→ On this computer')], places)).toBe('this_computer');
  });

  it('tells the assistant a recording has to be written out before it can be read', async () => {
    const { tool, open } = setup();
    const id = await open('/Case/call.m4a');
    await expect(tool('read_pages').execute({ evidence_id: id, start_page: 1 })).rejects.toThrow(/transcribe_speech/);
  });
});

describe('the speech model', () => {
  const content = { 'config.json': Buffer.from('{"a":1}'), 'onnx/model.onnx': Buffer.alloc(5000, 7) };
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const model: SpeechModel = {
    id: 'tiny',
    label: 'Tiny',
    repo: 'someone/tiny',
    revision: 'abc123',
    files: Object.entries(content).map(([p, b]) => ({ path: p, size: b.length, sha256: sha(b) })),
  };
  const serve =
    (files: Record<string, Buffer>, asked: string[] = []) =>
    async (url: string) => {
      asked.push(url);
      const name = url.split('/resolve/abc123/')[1];
      return files[name] ? new Response(new Uint8Array(files[name])) : new Response('no', { status: 404 });
    };

  it('fetches each file from the pinned revision, checks its fingerprint and only then puts it in place', async () => {
    const dir = tempDir();
    const asked: string[] = [];
    const seen: number[] = [];
    expect(speechModelPresent(dir, model)).toBe(false);
    await downloadSpeechModel(dir, { fetch: serve(content, asked), model, onProgress: (done) => seen.push(done) });
    expect(asked).toEqual([
      'https://huggingface.co/someone/tiny/resolve/abc123/config.json',
      'https://huggingface.co/someone/tiny/resolve/abc123/onnx/model.onnx',
    ]);
    expect(speechModelPresent(dir, model)).toBe(true);
    await verifySpeechModel(dir, model);
    expect(seen.at(-1)).toBe(5007);
    // Run again, nothing is fetched.
    await downloadSpeechModel(dir, {
      fetch: async () => {
        throw new Error('should not be asked');
      },
      model,
    });
  });

  it('throws away a file that is not what it should be, and refuses a model changed on disk', async () => {
    const dir = tempDir();
    const wrong = { ...content, 'onnx/model.onnx': Buffer.alloc(5000, 8) };
    await expect(downloadSpeechModel(dir, { fetch: serve(wrong), model })).rejects.toThrow(
      /does not match the fingerprint/,
    );
    expect(fs.existsSync(path.join(dir, 'tiny', 'onnx', 'model.onnx'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'tiny', 'onnx', 'model.onnx.part'))).toBe(false);
    expect(speechModelPresent(dir, model)).toBe(false);

    await downloadSpeechModel(dir, { fetch: serve(content), model });
    fs.writeFileSync(path.join(dir, 'tiny', 'onnx', 'model.onnx'), Buffer.alloc(5000, 9));
    expect(speechModelPresent(dir, model)).toBe(true); // same size: only the fingerprint tells
    await expect(verifySpeechModel(dir, model)).rejects.toThrow(/does not match its expected SHA-256/);
  });

  it('says so plainly when the publisher cannot be reached', async () => {
    await expect(
      downloadSpeechModel(tempDir(), {
        fetch: async () => {
          throw new Error('getaddrinfo ENOTFOUND');
        },
        model,
      }),
    ).rejects.toThrow(/could not be downloaded.*Check the internet connection/);
    await expect(downloadSpeechModel(tempDir(), { fetch: serve({}), model })).rejects.toThrow(/answered 404/);
  });
});
