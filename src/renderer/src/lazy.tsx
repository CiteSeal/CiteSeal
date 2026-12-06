import { type ComponentType, lazy, Suspense } from 'react';
import { Loading } from './ui';

/**
 * A screen that is read from disk the first time it is shown, not when the app starts. `load` is a dynamic import
 * of the module and `name` the component it exports, so the screens' script a person waits for at start holds only
 * what the first screen needs.
 */
export function lazyScreen<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  type C = M[K] extends ComponentType<infer P> ? ComponentType<P> : never;
  return lazy(async () => ({ default: (await load())[name] as C }));
}

/** Where a lazy screen is shown: a quiet notice while its code arrives, or nothing at all for a dialog. */
export function Soon({ children, label }: { children: React.ReactNode; label?: string }) {
  return <Suspense fallback={label ? <Loading label={label} /> : null}>{children}</Suspense>;
}
