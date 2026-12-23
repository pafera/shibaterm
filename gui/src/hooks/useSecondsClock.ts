import { useSyncExternalStore } from 'react';

/**
 * One shared once-a-second clock, subscribed to by whatever renders elapsed
 * time — keeps the re-render at the leaf instead of the list owner, and the
 * interval is ref-counted so it runs only while something is subscribed.
 */
const subscribers = new Set<() => void>();
let timer: number | null = null;
let nowMs = Date.now();

function subscribe(onChange: () => void): () => void {
  subscribers.add(onChange);
  if (timer === null) {
    // Re-stamp: cached value may be minutes stale since the last subscriber.
    nowMs = Date.now();
    timer = window.setInterval(() => {
      nowMs = Date.now();
      for (const notify of subscribers) notify();
    }, 1000);
  }
  return () => {
    subscribers.delete(onChange);
    if (subscribers.size === 0 && timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };
}

const snapshot = () => nowMs;

/** Milliseconds since the epoch, refreshed once a second. */
export function useSecondsClock(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
