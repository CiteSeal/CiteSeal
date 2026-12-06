import { describe, expect, it } from 'vitest';
import { extractPages, splitSections } from '../src/main/extract';
import {
  chatSections,
  chatSpan,
  chatTitle,
  chatWith,
  parseChat,
  recognizeChat,
  type ChatMessage,
} from '../src/shared/whatsapp';

const LRM = '\u200e';
const NNBSP = '\u202f';
const NBSP = '\u00a0';

/** What each message says, from the text it was read from. */
const said = (text: string, m: ChatMessage) => text.slice(m.textStart, m.end);
const sender = (text: string, m: ChatMessage) => (m.name ? text.slice(m.name.start, m.name.end) : null);

describe('a WhatsApp export as an iPhone writes it', () => {
  const text = [
    `[12/03/2023, 09:30:12] Family: ${LRM}Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.`,
    `[12/03/2023, 09:30:12] Family: ${LRM}Ana Diaz created group “Family”`,
    '[12/03/2023, 09:31:05] Ana Diaz: Did you see the invoice?',
    'It was dated the 3rd.',
    '',
    'Not the 13th.',
    `${LRM}[12/03/2023, 09:32:40] Bo Chen: ${LRM}<attached: 00000012-PHOTO-2023-03-12-09-32-40.jpg>`,
    `[13/03/2023, 18:02:00] Bo Chen: ${LRM}image omitted`,
    `[13/03/2023, 18:03:00] Ana Diaz: ${LRM}This message was deleted.`,
    `[13/03/2023, 18:04:00] Ana Diaz: The meeting is at noon ${LRM}<This message was edited>`,
    `[13/03/2023, 18:05:00] Bo Chen: Report.pdf • 3 pages ${LRM}<attached: 00000013-Report.pdf>`,
  ].join('\n');

  it('reads each message with its sender, time and words, a message of several lines as one', () => {
    const chat = recognizeChat(text)!;
    expect(chat).not.toBeNull();
    expect(chat.order).toBe('day-first');
    expect(chat.orderNote).toMatch(/"13\/03\/2023" starts with 13, which can only be a day/);
    expect(chat.participants).toEqual(['Ana Diaz', 'Bo Chen']);
    expect(chat.messages).toHaveLength(8);
    const [, , invoice, photo, omitted, deleted, edited, report] = chat.messages;
    expect(said(text, invoice)).toBe('Did you see the invoice?\nIt was dated the 3rd.\n\nNot the 13th.');
    expect(invoice).toMatchObject({ sender: 'Ana Diaz', day: '2023-03-12', time: '09:31:05', system: false });
    expect(invoice.dateWritten).toBe('12/03/2023');
    expect(invoice.timeWritten).toBe('09:31:05');
    expect(photo.attachment?.name).toBe('00000012-PHOTO-2023-03-12-09-32-40.jpg');
    expect(text.slice(photo.attachment!.start, photo.attachment!.end)).toBe('00000012-PHOTO-2023-03-12-09-32-40.jpg');
    expect(photo.sender).toBe('Bo Chen');
    expect(omitted).toMatchObject({ omitted: true, sender: 'Bo Chen', system: false });
    expect(deleted).toMatchObject({ deleted: true, sender: 'Ana Diaz', system: false });
    expect(edited).toMatchObject({ edited: true, sender: 'Ana Diaz' });
    expect(report.attachment?.name).toBe('00000013-Report.pdf');
  });

  it('keeps the lines WhatsApp writes as system lines, not as messages of the chat’s name', () => {
    const chat = parseChat(text);
    const [notice, created] = chat.messages;
    expect(notice).toMatchObject({ system: true });
    expect(notice.sender).toBeUndefined();
    expect(sender(text, notice)).toBe('Family');
    expect(said(text, created)).toBe(`${LRM}Ana Diaz created group “Family”`);
    expect(chat.participants).not.toContain('Family');
  });

  it('covers every character of the text from the first message on, each once', () => {
    const chat = parseChat(text);
    let at = 0;
    for (const m of chat.messages) {
      expect(m.start).toBe(at);
      at = m.end + 1;
    }
    expect(at).toBe(text.length + 1);
  });
});

describe('a WhatsApp export as an Android phone writes it', () => {
  const text = [
    '14/03/2023, 09:30 - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them. Tap to learn more.',
    '14/03/2023, 09:31 - Ana Diaz: Hello',
    '14/03/2023, 09:32 - +1 555-123-4567: IMG-20230314-WA0003.jpg (file attached)',
    'the signed copy',
    '14/03/2023, 09:33 - Ana Diaz: <Media omitted>',
    '15/03/2023, 10:00 - You deleted this message',
    '15/03/2023, 10:01 - Ana Diaz: You deleted this message',
    '15/03/2023, 10:02 - Ana Diaz changed the subject from "Plans" to "Plans: final"',
  ].join('\n');

  it('reads senders, phone numbers among them, attachments and system lines', () => {
    const chat = recognizeChat(text)!;
    expect(chat.participants).toEqual(['Ana Diaz', '+1 555-123-4567']);
    const [notice, hello, photo, omitted, systemDeleted, deleted, subject] = chat.messages;
    expect(notice.system).toBe(true);
    expect(hello).toMatchObject({ sender: 'Ana Diaz', time: '09:31', day: '2023-03-14' });
    expect(photo.attachment?.name).toBe('IMG-20230314-WA0003.jpg');
    expect(said(text, photo)).toBe('IMG-20230314-WA0003.jpg (file attached)\nthe signed copy');
    expect(omitted.omitted).toBe(true);
    expect(systemDeleted.system).toBe(true);
    expect(deleted).toMatchObject({ deleted: true, sender: 'Ana Diaz' });
    // A system line with a colon in what it quotes is not taken for a message from someone.
    expect(subject.system).toBe(true);
  });

  it('reads a Brazilian export, which writes no comma after the date', () => {
    const br = ['12/03/2023 09:30 - Ana: oi', '12/03/2023 09:31 - Bo: tudo bem?', '13/03/2023 08:00 - Ana: sim'].join(
      '\n',
    );
    expect(recognizeChat(br)?.participants).toEqual(['Ana', 'Bo']);
  });
});

describe('the ways a phone writes dates and times', () => {
  const three = (stamp: (d: number, i: number) => string) =>
    [1, 2, 3].map((i) => `${stamp(i, i)}Ana: message ${i}`).join('\n');

  it.each([
    ['dots, two-digit year', (d: number) => `14.03.23, 09:3${d} - `, '2023-03-14', '09:31'],
    ['dashes', (d: number) => `14-03-2023, 09:3${d} - `, '2023-03-14', '09:31'],
    ['year first', (d: number) => `[2023-03-14, 09:3${d}:00] `, '2023-03-14', '09:31:00'],
    [
      '12-hour clock with a narrow no-break space',
      (d: number) => `[3/14/23, 9:3${d}:00${NNBSP}PM] `,
      '2023-03-14',
      '21:31:00',
    ],
    ['12-hour clock with a no-break space', (d: number) => `3/14/23, 12:0${d}${NBSP}AM - `, '2023-03-14', '00:01'],
    ['12-hour clock written a. m.', (d: number) => `14/3/23, 9:3${d}${NBSP}a.${NBSP}m. - `, '2023-03-14', '09:31'],
    ['12-hour clock written p.m.', (d: number) => `14/03/2023, 12:0${d} p.m. - `, '2023-03-14', '12:01'],
    ['times with dots', (d: number) => `14.03.23, 09.3${d} - `, '2023-03-14', '09:31'],
  ])('reads %s', (_, stamp, day, time) => {
    const chat = recognizeChat(three(stamp))!;
    expect(chat).not.toBeNull();
    expect(chat.messages[0]).toMatchObject({ day, time });
  });

  it('decides the order from a number over 12 anywhere in the file', () => {
    const monthFirst = ['3/1/23, 9:30 AM - Ana: a', '3/2/23, 9:30 AM - Bo: b', '3/14/23, 9:30 AM - Ana: c'].join('\n');
    const chat = recognizeChat(monthFirst)!;
    expect(chat.order).toBe('month-first');
    expect(chat.messages.map((m) => m.day)).toEqual(['2023-03-01', '2023-03-02', '2023-03-14']);
  });

  it('decides it from dates that only run forward one way', () => {
    // Read day first, 2 March comes before 1 April; read month first, 3 February would come after 4 January.
    const text = ['02/03/2023, 09:30 - Ana: a', '01/04/2023, 09:30 - Bo: b', '01/04/2023, 09:31 - Ana: c'].join('\n');
    const chat = recognizeChat(text)!;
    expect(chat.order).toBe('day-first');
    expect(chat.orderNote).toMatch(/only run forward/);
  });

  it('does not guess when the file gives no evidence either way, and keeps each date as written', () => {
    const text = ['01/02/2023, 09:30 - Ana: a', '01/02/2023, 09:31 - Bo: b', '03/04/2023, 09:30 - Ana: c'].join('\n');
    const chat = recognizeChat(text)!;
    expect(chat.order).toBe('unknown');
    expect(chat.orderNote).toMatch(/does not say which/);
    expect(chat.messages[0].day).toBeUndefined();
    expect(chat.messages[2].dateWritten).toBe('03/04/2023');
    expect(chatSpan(chat)).toEqual({ first: '01/02/2023, 09:30', last: '03/04/2023, 09:30' });
  });

  it('takes a file whose dates contradict each other for no chat', () => {
    const text = ['13/01/2023, 09:30 - Ana: a', '01/14/2023, 09:30 - Bo: b', '01/15/2023, 09:30 - Ana: c'].join('\n');
    expect(recognizeChat(text)).toBeNull();
  });
});

describe('telling a chat from other text', () => {
  it('takes nothing but a file that is a chat from its first line on', () => {
    const lines = ['14/03/2023, 09:31 - Ana: a', '14/03/2023, 09:32 - Bo: b', '14/03/2023, 09:33 - Ana: c'];
    expect(recognizeChat(lines.join('\n'))).not.toBeNull();
    // Too few messages.
    expect(recognizeChat(lines.slice(0, 2).join('\n'))).toBeNull();
    // A title above them.
    expect(recognizeChat(['Server log', ...lines].join('\n'))).toBeNull();
    // No one sent anything.
    expect(recognizeChat(lines.map((l) => l.replace(/ - \w+: /, ' - ')).join('\n'))).toBeNull();
  });

  const log = [
    '14/03/2023, 09:30 - backup: started',
    '14/03/2023, 09:31 - backup: copied 120 files',
    '2023-03-14 09:30:12 INFO server: listening on port 8080',
    '14/03/2023 09:30:12 WARN disk: 91% full',
    '[14/03/2023 09:30:12] ERROR db: timeout after 30s',
    '14/03/2023, 09:32:00 ERROR db: retry 1: failed',
    '14/03/2023 - 09:33 - backup: done',
    '14/03/2023, 09:34 - backup: verified',
  ].join('\n');

  it('reads a log with timestamps and colons as the plain text it is, byte for byte as before', async () => {
    expect(recognizeChat(log)).toBeNull();
    const read = await extractPages(Buffer.from(log), 'server.txt');
    expect(read).toEqual({ unit: 'section', pages: splitSections(log) });
    // A long one is cut where any text is.
    const long = Array.from({ length: 200 }, () => log).join('\n');
    expect((await extractPages(Buffer.from(long), 'server.txt')).pages).toEqual(splitSections(long));
  });

  it('reads a chat only from a .txt file', async () => {
    const chat = ['14/03/2023, 09:31 - Ana: a', '14/03/2023, 09:32 - Bo: b', '14/03/2023, 09:33 - Ana: c'].join('\n');
    expect((await extractPages(Buffer.from(chat), 'notes.md')).pages).toEqual(splitSections(chat));
  });
});

describe('a chat’s sections', () => {
  /** A chat of `days` days with `perDay` messages each, some of several lines. */
  const longChat = (days: number, perDay: number) => {
    const out: string[] = [];
    for (let d = 1; d <= days; d++)
      for (let i = 0; i < perDay; i++) {
        const who = i % 3 === 0 ? 'Ana Diaz' : 'Bo Chen';
        out.push(
          `${String(d).padStart(2, '0')}/03/2023, 10:${String(i % 60).padStart(2, '0')} - ${who}: message ${d}.${i}`,
        );
        if (i % 4 === 0) out.push('a second line of it', 'and a third');
      }
    return out.join('\n');
  };

  it('are the text when joined, each starts with a message, and none splits one', async () => {
    const text = longChat(31, 30);
    const chat = recognizeChat(text)!;
    const sections = chatSections(text, chat);
    expect(sections.join('\n')).toBe(text);
    expect(sections.length).toBeGreaterThan(15);
    const starts = new Set(chat.messages.map((m) => m.start));
    let at = 0;
    for (const s of sections) {
      expect(starts.has(at)).toBe(true);
      expect(s.length).toBeLessThanOrEqual(3000);
      at += s.length + 1;
    }
    // Where plain text's cut would split a message of several lines, the whole message goes on to the next section.
    expect(splitSections(text).some((s) => /^(a second line|and a third)/.test(s))).toBe(true);
    // And a .txt is read that way.
    expect((await extractPages(Buffer.from(text), 'WhatsApp Chat with Ana Diaz.txt')).pages).toEqual(sections);
  });

  it('are cut where plain text is cut wherever no message runs across the cut, so a chat read before keeps its section numbers', () => {
    const text = Array.from(
      { length: 400 },
      (_, i) => `14/03/2023, 10:${String(i % 60).padStart(2, '0')} - ${i % 2 ? 'Ana' : 'Bo'}: message number ${i}`,
    ).join('\n');
    expect(chatSections(text, recognizeChat(text)!)).toEqual(splitSections(text));
  });

  it('keeps a message longer than a section whole, in a section of its own', () => {
    const long = Array.from({ length: 200 }, (_, i) => `line ${i} of a pasted contract`).join('\n');
    const text = [
      '14/03/2023, 09:30 - Ana: short',
      `14/03/2023, 09:31 - Bo: ${long}`,
      '14/03/2023, 09:32 - Ana: thanks',
    ].join('\n');
    const sections = chatSections(text, recognizeChat(text)!);
    expect(sections).toEqual([
      '14/03/2023, 09:30 - Ana: short',
      `14/03/2023, 09:31 - Bo: ${long}`,
      '14/03/2023, 09:32 - Ana: thanks',
    ]);
  });

  it('reads a section on its own in the order and form of the whole file', () => {
    const text =
      ['01/02/2023, 09:30 - Ana: a', '13/02/2023, 09:31 - Bo: b'].join('\n') + '\n' + '14/02/2023, 09:30 - Ana: c';
    const chat = recognizeChat(text)!;
    const part = parseChat('01/02/2023, 09:30 - Ana: a', chat);
    expect(part.messages[0].day).toBe('2023-02-01');
  });
});

describe('who a chat is with', () => {
  it('is taken from the file’s or the archive’s name, or else from who wrote in it', () => {
    expect(chatWith('WhatsApp Chat with Ana Diaz.txt')).toBe('Ana Diaz');
    expect(chatWith('_chat.txt', 'WhatsApp Chat - Ana Diaz.zip')).toBe('Ana Diaz');
    expect(chatWith('WhatsApp Chat - Family/_chat.txt')).toBe('Family');
    expect(chatWith('Conversa do WhatsApp com Ana.txt')).toBe('Ana');
    expect(chatWith('_chat.txt', 'export.zip')).toBeNull();
    expect(chatTitle({ participants: ['Ana', 'Bo'] }, '_chat.txt')).toBe('WhatsApp chat: Ana, Bo');
    expect(chatTitle({ participants: ['Ana', 'Bo'] }, 'WhatsApp Chat with Ana.txt')).toBe('WhatsApp chat: Ana');
  });
});
