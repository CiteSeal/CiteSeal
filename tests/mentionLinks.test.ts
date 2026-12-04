import { describe, expect, it } from 'vitest';
import { deriveMentionLinks, type MentionSource, mentionPlace } from '../src/shared/mentionLinks';
import { mentionOf } from '../src/shared/mentions';

// Documents ev_a1 and ev_a2 (a copy) belong to file A; ev_b to file B; ev_c to file C; ev_p1 is a part, a file of its own.
const FILE: Record<string, string> = { ev_a1: 'A', ev_a2: 'A', ev_b: 'B', ev_c: 'C', ev_p1: 'P' };
const keyOf = (id: string) => FILE[id] ?? null;
const at = (n: number) => `2024-01-0${n}T00:00:00Z`;
const mention = (id: string) => mentionOf({ id, name: id });

const source = (over: Partial<MentionSource> & Pick<MentionSource, 'text' | 'on'>): MentionSource => ({
  where: 'highlight',
  id: 'x1',
  by: 'mem_1',
  at: at(1),
  ...over,
});

describe('links that mentions make between files', () => {
  it('derives the two links of the example: a finding on A mentioning C, and a highlight on B mentioning A', () => {
    const links = deriveMentionLinks(
      'p',
      [
        source({ where: 'finding', id: 'fnd_1', text: `See ${mention('ev_c')}`, on: [{ evidenceId: 'ev_a1' }] }),
        source({ id: 'ann_1', text: `Ends ${mention('ev_a1')}`, on: [{ evidenceId: 'ev_b', page: 3 }] }),
      ],
      keyOf,
    );
    expect(links).toMatchObject([
      { id: 'mention:A→C', from: 'A', to: 'C', relation: 'mentions', mentions: [{ where: 'finding', id: 'fnd_1' }] },
      {
        id: 'mention:B→A',
        from: 'B',
        to: 'A',
        mentions: [{ where: 'highlight', id: 'ann_1', evidenceId: 'ev_b', page: 3 }],
      },
    ]);
  });

  it('links from each file a finding quotes, once', () => {
    const links = deriveMentionLinks(
      'p',
      [
        source({
          where: 'finding',
          id: 'fnd_1',
          text: mention('ev_c'),
          on: [
            { evidenceId: 'ev_a1', page: 2 },
            { evidenceId: 'ev_b', page: 5 },
            { evidenceId: 'ev_a2', page: 9 },
          ],
        }),
      ],
      keyOf,
    );
    expect(links.map((l) => l.id)).toEqual(['mention:A→C', 'mention:B→C']);
    // The first place the finding names on each file is where it opens.
    expect(links[0].mentions).toMatchObject([{ evidenceId: 'ev_a1', page: 2 }]);
  });

  it('ignores a mention of the file the text is on, of a copy of it, of a person, and of an unknown document', () => {
    const text = [mention('ev_a1'), mention('ev_a2'), '@[Ann](mem_1)', mention('ev_nope')].join(' ');
    expect(deriveMentionLinks('p', [source({ text, on: [{ evidenceId: 'ev_a1' }] })], keyOf)).toEqual([]);
    expect(
      deriveMentionLinks('p', [source({ text: mention('ev_b'), on: [{ evidenceId: 'ev_nope' }] })], keyOf),
    ).toEqual([]);
  });

  it("takes a mention of a copy as a mention of the copy's file, and a part as a file of its own", () => {
    const links = deriveMentionLinks(
      'p',
      [source({ text: `${mention('ev_a2')} ${mention('ev_p1')}`, on: [{ evidenceId: 'ev_b' }] })],
      keyOf,
    );
    expect(links.map((l) => l.id)).toEqual(['mention:B→A', 'mention:B→P']);
  });

  it('makes one link for each pair that carries every mention, earliest first, with the earliest one as its by and at', () => {
    const links = deriveMentionLinks(
      'p',
      [
        source({
          where: 'reply',
          id: 'rep_2',
          text: mention('ev_b'),
          on: [{ evidenceId: 'ev_a1', page: 1 }],
          at: at(3),
          by: 'mem_2',
        }),
        source({
          id: 'ann_1',
          text: `${mention('ev_b')} twice ${mention('ev_b')}`,
          on: [{ evidenceId: 'ev_a1', page: 1 }],
          at: at(2),
          by: 'mem_1',
        }),
      ],
      keyOf,
    );
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ by: 'mem_1', at: at(2) });
    expect(links[0].mentions!.map((m) => `${m.where}:${m.id}`)).toEqual(['highlight:ann_1', 'reply:rep_2']);
  });

  it('says where a mention is written', () => {
    expect(mentionPlace({ where: 'highlight', page: 3 })).toBe('a highlight on page 3');
    expect(mentionPlace({ where: 'reply', page: 3 })).toBe('a reply on page 3');
    expect(mentionPlace({ where: 'finding' })).toBe('a finding about the whole document');
    expect(mentionPlace({ where: 'frame', atSeconds: 83 })).toBe('a note on a frame at 1:23');
  });
});
