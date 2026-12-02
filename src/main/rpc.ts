/**
 * Calls between two processes that pass messages: the app's window process and its engine (engine/). Either
 * side can call the other's functions and wait for the answer, or send a note that expects none. Messages are
 * plain data: anything structured clone carries (Buffers arrive as Uint8Array, so take them back with
 * Buffer.from). Notes and answers arrive in the order they were sent.
 */

type Fn = (...args: never[]) => unknown;

export type RpcMessage =
  | { rpc: 'call'; id: number; name: string; args: unknown[] }
  | { rpc: 'result'; id: number; ok: true; value: unknown }
  | { rpc: 'result'; id: number; ok: false; error: string }
  | { rpc: 'note'; name: string; args: unknown[] };

export interface RpcPeer<Remote extends Record<string, Fn>> {
  /** Hand every message from the other side to this. False when it was not an RPC message. */
  receive(msg: unknown): boolean;
  call<K extends keyof Remote & string>(
    name: K,
    ...args: Parameters<Remote[K]>
  ): Promise<Awaited<ReturnType<Remote[K]>>>;
  note<K extends keyof Remote & string>(name: K, ...args: Parameters<Remote[K]>): void;
  /** Fails every call still waiting, as when the other side has gone. */
  fail(reason: string): void;
}

const isRpc = (msg: unknown): msg is RpcMessage =>
  typeof msg === 'object' && msg !== null && typeof (msg as { rpc?: unknown }).rpc === 'string';

/** `local` is what the other side may call here. `Remote` is what this side may call there. */
export function rpcPeer<Remote extends Record<string, Fn>>(
  send: (msg: RpcMessage) => void,
  local: Record<string, (...args: never[]) => unknown>,
): RpcPeer<Remote> {
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  let next = 0;
  const run = (name: string, args: unknown[]) => {
    const fn = Object.hasOwn(local, name) ? local[name] : undefined;
    if (!fn) throw new Error(`No such call: ${name}.`);
    return (fn as (...a: unknown[]) => unknown)(...args);
  };
  return {
    receive(msg) {
      if (!isRpc(msg)) return false;
      if (msg.rpc === 'result') {
        const w = waiting.get(msg.id);
        waiting.delete(msg.id);
        if (msg.ok) w?.resolve(msg.value);
        else w?.reject(new Error(msg.error));
      } else if (msg.rpc === 'note') {
        try {
          void Promise.resolve(run(msg.name, msg.args)).catch((err) => console.error(`[rpc:${msg.name}]`, err));
        } catch (err) {
          console.error(`[rpc:${msg.name}]`, err);
        }
      } else {
        const { id, name } = msg;
        Promise.resolve()
          .then(() => run(name, msg.args))
          .then(
            (value) => send({ rpc: 'result', id, ok: true, value }),
            (err: unknown) =>
              send({ rpc: 'result', id, ok: false, error: err instanceof Error ? err.message : String(err) }),
          );
      }
      return true;
    },
    call(name, ...args) {
      const id = ++next;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
        send({ rpc: 'call', id, name, args });
      });
    },
    note(name, ...args) {
      send({ rpc: 'note', name, args });
    },
    fail(reason) {
      for (const w of waiting.values()) w.reject(new Error(reason));
      waiting.clear();
    },
  };
}
