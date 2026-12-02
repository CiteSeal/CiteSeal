import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/store';
import type { ChatMeta, Turn } from '../src/shared/types';
import { tempDir } from './helpers';

const meta = (id: string): ChatMeta => ({
  id,
  projectId: 'prj_1',
  title: 'A session',
  createdAt: '2026-12-01T10:00:00Z',
  createdBy: 'mem_1',
  modelProfileId: 'model_1',
});
const said = (text: string): Turn => ({ role: 'user', text, by: 'mem_1', at: '2026-12-01T10:00:00Z' });
/** What is on disk for a session, read apart from the store. */
const rows = (dir: string, chat: string) => {
  const sql = new DatabaseSync(path.join(dir, 'citeseal.db'), { readOnly: true });
  const out = sql.prepare('SELECT pos, json FROM turn WHERE chat = ? ORDER BY pos').all(chat) as {
    pos: number;
    json: string;
  }[];
  sql.close();
  return out;
};

describe('session turns in the database', () => {
  it('keeps each turn as a row, writing only what changed', () => {
    const dir = tempDir();
    const store = new Store(dir);
    store.db.chats.push(meta('chat_a'), meta('chat_b'));
    const chat = store.loadChat('chat_a');
    expect(chat.turns).toEqual([]);

    chat.turns.push(said('one'), said('two'));
    store.saveChat(chat);
    chat.turns.push(said('three'));
    store.saveChat(chat);
    store.saveChat({ ...store.loadChat('chat_b'), turns: [said('other')] });
    expect(rows(dir, 'chat_a').map((r) => JSON.parse(r.json).text)).toEqual(['one', 'two', 'three']);
    expect(store.loadChat('chat_a').turns).toEqual(chat.turns);
    expect(fs.existsSync(path.join(dir, 'chats'))).toBe(false);

    // A turn changed in place is rewritten, and turns taken off the end are removed.
    chat.turns[0] = said('ONE');
    chat.turns.pop();
    store.saveChat(chat);
    expect(store.loadChat('chat_a').turns.map((t) => t.role === 'user' && t.text)).toEqual(['ONE', 'two']);

    // A store opened later on the same folder reads the same session and carries on from it.
    store.flush();
    const again = new Store(dir);
    const reopened = again.loadChat('chat_a');
    reopened.turns.push(said('four'));
    again.saveChat(reopened);
    expect(rows(dir, 'chat_a').map((r) => JSON.parse(r.json).text)).toEqual(['ONE', 'two', 'four']);

    again.removeChatTurns('chat_a');
    expect(again.loadChat('chat_a').turns).toEqual([]);
    expect(again.loadChat('chat_b').turns).toHaveLength(1);
  });

  it('writes a turn out once, and reads the part before a summary without the rest', () => {
    const dir = tempDir();
    const store = new Store(dir);
    store.db.chats.push(meta('chat_a'));
    const chat = store.loadChat('chat_a');
    let written = 0;
    const counted = (text: string): Turn => {
      const turn = said(text);
      return Object.defineProperty(turn, 'toJSON', {
        enumerable: false,
        value: () => {
          written++;
          return { ...turn };
        },
      });
    };
    chat.turns.push(counted('one'), counted('two'));
    store.saveChat(chat);
    expect(store.turnsBeforeSummary('chat_a')).toBeNull();
    chat.turns.push(
      { role: 'summary', text: 'So far.', at: '2026-12-01T10:01:00Z', profileId: 'model_1', model: 'test-model' },
      counted('three'),
    );
    store.saveChat(chat);
    store.saveChat(chat);
    expect(written).toBe(3);
    // A turn cannot be changed in place, which would go unsaved: it is replaced.
    expect(() => {
      (chat.turns[0] as { text: string }).text = 'changed';
    }).toThrow(TypeError);

    expect(store.turnsBeforeSummary('chat_a')!.map((t) => t.role === 'user' && t.text)).toEqual(['one', 'two']);
    // A session read back and added to writes only what is new.
    const again = store.loadChat('chat_a');
    again.turns.push(counted('four'));
    store.saveChat(again);
    expect(written).toBe(4);
    expect(rows(dir, 'chat_a')).toHaveLength(5);
  });

  it('brings in the session files of an earlier version, and removes them once they are in', () => {
    const dir = tempDir();
    const first = new Store(dir);
    first.db.chats.push(meta('chat_old'), meta('chat_kept'));
    first.saveChat({ ...first.loadChat('chat_kept'), turns: [said('already in the database')] });
    first.flush();

    const chats = path.join(dir, 'chats');
    fs.mkdirSync(chats);
    fs.writeFileSync(
      path.join(chats, 'chat_old.json'),
      JSON.stringify({ turns: [said('from the file'), said('and more')] }),
    );
    // Left behind by a copy of the app that stopped before removing it: the database has the later word.
    fs.writeFileSync(path.join(chats, 'chat_kept.json'), JSON.stringify({ turns: [said('stale')] }));
    // Belongs to no session this workspace lists: not this version's to remove.
    fs.writeFileSync(path.join(chats, 'chat_unknown.json'), JSON.stringify({ turns: [said('orphan')] }));

    const store = new Store(dir);
    expect(store.loadChat('chat_old').turns.map((t) => t.role === 'user' && t.text)).toEqual([
      'from the file',
      'and more',
    ]);
    expect(store.loadChat('chat_kept').turns.map((t) => t.role === 'user' && t.text)).toEqual([
      'already in the database',
    ]);
    expect(fs.readdirSync(chats)).toEqual(['chat_unknown.json']);
  });
});
