// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatView, EvidenceRecord, Project } from '../../shared/types';
import { chatSections, recognizeChat } from '../../shared/whatsapp';
import type { Ctx } from './App';
import { DocumentViewer } from './Viewer';
import { CHAT_WINDOW, ChatBar, ChatSection, ChatWindow, dayLabel } from './ViewerChat';

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Element.prototype.scrollTo = () => {};
});

const LRM = '\u200e';
const text = [
  `[12/03/2023, 09:30:12] Family: ${LRM}Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.`,
  '[12/03/2023, 09:31:05] Ana Diaz: Did you see the invoice?',
  'It was dated the 3rd.',
  '[12/03/2023, 09:31:40] Ana Diaz: Call me',
  `${LRM}[12/03/2023, 09:32:40] Bo Chen: ${LRM}<attached: 00000012-PHOTO-2023-03-12-09-32-40.jpg>`,
  `[13/03/2023, 18:02:00] Bo Chen: ${LRM}<attached: 00000013-PHOTO-2023-03-13-18-02-00.jpg>`,
  `[13/03/2023, 18:03:00] Ana Diaz: ${LRM}This message was deleted.`,
].join('\n');
const parsed = recognizeChat(text)!;
const chat: ChatView = {
  title: 'WhatsApp chat: Family',
  order: parsed.order,
  orderNote: parsed.orderNote,
  shape: parsed.shape,
  messages: parsed.messages.length,
  participants: parsed.participants,
  first: '2023-03-12T09:30',
  last: '2023-03-13T18:03',
  attachments: [{ name: '00000012-PHOTO-2023-03-12-09-32-40.jpg', evidenceId: 'ev_photo' }],
};

const section = (over: Partial<Parameters<typeof ChatSection>[0]> = {}) =>
  render(
    <ChatSection
      n={1}
      unit="section"
      text={text}
      chat={chat}
      marks={[]}
      active={null}
      onPick={() => {}}
      onSelect={() => {}}
      onAttachment={() => {}}
      {...over}
    />,
  );

describe('a WhatsApp chat on the document screen', () => {
  it('draws every character of the stored text once, in order, as the messages', () => {
    const { container } = section();
    const pieces = [...container.querySelectorAll('[data-msg]')].map((el) => el.textContent);
    expect(pieces.join('\n')).toBe(text);
    // What the app adds (the day, the initials, "Open") is drawn from attributes, not as text.
    expect(container.querySelector('.ch-paper')!.textContent).toBe(pieces.join(''));
  });

  it('draws the rest of a message begun in the section before, as an older reading may have cut it', () => {
    const older = 'and the rest of it\nsigned\n[13/03/2023, 18:04:00] Ana Diaz: ok';
    const { container } = section({ text: older });
    const pieces = [...container.querySelectorAll('[data-msg]')].map((el) => el.textContent);
    expect(pieces).toEqual(['and the rest of it\nsigned', '[13/03/2023, 18:04:00] Ana Diaz: ok']);
    expect(container.querySelector('.ch-continued')).not.toBeNull();
  });

  it('keeps a sender’s messages together, sets system lines apart and names each day', () => {
    const { container } = section();
    const runs = [...container.querySelectorAll('.ch-run')];
    expect(runs.map((r) => r.getAttribute('aria-label'))).toEqual([
      'Written by WhatsApp',
      'From Ana Diaz',
      'From Bo Chen',
      // A new day starts a new run.
      'From Bo Chen',
      'From Ana Diaz',
    ]);
    expect(runs[1].querySelectorAll('[data-msg]')).toHaveLength(2);
    expect(runs[1].getAttribute('data-initials')).toBe('AD');
    expect(container.querySelector('.ch-system')!.textContent).toContain('end-to-end encrypted');
    expect(screen.getAllByRole('separator').map((s) => s.getAttribute('aria-label'))).toEqual([
      'Sunday, March 12, 2023',
      'Monday, March 13, 2023',
    ]);
    expect(container.querySelector('.ch-deleted')).not.toBeNull();
  });

  it('offers to open a file the project has, and only that one', () => {
    const onAttachment = vi.fn();
    section({ onAttachment });
    const open = screen.getAllByRole('button');
    expect(open).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Open 00000012-PHOTO-2023-03-12-09-32-40.jpg' }));
    expect(onAttachment).toHaveBeenCalledWith(chat.attachments[0]);
    expect(screen.getByTitle('00000013-PHOTO-2023-03-13-18-02-00.jpg is not in the project')).toBeTruthy();
  });

  it('says a day as written when the file does not say which way round its dates are', () => {
    expect(dayLabel({ dateWritten: '01/02/2023' })).toBe('01/02/2023 (day or month first: not told by the file)');
  });

  it('says who wrote, how much and when, and how the dates were read', () => {
    render(<ChatBar chat={chat} />);
    const bar = screen.getByRole('region', { name: 'WhatsApp chat' });
    expect(bar.textContent).toContain('WhatsApp chat · 6 messages');
    expect(bar.textContent).toContain('Ana Diaz');
    expect(bar.textContent).toContain('Mar 12, 2023, 09:30 to Mar 13, 2023, 18:03');
    expect(bar.textContent).toContain('starts with 13, which can only be a day');
    expect(bar.textContent).toContain('no one is shown as “me”');
  });

  it('moves through a long chat a stretch of sections at a time', () => {
    const onShow = vi.fn();
    render(<ChatWindow from={20} total={45} unit="section" onShow={onShow} />);
    expect(screen.getByRole('navigation', { name: 'Sections shown' }).textContent).toContain(
      'Sections 21–40 of 45, shown 20 at a time',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next 20' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous 20' }));
    expect(onShow.mock.calls).toEqual([[40], [0]]);
  });
});

describe('a long chat in the document viewer', () => {
  /** A chat of 60 days, a section or more each. */
  const long = Array.from({ length: 60 }, (_, d) =>
    Array.from(
      { length: 40 },
      (_, i) =>
        `${String((d % 28) + 1).padStart(2, '0')}/${String(Math.floor(d / 28) + 1).padStart(2, '0')}/2023, 10:${String(i).padStart(2, '0')} - ${i % 2 ? 'Ana' : 'Bo'}: message ${d}.${i} about the shipment`,
    ).join('\n'),
  ).join('\n');
  const read = recognizeChat(long)!;
  const sections = chatSections(long, read);
  const record = { id: 'ev_1', projectId: 'prj_1', name: '_chat.txt', sha256: 'a'.repeat(64) } as EvidenceRecord;

  const open = (page?: number) => {
    window.bridge = {
      invoke: async (name: string) => {
        if (name === 'listEvidence') return { ok: true, value: [record] };
        if (name === 'listFindings' || name === 'listPassageLinks' || name === 'listHighlightTags')
          return { ok: true, value: [] };
        if (name === 'viewDocument')
          return {
            ok: true,
            value: {
              record,
              kind: 'text',
              unit: 'section',
              sections,
              chat: { ...chat, order: read.order, shape: read.shape, participants: read.participants, attachments: [] },
              annotations: [],
              citations: [],
              about: [],
              facts: [],
              grabs: [],
              replies: [],
              links: [],
              note: null,
              fileKey: 'k',
            },
          };
        return { ok: true, value: null };
      },
      onAgentEvent: () => () => {},
      onStateChanged: () => () => {},
    } as unknown as typeof window.bridge;
    const ctx = {
      notify: vi.fn(),
      act: async (fn: () => Promise<unknown>) => (await fn(), true),
      state: { workspace: { currentMemberId: 'mem_1', members: [{ id: 'mem_1', name: 'Olive', role: 'owner' }] } },
    } as unknown as Ctx;
    return render(
      <DocumentViewer
        ctx={ctx}
        project={{ id: 'prj_1', memberIds: ['mem_1'] } as Project}
        evidenceId="ev_1"
        page={page}
        readOnly={false}
        onClose={() => {}}
        onOpen={() => {}}
      />,
    );
  };

  it('lays out only a stretch of its sections, and opens at the one asked for', async () => {
    expect(sections.length).toBeGreaterThan(CHAT_WINDOW * 2);
    const { container } = open();
    await waitFor(() => expect(container.querySelectorAll('.chat-section')).toHaveLength(CHAT_WINDOW));
    expect(container.querySelector('.chat-section')!.getAttribute('data-page')).toBe('1');
    fireEvent.click(screen.getAllByRole('button', { name: `Next ${CHAT_WINDOW}` })[0]);
    await waitFor(() =>
      expect(container.querySelector('.chat-section')!.getAttribute('data-page')).toBe(String(CHAT_WINDOW + 1)),
    );
    cleanup();
    // A search hit or a citation in a later section opens the stretch that holds it.
    const at = open(CHAT_WINDOW * 2 + 3);
    await waitFor(() =>
      expect(at.container.querySelector('.chat-section')!.getAttribute('data-page')).toBe(String(CHAT_WINDOW * 2 + 1)),
    );
    expect(at.container.querySelector(`[data-page="${CHAT_WINDOW * 2 + 3}"]`)).not.toBeNull();
  });
});
