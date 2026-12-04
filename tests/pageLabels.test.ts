import { describe, expect, it } from 'vitest';
import { LABEL_PROMPT, parseLabel } from '../src/main/forensics/pageLabels';

describe('what a model answers when asked for the exhibit label on a page', () => {
  it('takes the label from the JSON asked for, bare, fenced or with words around it', () => {
    expect(parseLabel('{"label": "State\'s Exhibit 302"}')).toBe("State's Exhibit 302");
    expect(parseLabel('```json\n{"label": "STATE\'S EXHIBIT 306"}\n```')).toBe("STATE'S EXHIBIT 306");
    expect(parseLabel('The sticker reads {"label":"Exhibit 7"} in the corner.')).toBe('Exhibit 7');
    expect(parseLabel('{"label": "  Defendant\'s   Exhibit B "}')).toBe("Defendant's Exhibit B");
  });

  it('reads an answer that is not quite JSON', () => {
    expect(parseLabel("{'label': 'Exhibit 12'}")).toBe('Exhibit 12');
    expect(parseLabel("label: State's Exhibit 318")).toBe("State's Exhibit 318");
    expect(parseLabel('{"label": "Exhibit 9",}')).toBe('Exhibit 9');
  });

  it('says no label when the model saw none, however it put it', () => {
    expect(parseLabel('{"label": ""}')).toBe('');
    expect(parseLabel('{"label": null}')).toBe('');
    expect(parseLabel('{"label": "none"}')).toBe('');
    expect(parseLabel('{"label": "N/A"}')).toBe('');
    expect(parseLabel('{"label": "???"}')).toBe('');
  });

  it('does not take a sentence for a label', () => {
    expect(parseLabel(`{"label": "${'The page shows a long letter about many things. '.repeat(3)}"}`)).toBe('');
  });

  it('is null, so the page shows as not read, when the answer says nothing usable', () => {
    expect(parseLabel('')).toBeNull();
    expect(parseLabel('I cannot help with that.')).toBeNull();
    expect(parseLabel('{"exhibit": "302"}')).toBeNull();
  });

  it('asks only for what is on the page, as stamped, and for nothing when unsure', () => {
    expect(LABEL_PROMPT).toMatch(/exactly as it is stamped or written/);
    expect(LABEL_PROMPT).toMatch(/not sure[\s\S]*empty label/);
    expect(LABEL_PROMPT).toMatch(/Do not take a number from the text of the page/);
  });
});
