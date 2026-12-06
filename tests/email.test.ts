import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { emailPages, splitMbox } from '../src/main/email/read';
import { decodeWords, htmlToText, parseAddresses, parseEmail } from '../src/main/email/mime';
import { parseMsg } from '../src/main/email/msg';
import { splitThread, type ThreadMessage } from '../src/shared/thread';
import { compoundFile, fixture, tempDir } from './helpers';

const crlf = (s: string) => Buffer.from(s.replace(/\n/g, '\r\n'), 'latin1');

/** An email as Outlook might send it: plain and HTML bodies, an attached PDF, a picture shown inline, a forwarded message. */
const EML = crlf(`Return-Path: <j.smith@acme.com>
From: "Smith, J." <j.smith@acme.com>
To: Buyer <buyer@example.com>, legal@example.com
Cc: =?UTF-8?B?Sm/Do28gUGVyZWlyYQ==?= <joao@example.pt>
Date: Tue, 14 Mar 2023 09:30:00 +0000
Subject: =?ISO-8859-1?Q?Re=3A_Pre=E7o_final?=
Message-ID: <abc123@acme.com>
In-Reply-To: <xyz789@example.com>
References: <first@example.com> <xyz789@example.com>
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="outer"

This is a multi-part message in MIME format.
--outer
Content-Type: multipart/alternative; boundary="alt"

--alt
Content-Type: text/plain; charset="utf-8"
Content-Transfer-Encoding: quoted-printable

The price is =E2=82=AC4,500, as agreed.=20
See the invoice attached.

-----Original Message-----
From: Buyer <buyer@example.com>
Sent: Monday, March 13, 2023 5:02 PM
To: Smith, J. <j.smith@acme.com>
Subject: Pre=C3=A7o final

What is the final price?
--alt
Content-Type: text/html; charset="utf-8"

<html><body><p>The price is &euro;4,500.</p></body></html>
--alt--
--outer
Content-Type: application/pdf; name="invoice.pdf"
Content-Disposition: attachment; filename*=UTF-8''fatura%20n%C2%BA%201.pdf
Content-Transfer-Encoding: base64

JVBERi0xLjQKJcOkw7zDtsOfCg==
--outer
Content-Type: image/png
Content-ID: <logo@acme>
Content-Disposition: inline
Content-Transfer-Encoding: base64

iVBORw0KGgo=
--outer
Content-Type: message/rfc822

From: Someone <someone@example.com>
Subject: Earlier quote
Date: Fri, 10 Mar 2023 08:00:00 +0000

Quote attached.
--outer--
`);

describe('email (.eml)', () => {
  it('reads headers, encoded words, the plain body, attachments and attached messages', () => {
    const e = parseEmail(EML);
    expect(e.from).toEqual([{ name: 'Smith, J.', address: 'j.smith@acme.com' }]);
    expect(e.to).toEqual([{ name: 'Buyer', address: 'buyer@example.com' }, { address: 'legal@example.com' }]);
    expect(e.cc).toEqual([{ name: 'João Pereira', address: 'joao@example.pt' }]);
    expect(e.subject).toBe('Re: Preço final');
    expect(e.date).toBe('2023-03-14T09:30:00.000Z');
    expect(e.messageId).toBe('<abc123@acme.com>');
    expect(e.references).toEqual(['<first@example.com>', '<xyz789@example.com>']);
    expect(e.body.split('\n')[0]).toBe('The price is €4,500, as agreed. ');
    expect(e.body).toContain('Subject: Preço final');
    expect(e.attachments.map((a) => [a.name, a.contentType, !!a.inline, !!a.message])).toEqual([
      ['fatura nº 1.pdf', 'application/pdf', false, false],
      ['attachment-2.png', 'image/png', true, false],
      ['Earlier quote.eml', 'message/rfc822', false, true],
    ]);
    expect(e.attachments[0].data.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('writes a message out as headers then body, attachments listed and inline pictures left out', () => {
    const { unit, pages } = emailPages(EML, '.eml');
    expect(unit).toBe('section');
    expect(pages[0].split('\n').slice(0, 7)).toEqual([
      'From: Smith, J. <j.smith@acme.com>',
      'To: Buyer <buyer@example.com>, legal@example.com',
      'Cc: João Pereira <joao@example.pt>',
      'Date: Tue, 14 Mar 2023 09:30:00 +0000',
      'Subject: Re: Preço final',
      'Attachments: fatura nº 1.pdf (19 bytes); Earlier quote.eml (119 bytes)',
      '',
    ]);
  });

  it('takes the text of an HTML-only email as a reader sees it', () => {
    expect(
      htmlToText(
        '<html><head><style>p{}</style></head><body><p>Dear&nbsp;Sir,</p><div>Total:<br>€ 4,500</div><table><tr><td>A</td><td>B</td></tr></table><!-- x --></body></html>',
      ),
    ).toBe('Dear Sir,\n\nTotal:\n€ 4,500\n\nA\tB');
    expect(decodeWords('=?utf-8?Q?a?= =?utf-8?Q?b?= c')).toBe('ab c');
    expect(parseAddresses('Team: a@x.com, "Doe, Jane" <jane@x.com>;, (Bob) bob@x.com')).toEqual([
      { address: 'a@x.com' },
      { name: 'Doe, Jane', address: 'jane@x.com' },
      { address: 'bob@x.com', name: 'Bob' },
    ]);
  });
});

describe('mailboxes (.mbox)', () => {
  it('splits a mailbox into its messages, one page each, and unescapes ">From "', () => {
    const mbox = Buffer.from(
      [
        'From buyer@example.com Mon Mar 13 17:02:00 2023',
        'From: Buyer <buyer@example.com>',
        'Subject: Price',
        '',
        'What is the price?',
        '>From the start we said so.',
        '',
        'From j.smith@acme.com Tue Mar 14 09:30:00 2023',
        'From: J. Smith <j.smith@acme.com>',
        'Subject: Re: Price',
        '',
        '4,500.',
        '',
      ].join('\n'),
    );
    expect(splitMbox(mbox)).toHaveLength(2);
    const { unit, pages } = emailPages(mbox, '.mbox');
    expect(unit).toBe('message');
    expect(pages[0]).toContain('From the start we said so.');
    expect(pages[0]).not.toContain('>From');
    expect(pages[1]).toBe('From: J. Smith <j.smith@acme.com>\nSubject: Re: Price\n\n4,500.\n');
  });
});

describe('Outlook messages (.msg)', () => {
  const u = (s: string) => Buffer.from(`${s}\0`, 'utf16le');
  /** A message's properties stream: a header, then 16 bytes a property (type, id, flags, value). */
  const props = (headerSize: number, entries: [number, number, Buffer][]) =>
    Buffer.concat([
      Buffer.alloc(headerSize),
      ...entries.map(([type, id, value]) => {
        const b = Buffer.alloc(16);
        b.writeUInt16LE(type, 0);
        b.writeUInt16LE(id, 2);
        value.copy(b, 8);
        return b;
      }),
    ]);
  const filetime = (iso: string) => {
    const ticks = (BigInt(Date.parse(iso)) + 11_644_473_600_000n) * 10_000n;
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(ticks);
    return b;
  };
  const int = (n: number) => Buffer.from(Uint32Array.of(n).buffer);

  it('reads its properties, recipients and attachments from their folders', () => {
    const msg = compoundFile({
      __substg1_dummy: Buffer.alloc(0),
      '__substg1.0_0037001F': u('Re: Preço final'),
      '__substg1.0_0C1A001F': u('J. Smith'),
      '__substg1.0_5D01001F': u('j.smith@acme.com'),
      '__substg1.0_0E04001F': u('Buyer'),
      '__substg1.0_1000001F': u(
        'The price is €4,500.\r\n\r\nFrom: Buyer\r\nSent: Monday, March 13, 2023 5:02 PM\r\nTo: J. Smith\r\nSubject: Preço final\r\n\r\nWhat is the final price?',
      ),
      __properties_version1_0: Buffer.alloc(0),
      '__properties_version1.0': props(32, [[0x0040, 0x0039, filetime('2023-03-14T09:30:00Z')]]),
      '__recip_version1.0_#00000000/__substg1.0_3001001F': u('Buyer'),
      '__recip_version1.0_#00000000/__substg1.0_39FE001F': u('buyer@example.com'),
      '__recip_version1.0_#00000000/__properties_version1.0': props(8, [[0x0003, 0x0c15, int(1)]]),
      '__recip_version1.0_#00000001/__substg1.0_3001001F': u('Legal'),
      '__recip_version1.0_#00000001/__substg1.0_3003001F': u('/O=ACME/OU=EXCHANGE/CN=LEGAL'),
      '__recip_version1.0_#00000001/__properties_version1.0': props(8, [[0x0003, 0x0c15, int(2)]]),
      '__attach_version1.0_#00000000/__substg1.0_3707001F': u('invoice.pdf'),
      '__attach_version1.0_#00000000/__substg1.0_370E001F': u('application/pdf'),
      '__attach_version1.0_#00000000/__substg1.0_37010102': Buffer.from('%PDF-1.4 small'),
      '__attach_version1.0_#00000000/__properties_version1.0': props(8, [[0x0003, 0x3705, int(1)]]),
    });
    const e = parseMsg(msg);
    expect(e.subject).toBe('Re: Preço final');
    expect(e.from).toEqual([{ name: 'J. Smith', address: 'j.smith@acme.com' }]);
    expect(e.to).toEqual([{ name: 'Buyer', address: 'buyer@example.com' }]);
    expect(e.cc).toEqual([{ name: 'Legal' }]);
    expect(e.date).toBe('2023-03-14T09:30:00.000Z');
    expect(e.attachments).toEqual([
      { name: 'invoice.pdf', contentType: 'application/pdf', data: Buffer.from('%PDF-1.4 small') },
    ]);
    const [page] = emailPages(msg, '.msg').pages;
    // An Outlook message is told from its bytes, whatever the file is called.
    expect(emailPages(msg, '.eml').pages).toEqual([page]);
    expect(page).toContain('Attachments: invoice.pdf (14 bytes)');
    expect(splitThread([page], 'email').map((m) => [m.how, m.from])).toEqual([
      ['file', 'J. Smith <j.smith@acme.com>'],
      ['quoted', 'Buyer'],
    ]);
  });

  it('says it is damaged rather than reading past its end', () => {
    expect(() => parseMsg(Buffer.from('not a compound file at all, too short'))).toThrow(
      /damaged or not an Outlook message/,
    );
  });
});

/** What each message of a thread is, and the text of its body. */
const summary = (pages: string[], thread: ThreadMessage[]) =>
  thread.map((m) => ({
    how: m.how,
    from: m.from,
    date: m.date,
    body: m.body
      .map((s) => pages[s.page - 1].slice(s.start, s.end))
      .join('')
      .trim()
      .split('\n')[0],
  }));

describe('threads found in the text', () => {
  it('splits an Outlook reply chain, with a forwarded message and Portuguese headers', () => {
    const text = [
      'From: J. Smith <j.smith@acme.com>',
      'Date: Tue, 14 Mar 2023 09:30:00 +0000',
      'Subject: RE: Price',
      '',
      'Agreed at 4,500.',
      '',
      '-----Original Message-----',
      'From: Buyer <buyer@example.com>',
      'Sent: Monday, March 13, 2023 5:02 PM',
      'To: Smith, J. <j.smith@acme.com>; legal@example.com;',
      '    accounts@example.com',
      'Subject: RE: Price',
      '',
      'Can you do 4,500?',
      '',
      '________________________________',
      'De: João Pereira <joao@example.pt>',
      'Enviado: 10 de março de 2023 08:00',
      'Para: Buyer <buyer@example.com>',
      'Assunto: Preço',
      '',
      'O preço é 5.000.',
      '',
      '---------- Forwarded message ---------',
      'From: Supplier <s@supply.com>',
      'Date: Thu, 9 Mar 2023 at 16:00',
      'Subject: Quote',
      'To: João Pereira <joao@example.pt>',
      '',
      'Our quote is 3,900.',
    ].join('\n');
    // Split over two pages, as a long email is: a message may run across them.
    const cut = text.indexOf('Can you');
    const pages = [text.slice(0, cut), text.slice(cut + 1)];
    pages[0] = text.slice(0, cut - 1);
    pages[1] = text.slice(cut);
    const thread = splitThread(pages, 'email');
    expect(summary(pages, thread)).toEqual([
      {
        how: 'file',
        from: 'J. Smith <j.smith@acme.com>',
        date: 'Tue, 14 Mar 2023 09:30:00 +0000',
        body: 'Agreed at 4,500.',
      },
      {
        how: 'quoted',
        from: 'Buyer <buyer@example.com>',
        date: 'Monday, March 13, 2023 5:02 PM',
        body: 'Can you do 4,500?',
      },
      {
        how: 'quoted',
        from: 'João Pereira <joao@example.pt>',
        date: '10 de março de 2023 08:00',
        body: 'O preço é 5.000.',
      },
      {
        how: 'forwarded',
        from: 'Supplier <s@supply.com>',
        date: 'Thu, 9 Mar 2023 at 16:00',
        body: 'Our quote is 3,900.',
      },
    ]);
    expect(thread[1].to).toBe('Smith, J. <j.smith@acme.com>; legal@example.com; accounts@example.com');
    // Every character of every page is in exactly one message, in order.
    for (const [p, page] of pages.entries()) {
      const spans = thread.flatMap((m) => [...m.head, ...m.body]).filter((s) => s.page === p + 1);
      expect(spans.map((s) => page.slice(s.start, s.end)).join('')).toBe(page);
    }
  });

  it('splits a Gmail reply with nested ">" quoting and an "On … wrote:" line wrapped over two lines', () => {
    const page = [
      'From: Buyer <buyer@example.com>',
      'Date: Wed, 15 Mar 2023 10:00:00 +0000',
      'Subject: Re: Price',
      '',
      'Deal.',
      '',
      'On Tue, 14 Mar 2023 at 09:30, J. Smith <j.smith@acme.com>',
      'wrote:',
      '> Agreed at 4,500.',
      '>',
      '> Em seg., 13 de mar. de 2023 às 17:02, Buyer <buyer@example.com> escreveu:',
      '>> Can you do 4,500?',
    ].join('\n');
    expect(summary([page], splitThread([page], 'email'))).toEqual([
      { how: 'file', from: 'Buyer <buyer@example.com>', date: 'Wed, 15 Mar 2023 10:00:00 +0000', body: 'Deal.' },
      {
        how: 'quoted',
        from: 'J. Smith <j.smith@acme.com>',
        date: 'Tue, 14 Mar 2023 at 09:30',
        body: '> Agreed at 4,500.',
      },
      {
        how: 'quoted',
        from: 'Buyer <buyer@example.com>',
        date: 'seg., 13 de mar. de 2023 às 17:02',
        body: '>> Can you do 4,500?',
      },
    ]);
  });

  it('rebuilds a thread printed to PDF from Outlook and from Gmail, page by page', () => {
    const outlook = [
      'J. Smith',
      'From: Buyer <buyer@example.com>\nSent: Monday, March 13, 2023 5:02 PM\nTo: J. Smith\nSubject: Price\n\nCan you do 4,500?',
      'From: J. Smith\nSent: Monday, March 13, 2023 4:00 PM\nTo: Buyer\nSubject: Price\n\nThe price is 5,000.',
    ];
    expect(summary(outlook, splitThread(outlook, 'pdf')).map((m) => [m.how, m.from, m.body])).toEqual([
      ['preface', undefined, 'J. Smith'],
      ['printed', 'Buyer <buyer@example.com>', 'Can you do 4,500?'],
      ['printed', 'J. Smith', 'The price is 5,000.'],
    ]);
    const gmail = [
      'Gmail - Price\n3 messages\nBuyer <buyer@example.com>    Mon, Mar 13, 2023 at 5:02 PM\nTo: J. Smith <j.smith@acme.com>\nCan you do 4,500?\nJ. Smith <j.smith@acme.com>    Tue, Mar 14, 2023 at 9:30 AM\nTo: Buyer <buyer@example.com>\nAgreed.',
    ];
    expect(summary(gmail, splitThread(gmail, 'pdf')).map((m) => [m.how, m.from, m.date])).toEqual([
      ['preface', undefined, undefined],
      ['printed', 'Buyer <buyer@example.com>', 'Mon, Mar 13, 2023 at 5:02 PM'],
      ['printed', 'J. Smith <j.smith@acme.com>', 'Tue, Mar 14, 2023 at 9:30 AM'],
    ]);
  });

  it('finds no thread in ordinary text, even with a line that starts "From:"', () => {
    const page = 'Minutes of the meeting.\nFrom: the finance team, a summary.\nNothing else.';
    expect(splitThread([page], 'pdf')).toEqual([]);
  });
});

describe('email in a project', () => {
  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    fx.drive.put('/Case/price.eml', EML);
    fx.drive.put(
      '/Case/inbox.mbox',
      'From a Mon Mar 13 17:02:00 2023\nFrom: Buyer <buyer@example.com>\nSubject: Price\n\nWhat is the price?\n\nFrom b Tue Mar 14 09:30:00 2023\nFrom: J. Smith <j.smith@acme.com>\nSubject: Re: Price\n\n4,500.\n\nOn Mon, 13 Mar 2023 at 17:02, Buyer <buyer@example.com> wrote:\n> What is the price?\n',
    );
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const source = store.db.projects[0].sources[0];
    const tools = createTools({
      project: store.db.projects[0],
      chatId: 'chat_1',
      memberId: store.db.projects[0].memberIds[0],
      modelLabel: 'Scripted / test-model',
      store,
      evidence,
      audit,
      connectorFor: () => fx.drive,
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    return { fx, dir, store, audit, evidence, api, project, source, tool };
  };

  it('is read by the assistant as headers and body, and its attachments open as documents of their own', async () => {
    const f = await setup();
    const opened: string = await f
      .tool('open_document')
      .execute({ source_id: f.source.id, file_id: '/Case/price.eml' });
    const head = JSON.parse(opened.split('\n')[0]);
    expect(head).toMatchObject({ unit: 'section', total: 1 });
    expect(head.attachments).toEqual([
      { attachment: '0.0', name: 'fatura nº 1.pdf', size: 19 },
      { attachment: '0.1', name: 'attachment-2.png', size: 8, inline: true },
      { attachment: '0.2', name: 'Earlier quote.eml', size: 119 },
    ]);
    expect(opened).toContain('From: Smith, J. <j.smith@acme.com>');

    // The forwarded message, by its name: an email of its own, linked to the one it came in.
    const inner = JSON.parse(
      (
        await f.tool('open_attachment').execute({ evidence_id: head.evidence_id, attachment: 'Earlier quote.eml' })
      ).split('\n')[0],
    );
    expect(inner.name).toBe('price.eml.Earlier quote.eml');
    const rec = f.store.db.evidence.find((e) => e.id === inner.evidence_id)!;
    expect(rec.derivedFrom).toMatchObject({ evidenceId: head.evidence_id, method: 'email-attachment', part: '0.2' });
    expect(f.audit.readAll().find((e) => e.action === 'evidence.derive')).toMatchObject({
      detail: {
        method: 'email-attachment',
        attachment: 'Earlier quote.eml',
        part: '0.2',
        parentEvidenceId: head.evidence_id,
      },
    });
    // Opened again, it is the same record; its copy lost, it is taken from the email again and checked.
    const again = await f.evidence.emailAttachment(
      f.store.db.evidence.find((e) => e.id === head.evidence_id)!,
      '0.2',
    );
    expect(again.id).toBe(rec.id);
    fs.rmSync(path.join(f.dir, rec.sha256), { force: true });
    await f.evidence.ensure(rec);
    expect(f.evidence.readVerified(rec).toString('latin1')).toContain('Quote attached.');
    await expect(
      f.tool('open_attachment').execute({ evidence_id: head.evidence_id, attachment: 'nothing.pdf' }),
    ).rejects.toThrow(/has no attachment named "nothing.pdf"/);
  });

  it('gives the document screen the thread and the attachments, and unpacks one when asked', async () => {
    const f = await setup();
    const head = JSON.parse(
      (await f.tool('open_document').execute({ source_id: f.source.id, file_id: '/Case/price.eml' })).split('\n')[0],
    );
    const view = await f.api.viewDocument(f.project.id, head.evidence_id);
    expect(view.kind).toBe('text');
    expect(view.email!.thread.map((m) => [m.how, m.from])).toEqual([
      ['file', 'Smith, J. <j.smith@acme.com>'],
      ['quoted', 'Buyer <buyer@example.com>'],
    ]);
    expect(view.email!.attachments.map((a) => [a.part, a.name, a.evidenceId])).toEqual([
      ['0.0', 'fatura nº 1.pdf', undefined],
      ['0.1', 'attachment-2.png', undefined],
      ['0.2', 'Earlier quote.eml', undefined],
    ]);
    const id = await f.api.openEmailAttachment(f.project.id, head.evidence_id, '0.0');
    expect((await f.api.viewDocument(f.project.id, head.evidence_id)).email!.attachments[0].evidenceId).toBe(id);
    expect((await f.api.viewDocument(f.project.id, id)).record.name).toBe('price.eml.fatura nº 1.pdf');
  });

  it('reads a mailbox message by message, each with its own thread', async () => {
    const f = await setup();
    const head = JSON.parse(
      (await f.tool('open_document').execute({ source_id: f.source.id, file_id: '/Case/inbox.mbox' })).split('\n')[0],
    );
    expect(head).toMatchObject({ unit: 'message', total: 2 });
    const view = await f.api.viewDocument(f.project.id, head.evidence_id);
    expect(view.unit).toBe('message');
    expect(view.email!.thread.map((m) => [m.how, m.from, m.head[0].page])).toEqual([
      ['file', 'Buyer <buyer@example.com>', 1],
      ['file', 'J. Smith <j.smith@acme.com>', 2],
      ['quoted', 'Buyer <buyer@example.com>', 2],
    ]);
  });

  it('sends a long mailbox to the document screen a stretch of messages at a time', async () => {
    const f = await setup();
    const people = ['Ana Diaz <ana@acme.example>', 'Bo Chen <bo@acme.example>', 'Dev Patel <dev@vendor.example>'];
    f.fx.drive.put(
      '/Case/long.mbox',
      Array.from(
        { length: 450 },
        (_, i) =>
          `From x Mon Mar 13 17:02:00 2023\nFrom: ${people[i % 3]}\nSubject: Round ${i + 1}\n\nMessage ${i + 1}.\n\n`,
      ).join(''),
    );
    const head = JSON.parse(
      (await f.tool('open_document').execute({ source_id: f.source.id, file_id: '/Case/long.mbox' })).split('\n')[0],
    );
    // The first stretch: every message has its place, 200 have their text, and the bar's counts are the mailbox's.
    const first = await f.api.viewDocument(f.project.id, head.evidence_id);
    expect(first.sections).toHaveLength(450);
    expect(first.sections!.filter((t) => t !== '')).toHaveLength(200);
    expect(first.sections![0]).toContain('Message 1.');
    expect(first.sections![200]).toBe('');
    expect(first.email!.thread).toHaveLength(200);
    expect(first.mailbox).toEqual({
      from: 0,
      messages: 450,
      rebuilt: 0,
      people: ['Ana Diaz', 'Bo Chen', 'Dev Patel'],
      peopleCount: 3,
      attachments: 0,
    });
    // The stretch a message is in, asked for by any message of it; the last is as long as what is left.
    const second = await f.api.viewDocument(f.project.id, head.evidence_id, { messagesFrom: 250 });
    expect(second.mailbox!.from).toBe(200);
    expect(second.sections![199]).toBe('');
    expect(second.sections![250]).toContain('Message 251.');
    expect(second.email!.thread.map((m) => m.head[0].page).slice(0, 2)).toEqual([201, 202]);
    const last = await f.api.viewDocument(f.project.id, head.evidence_id, { messagesFrom: 99_999 });
    expect(last.mailbox!.from).toBe(400);
    expect(last.sections!.filter((t) => t !== '')).toHaveLength(50);
    // A mailbox that fits on the screen at once is sent whole, as before.
    const short = JSON.parse(
      (await f.tool('open_document').execute({ source_id: f.source.id, file_id: '/Case/inbox.mbox' })).split('\n')[0],
    );
    expect((await f.api.viewDocument(f.project.id, short.evidence_id)).mailbox).toBeUndefined();
  });
});
