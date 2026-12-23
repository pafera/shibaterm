// `@tauri-apps/api/event` over the IPC socket. An event frame fans out to
// every listener.
import { invoke } from './core';
import { transport } from './transport';

export type UnlistenFn = () => void;

export interface Event<T> {
  event: string;
  id: number;
  payload: T;
}

export type EventCallback<T> = (event: Event<T>) => void;

let nextEventId = 1;

/** Listen for `event`; resolves with the unlisten fn, as Tauri's does. */
export async function listen<T>(event: string, handler: EventCallback<T>): Promise<UnlistenFn> {
  const id = nextEventId++;
  const off = transport().on(event, (payload) => {
    handler({ event, id, payload: payload as T });
  });
  return () => off();
}

export async function once<T>(event: string, handler: EventCallback<T>): Promise<UnlistenFn> {
  // Mutable cell, assigned before the handler can fire: `listen` registers
  // synchronously, so an event landing before the `await` settles would
  // otherwise read `off` in its TDZ and throw instead of unlistening. The
  // `fired` flag makes it exactly-once even then: the unlisten cannot land
  // until the await settles, so a second event in that window must be a no-op.
  const cell: { off: UnlistenFn | null } = { off: null };
  let fired = false;
  const off = await listen<T>(event, (e) => {
    if (fired) return;
    fired = true;
    cell.off?.();
    handler(e);
  });
  cell.off = off;
  return off;
}

/** Frontend `emit` is broadcast to the other windows through the host. */
export async function emit(event: string, payload?: unknown): Promise<void> {
  await invoke('host:emit', { event, payload: payload ?? null });
}
