// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FileTimeline } from './FilesTimeline';

afterEach(cleanup);

const file = (name: string, authoredAt: string) => ({
  projectId: 'proj_1',
  key: `src_1:/Case/${name}`,
  sourceId: 'src_1',
  fileRef: `/Case/${name}`,
  name,
  path: `/Case/${name}`,
  tags: [],
  authoredAt,
  updatedAt: '2026-12-01T10:00:00.000Z',
});
const files = {
  index: {
    files: [
      file('60-Affidavit Kelly-Exhibit B.pdf', '2004-04-08'),
      file('1-Civil Complaint.pdf', '2004-10-12'),
      file('1-Civil Cover Sheet.pdf', '2004-10-12'),
      file('60-Affidavit Kelly-Exhibit A.pdf', '2003-10-31'),
    ],
  },
  openFile: () => {},
  openRecord: () => {},
  opening: null,
  target: null,
  showInList: () => {},
} as never;

// The Files tab gives the timeline the places on its bar where the filter and the count go.
const draw = () => {
  const place = () => document.body.appendChild(document.createElement('div'));
  render(<FileTimeline files={files} slots={{ search: place(), count: place() }} />);
};

const rows = () => [...document.querySelectorAll('.chron-row:not(.chron-year-row)')].map((li) => li.textContent ?? '');

describe("the files' timeline", () => {
  it('is drawn as the chronology is: a heading for each year, and a day said once', () => {
    draw();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['2003', '2004']);
    expect(document.querySelectorAll('.chron-year-row')[1].textContent).toContain('3 documents');
    expect(rows()).toHaveLength(4);
    expect(document.querySelectorAll('time')).toHaveLength(3);
  });

  it('keeps the documents whose file name has every word typed, whatever their order or capitals', () => {
    draw();
    const filter = screen.getByLabelText('Filter the timeline by file name');
    fireEvent.change(filter, { target: { value: 'exhibit KELLY' } });
    expect(rows()).toHaveLength(2);
    expect(screen.getByText(/2 of 4 dated documents/)).toBeTruthy();
    fireEvent.change(filter, { target: { value: 'civil' } });
    expect(rows().every((r) => r.includes('1-Civil'))).toBe(true);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['2004']);

    fireEvent.change(filter, { target: { value: 'zzzz' } });
    expect(rows()).toHaveLength(0);
    fireEvent.click(screen.getByText('Clear filters'));
    expect(rows()).toHaveLength(4);
  });
});
