import { describe, it, expect, beforeEach } from 'vitest';
import { useUiStore } from './ui';

// A caller must not read `inAppNotifications[list.length - 1].id` after
// `pushInAppNotification`. Once the store hits its cap (5), the next push evicts the oldest non-sticky
// entry, and a caller that has pushed multiple banners in a row (or one whose
// push races another) reads the wrong id and dismisses a stranger. The push
// itself returns the id it assigned — track the *returned* id.
describe('pushInAppNotification returns a stable id even past the cap', () => {
  beforeEach(() => {
    useUiStore.setState({ inAppNotifications: [], notificationHistory: [] });
  });

  it('lets the caller dismiss the exact banner it pushed, past the cap', () => {
    const ui = useUiStore.getState();

    // The banner we care about is the FIRST push. The next five evict it (it
    // is the oldest non-sticky entry); identifying it by list position would
    // name a stranger.
    const trackedId = ui.pushInAppNotification({
      kind: 'waiting',
      title: 'first',
      body: 'first',
      session_id: 0,
      pane_id: null,
    });

    const otherIds: number[] = [];
    for (let i = 0; i < 5; i++) {
      otherIds.push(
        ui.pushInAppNotification({
          kind: 'copied',
          title: `n${i}`,
          body: `n${i}`,
          session_id: 0,
          pane_id: null,
        }),
      );
    }

    // The queue is capped at 5 — `list[list.length - 1].id` is the last push,
    // not the tracked one.
    const list = useUiStore.getState().inAppNotifications;
    expect(list.length).toBe(5);
    expect(list.some((n) => n.id === trackedId)).toBe(false);
    expect(list[list.length - 1].id).toBe(otherIds[otherIds.length - 1]);

    // Ids are unique and monotonic — the tracked id remains distinct even
    // though the banner is gone from the visible queue.
    for (const id of otherIds) expect(id).not.toBe(trackedId);
  });

  it('assigns distinct ids for two same-tick pushes', () => {
    const a = useUiStore.getState().pushInAppNotification({
      kind: 'copied',
      title: 'a',
      body: 'a',
      session_id: 0,
      pane_id: null,
    });
    const b = useUiStore.getState().pushInAppNotification({
      kind: 'copied',
      title: 'b',
      body: 'b',
      session_id: 0,
      pane_id: null,
    });
    expect(a).not.toBe(b);
  });
});
