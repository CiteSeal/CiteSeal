import { QUOTE_TAIL, SEAL_PATH } from '../../shared/brand';
import type { ReactNode } from 'react';

/** The seal's outline being inked in, round and round: the app's mark for waiting on work. */
export function SealTrace({ size = 30 }: { size?: number }) {
  return (
    <svg className="seal-trace" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path className="seal-trace-base" d={SEAL_PATH} pathLength={100} />
      <path className="seal-trace-ink" d={SEAL_PATH} pathLength={100} />
    </svg>
  );
}

const FLAGS: Record<string, ReactNode> = {
  US: (
    <>
      <rect width="18" height="12" fill="#fff" />
      {[0, 2, 4, 6, 8, 10].map((y) => (
        <rect key={y} y={(y * 12) / 11.5} width="18" height="1.05" fill="#b22234" />
      ))}
      <rect width="8" height="6.3" fill="#3c3b6e" />
    </>
  ),
  EU: (
    <>
      <rect width="18" height="12" fill="#003399" />
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * Math.PI * 2;
        return <circle key={i} cx={9 + Math.sin(a) * 3.6} cy={6 - Math.cos(a) * 3.6} r=".62" fill="#ffcc00" />;
      })}
    </>
  ),
  SG: (
    <>
      <rect width="18" height="12" fill="#fff" />
      <rect width="18" height="6" fill="#ed2939" />
      <circle cx="4.4" cy="3" r="1.9" fill="#fff" />
      <circle cx="5.2" cy="3" r="1.7" fill="#ed2939" />
      {[
        [6.3, 1.7],
        [5.4, 2.6],
        [7.2, 2.6],
        [5.8, 3.8],
        [6.8, 3.8],
      ].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r=".42" fill="#fff" />
      ))}
    </>
  ),
  CN: (
    <>
      <rect width="18" height="12" fill="#de2910" />
      <path d="M3.6 1.5l.62 1.9h2l-1.62 1.18.62 1.9L3.6 5.3 1.98 6.48l.62-1.9L.98 3.4h2z" fill="#ffde00" />
      {[
        [6.8, 1.3],
        [8, 2.6],
        [8, 4.4],
        [6.8, 5.7],
      ].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r=".5" fill="#ffde00" />
      ))}
    </>
  ),
};

/** A small flag for where a provider processes requests. */
export function Flag({ region, label }: { region: 'US' | 'EU' | 'SG' | 'CN'; label: string }) {
  return (
    <svg className="flag" viewBox="0 0 18 12" width="18" height="12" role="img" aria-label={label}>
      <title>{label}</title>
      {FLAGS[region]}
    </svg>
  );
}

const QUOTE = (
  <>
    <circle cx="5" cy="11" r="5" />
    <path d={QUOTE_TAIL} />
  </>
);

/** The CiteSeal mark: quotation marks pressed into a seal. Takes its colors from the theme. */
export function Logo() {
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label="CiteSeal">
      <path d={SEAL_PATH} fill="var(--accent)" />
      <circle cx="32" cy="32" r="22.5" fill="none" stroke="var(--side)" strokeWidth="1.6" opacity=".55" />
      <g fill="var(--side)">
        <g transform="translate(15.95 20.5) scale(1.5)">{QUOTE}</g>
        <g transform="translate(33.95 20.5) scale(1.5)">{QUOTE}</g>
      </g>
    </svg>
  );
}

/**
 * The seal with a check in it: the mark for something that has actually been verified. With
 * `pressed` it comes down onto the page once, the way the mark does when the app opens.
 */
export function SealCheck({ size = 16, pressed = false }: { size?: number; pressed?: boolean }) {
  return (
    <svg
      className={`seal-check${pressed ? ' pressed' : ''}`}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
    >
      <path d={SEAL_PATH} fill="currentColor" />
      <path
        d="M19.5 33.5l8.4 8.4 16.6-18.6"
        fill="none"
        stroke="var(--seal-cut, var(--panel))"
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
