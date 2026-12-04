import { Fragment } from 'react';

/** How many page numbers are written out in a sentence before "and 13 more". */
export const NAMED = 6;

/** Page numbers as a short list, each a way to go to its page: the first few, and how many more. */
export function PagesNamed({ pages, onGo }: { pages: number[]; onGo(page: number): void }) {
  const shown = pages.slice(0, NAMED);
  return (
    <>
      {pages.length === 1 ? 'page ' : 'pages '}
      {shown.map((n, i) => (
        <Fragment key={n}>
          {i > 0 && (i === shown.length - 1 && pages.length <= NAMED ? ' and ' : ', ')}
          <button className="link" aria-label={`Go to page ${n}`} onClick={() => onGo(n)}>
            {n}
          </button>
        </Fragment>
      ))}
      {pages.length > NAMED && ` and ${pages.length - NAMED} more`}
    </>
  );
}
