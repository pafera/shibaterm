import { describe, it, expect, beforeEach } from 'vitest';
import { notifyIfConversationLost } from './lostConversation';
import { useUiStore } from '../stores/ui';

const toasts = () => useUiStore.getState().inAppNotifications;

describe('notifyIfConversationLost', () => {
  beforeEach(() => {
    for (const n of toasts()) useUiStore.getState().removeInAppNotification(n.id);
  });

  it('says nothing when the conversation was actually resumed', () => {
    notifyIfConversationLost({ lost_conversation: false }, 'claude-code');
    expect(toasts()).toHaveLength(0);
  });

  // The pane looks the same either way, so the toast is the only thing
  // standing between "fresh conversation" and "my history is gone".
  it('names the tool it started a fresh session with', () => {
    notifyIfConversationLost({ lost_conversation: true }, 'claude-code');
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].title).toBe('Started a new Claude Code session');
    expect(toasts()[0].kind).toBe('info');
  });

  it('still reads when the tool is unknown to the store', () => {
    notifyIfConversationLost({ lost_conversation: true }, '');
    expect(toasts()[0].title).toBe('Started a new session');
  });
});
