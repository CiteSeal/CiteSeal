import { describe, expect, it } from 'vitest';
import { baseSubject, communications, mailDate, type MailSource, sourceMessages } from '../src/main/communications';
import type { Person } from '../src/shared/types';

const person = (id: string, name: string, aliases: string[] = []): Person => ({
  id,
  projectId: 'p',
  chatId: '',
  name,
  kind: 'person',
  aliases,
  citations: [],
  status: 'confirmed',
  createdAt: '',
  proposedBy: '',
  reviewedBy: null,
  reviewedAt: null,
});

describe('dates and subjects as mail programs write them', () => {
  it('reads dates in several languages, and leaves a date it would have to guess', () => {
    expect(mailDate('Tue, 14 Mar 2023 09:30:00 +0000')).toBe('2023-03-14T09:30');
    expect(mailDate('Monday, March 13, 2023 5:02 PM')).toBe('2023-03-13T17:02');
    expect(mailDate('seg., 13 de mar. de 2023 às 17:02')).toBe('2023-03-13T17:02');
    expect(mailDate('10 de março de 2023 08:00')).toBe('2023-03-10T08:00');
    expect(mailDate('Do., 9. März 2023 um 16:00')).toBe('2023-03-09T16:00');
    expect(mailDate('2023-03-14 09:30')).toBe('2023-03-14T09:30');
    expect(mailDate('13/03/2023')).toBeNull();
  });

  it('groups a conversation by its subject without "Re:", "Fwd:" and their translations', () => {
    expect(baseSubject('RE: Fwd: AW: Preço final')).toBe('Preço final');
    expect(baseSubject('Enc: RES: Preço final')).toBe('Preço final');
    expect(baseSubject('Re[2]: Price')).toBe('Price');
  });
});

describe('who wrote to whom', () => {
  const reply: MailSource = {
    evidenceId: 'ev_reply',
    name: 'reply.eml',
    unit: 'section',
    kind: 'email',
    pages: [
      [
        'From: J. Smith <j.smith@acme.com>',
        'To: Buyer <buyer@example.com>',
        'Cc: legal@example.com',
        'Date: Tue, 14 Mar 2023 09:30:00 +0000',
        'Subject: RE: Price',
        '',
        'Agreed at 4,500.',
        '',
        '-----Original Message-----',
        'From: Buyer <buyer@example.com>',
        'Sent: Monday, March 13, 2023 5:02 PM',
        'To: J. Smith <j.smith@acme.com>',
        'Subject: Price',
        '',
        'Can you do 4,500?',
      ].join('\n'),
    ],
  };
  // The buyer's message, also kept as an email of its own.
  const original: MailSource = {
    evidenceId: 'ev_orig',
    name: 'price.eml',
    unit: 'section',
    kind: 'email',
    pages: [
      'From: Buyer <buyer@example.com>\nTo: J. Smith <j.smith@acme.com>\nDate: Mon, 13 Mar 2023 17:02:00 +0000\nSubject: Price\n\nCan you do 4,500?\n',
    ],
  };
  const other: MailSource = {
    evidenceId: 'ev_box',
    name: 'inbox.mbox',
    unit: 'message',
    kind: 'mailbox',
    pages: [
      'From: Ana Diaz <ana@acme.com>\nTo: j.smith@acme.com\nDate: Wed, 15 Mar 2023 08:00:00 +0000\nSubject: Delivery\n\nWhen does it ship?\n',
    ],
  };
  const people = [person('per_smith', 'John Smith', ['J. Smith', 'j.smith@acme.com']), person('per_diaz', 'Ana Diaz')];

  it('counts each message once, with its copies, the file’s own first', () => {
    const c = communications([reply, original, other], people);
    expect(c.messages).toHaveLength(3);
    const asked = c.messages.find((m) => m.subject === 'Price')!;
    expect(asked.copies.map((x) => [x.name, x.how])).toEqual([
      ['price.eml', 'file'],
      ['reply.eml', 'quoted'],
    ]);
    expect(asked.date).toBe('2023-03-13T17:02');
    expect(c.documents).toBe(3);
  });

  it('links each sender to each recipient, To and Cc apart, and matches them to the who’s who', () => {
    const c = communications([reply, original, other], people);
    const label = (k: string) => c.parties.find((p) => p.key === k)!;
    // As many messages each: the earliest first.
    expect(c.links.map((l) => [label(l.from).label, label(l.to).label, l.direct, l.copied])).toEqual([
      ['Buyer', 'J. Smith', 1, 0],
      ['J. Smith', 'Buyer', 1, 0],
      ['J. Smith', 'legal@example.com', 0, 1],
      // An address written alone is the same person as where it comes with a name.
      ['Ana Diaz', 'J. Smith', 1, 0],
    ]);
    expect(label('j.smith@acme.com')).toMatchObject({ personId: 'per_smith', personName: 'John Smith' });
    expect(label('ana@acme.com')).toMatchObject({ personId: 'per_diaz' });
    expect(label('buyer@example.com').personId).toBeUndefined();
  });

  it('groups the messages into conversations, the latest first, each in date order', () => {
    const c = communications([reply, original, other], people);
    expect(c.conversations.map((x) => [x.subject, x.messages.length, x.first, x.last])).toEqual([
      ['Delivery', 1, '2023-03-15T08:00', '2023-03-15T08:00'],
      ['Price', 2, '2023-03-13T17:02', '2023-03-14T09:30'],
    ]);
    const price = c.conversations[1];
    expect(price.messages.map((k) => c.messages.find((m) => m.key === k)!.subject)).toEqual(['Price', 'RE: Price']);
  });

  it('gives the same answer from messages worked out before, without the documents’ text', () => {
    const all = [reply, original, other];
    const people = [person('p1', 'J. Smith', ['j.smith@acme.com'])];
    // What the app keeps between listings: each document's messages, and none of its pages.
    const kept = all.map((src) => ({ ...src, pages: [], messages: sourceMessages(src) }));
    expect(communications(kept, people)).toEqual(communications(all, people));
    // Who the messages are matched to is not kept with them: it follows the who's who each time.
    const renamed = [person('p1', 'John Smith', ['j.smith@acme.com'])];
    expect(communications(kept, renamed).parties.find((p) => p.address === 'j.smith@acme.com')?.personName).toBe(
      'John Smith',
    );
  });
});
