// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { splitMentions } from '../../shared/mentions';
import { Composer } from './ChatComposer';
import { Mentions } from './Mention';

afterEach(cleanup);

const profile = { id: 'model_d', name: 'DeepSeek', kind: 'openai-compatible', model: 'deepseek-flash', hasKey: true };

/** The session's message box, holding its text as the session screen does. */
function Box({ onSend }: { onSend(text: string): void }) {
  const [value, setValue] = useState('');
  return (
    <Composer
      value={value}
      placeholder="Ask…"
      running={false}
      profiles={[profile] as never}
      profileId="model_d"
      modelId="deepseek-flash"
      offered={[]}
      attached={[]}
      onChange={setValue}
      onSend={() => onSend(value)}
      onStop={() => {}}
      onProfile={() => {}}
      onAttach={() => {}}
      onDetach={() => {}}
      openSettings={() => {}}
      thinking="high"
      onThinking={() => {}}
      docs={[
        { id: 'ev_311', name: 'Steven Avery Trial Exhibit 311.pdf' },
        { id: 'ev_caso', name: 'CASO-Investigative-Report_redacted.pdf' },
      ]}
      people={[{ id: 'per_wiegert', name: 'Mark Wiegert', title: 'Investigator, Calumet County' }]}
    />
  );
}

const type = (box: HTMLTextAreaElement, text: string) => fireEvent.change(box, { target: { value: text } });

describe('the session message box', () => {
  it('offers documents and people from the who’s who after @, and sends what it names', async () => {
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => setTimeout(() => f(0), 0));
    const sent: string[] = [];
    render(<Box onSend={(t) => sent.push(t)} />);
    const box = screen.getByLabelText('Message to the assistant') as HTMLTextAreaElement;

    type(box, 'Read @wie');
    const list = screen.getByRole('listbox');
    expect(list.textContent).toContain('Mark Wiegert');
    expect(list.textContent).toContain("In who's who · Investigator, Calumet County");
    // Enter chooses from the list; it does not send.
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(sent).toEqual([]);
    expect(box.value).toBe('Read @Mark Wiegert ');

    type(box, `${box.value}in @311`);
    expect(screen.getByRole('listbox').textContent).toContain('Steven Avery Trial Exhibit 311.pdf');
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box.value).toBe('Read @Mark Wiegert in @Steven Avery Trial Exhibit 311.pdf ');

    // With the list closed, Enter sends: the mentions go as what they name.
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(sent).toEqual(['Read @[Mark Wiegert](per_wiegert) in @[Steven Avery Trial Exhibit 311.pdf](ev_311) ']);
    await act(async () => {});
    vi.unstubAllGlobals();
  });

  it('shows a sent message with its mentions as names, a document as a link that opens it', () => {
    const text = 'Read @[Mark Wiegert](per_wiegert) in @[Exhibit 311.pdf](ev_311)';
    expect(splitMentions(text)).toEqual([
      { text: 'Read ' },
      { name: 'Mark Wiegert', personId: 'per_wiegert' },
      { text: ' in ' },
      { name: 'Exhibit 311.pdf', evidenceId: 'ev_311' },
    ]);
    const opened: string[] = [];
    render(
      <p>
        <Mentions text={text} onOpen={(id) => opened.push(id)} />
      </p>,
    );
    expect(screen.getByText('Mark Wiegert').className).toContain('mention person');
    fireEvent.click(screen.getByRole('button', { name: 'Exhibit 311.pdf' }));
    expect(opened).toEqual(['ev_311']);
  });
});
