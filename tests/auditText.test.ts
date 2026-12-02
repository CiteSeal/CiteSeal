import { describe, expect, it } from 'vitest';
import { describeAudit } from '../src/shared/auditText';

const names = {
  evidence: (id: string) =>
    (({ ev_7bec88d848b94ff2: '20181015-Day-1.pdf', ev_a: 'scan.png' }) as Record<string, string>)[id],
  member: (id: string) => (({ mem_1: 'Rey Rodrigues' }) as Record<string, string>)[id],
};
const say = (actor: string, action: string, detail: Record<string, unknown>) =>
  describeAudit({ actor, action, detail }, names);

describe('audit descriptions', () => {
  it('describes a model call: what was sent, where, and from which computer', () => {
    expect(
      say('agent:mem_1', 'model.request', {
        profile: 'Z.ai Coding Plan',
        requestedModel: 'glm-5.3-flash',
        endpoint: 'https://api.z.ai/api/coding/paas/v4',
        access: 'public',
        charsSent: 78552,
        evidenceSent: ['ev_1', 'ev_2', 'ev_3'],
        picturesSent: [],
        clientHost: 'laptop.local',
      }),
    ).toBe(
      'The AI assistant (for Rey Rodrigues) sent 78552 characters of conversation, including text from 3 documents to glm-5.3-flash (Z.ai Coding Plan) at https://api.z.ai/api/coding/paas/v4, a public endpoint from laptop.local.',
    );
  });

  it('accounts for thinking that was not read by its length and hash', () => {
    const text = say('agent:mem_1', 'model.response', {
      profile: 'SubQ',
      requestedModel: 'subq-savant-1.4',
      servedModel: 'subq-savant-1.4',
      toolCalls: [],
      reasoningSkipped: true,
      reasoningChars: 1246,
      reasoningSha256: '6a286104fb7323bbacb955eb0b0d5ca53b9330402c9b32b52676a8d503cc6217',
    });
    expect(text).toMatch(
      /Its thinking \(1246 characters, SHA-256 6a286104fb73…\) was not read, as the model's settings ask\.$/,
    );
  });

  it('names documents from their ids and describes tool calls, including failures', () => {
    expect(
      say('agent:mem_1', 'agent.tool_call', {
        tool: 'search_document',
        input: { evidence_id: 'ev_7bec88d848b94ff2', query: 'exhibit' },
        isError: false,
      }),
    ).toBe('The AI assistant (for Rey Rodrigues) searched “20181015-Day-1.pdf” for “exhibit”.');
    expect(
      say('agent:mem_1', 'agent.tool_call', {
        tool: 'open_document',
        input: { file_id: 'id:vZ2', source_id: 's' },
        isError: true,
        error: 'Dropbox /files/get_metadata failed (409)',
      }),
    ).toBe('The AI assistant (for Rey Rodrigues) opened “id:vZ2”. It failed: Dropbox /files/get_metadata failed (409)');
    expect(
      say('agent:mem_1', 'evidence.access', {
        evidenceId: 'ev_7bec88d848b94ff2',
        name: 'x.pdf',
        via: 'search_document',
        model: 'glm-5.3-flash',
        endpoint: 'https://api.z.ai',
      }),
    ).toBe(
      'The AI assistant (for Rey Rodrigues) opened “20181015-Day-1.pdf” (to search in it), for glm-5.3-flash at https://api.z.ai.',
    );
  });

  it('says a transcript call sent one page picture', () => {
    expect(
      say('mem_1', 'model.request', {
        purpose: 'transcribe',
        page: 2,
        picturesSent: ['ev_a'],
        requestedModel: 'llava',
        profile: 'Ollama',
        endpoint: 'http://localhost:11434/v1',
        access: 'private',
      }),
    ).toBe(
      'Rey Rodrigues sent page 2 of “scan.png” as a picture, to transcribe it to llava (Ollama) at http://localhost:11434/v1, a private endpoint.',
    );
  });

  it('is deterministic and falls back to the action name for anything it does not know', () => {
    const entry = { actor: 'system', action: 'something.new', detail: { a: 1 } };
    expect(describeAudit(entry, names)).toBe(describeAudit(entry, names));
    expect(describeAudit(entry, names)).toBe('The app: something.new.');
  });
});
