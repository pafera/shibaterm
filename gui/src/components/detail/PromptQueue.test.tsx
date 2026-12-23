import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import PromptQueue from './PromptQueue';
import { useUiStore } from '../../stores/ui';
import { MAX_QUEUED_PROMPTS } from '../../lib/promptQueue';
import type { Session, ToolCapabilities } from '../../types';

const CAPS: ToolCapabilities[] = [
  { id: 'claude-code', display_name: 'Claude Code', authoritative_state: true } as ToolCapabilities,
  { id: 'pi', display_name: 'pi', authoritative_state: false } as ToolCapabilities,
];

const SESSION_ID = 1;

const session = (overrides: Partial<Session> = {}): Session =>
  ({ id: SESSION_ID, tool: 'claude-code', ...overrides }) as Session;

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(CAPS);
  useUiStore.setState({ promptQueues: {} });
});

function typeAndQueue(text: string) {
  fireEvent.change(screen.getByLabelText('Prompt to queue'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Queue' }));
}

describe('PromptQueue', () => {
  it('queues a prompt and lists it in order', async () => {
    render(<PromptQueue session={session()} />);
    typeAndQueue('run the tests');
    typeAndQueue('fix what fails');

    const list = screen.getByLabelText('Queued prompts');
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('run the tests');
    expect(items[1]).toHaveTextContent('fix what fails');
  });

  it('clears the box after queueing, so the next step can be typed', () => {
    render(<PromptQueue session={session()} />);
    typeAndQueue('run the tests');
    expect(screen.getByLabelText('Prompt to queue')).toHaveValue('');
  });

  it('queues on Enter and takes a newline on Shift+Enter', () => {
    render(<PromptQueue session={session()} />);
    const box = screen.getByLabelText('Prompt to queue');
    fireEvent.change(box, { target: { value: 'run the tests' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(useUiStore.getState().promptQueues[1]).toBeUndefined();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(useUiStore.getState().promptQueues[1]).toEqual(['run the tests']);
  });

  it('removes one entry without disturbing the rest', () => {
    render(<PromptQueue session={session()} />);
    typeAndQueue('first');
    typeAndQueue('second');
    fireEvent.click(screen.getByRole('button', { name: 'Remove queued prompt 1' }));
    expect(useUiStore.getState().promptQueues[1]).toEqual(['second']);
  });

  it('clears the whole queue', () => {
    render(<PromptQueue session={session()} />);
    typeAndQueue('first');
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(useUiStore.getState().promptQueues[1]).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
  });

  it('shows the refusal instead of silently dropping an over-cap prompt', () => {
    render(<PromptQueue session={session()} />);
    for (let i = 0; i < MAX_QUEUED_PROMPTS; i += 1) typeAndQueue(`step ${i}`);
    typeAndQueue('one too many');
    expect(screen.getByText(/already has \d+ prompts queued/)).toBeTruthy();
    expect(useUiStore.getState().promptQueues[1]).toHaveLength(MAX_QUEUED_PROMPTS);
  });

  it('will not queue an empty prompt', () => {
    render(<PromptQueue session={session()} />);
    expect(screen.getByRole('button', { name: 'Queue' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Prompt to queue'), { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Queue' })).toBeDisabled();
  });

  it('explains a heuristic tool rather than greying the box out', async () => {
    // "Why can I not queue here" is a question a disabled field answers with
    // nothing, and the answer matters for every other number about the session.
    render(<PromptQueue session={session({ tool: 'pi' })} />);
    await waitFor(() => expect(screen.getByText(/turn has actually ended/)).toBeTruthy());
    expect(screen.queryByLabelText('Prompt to queue')).toBeNull();
  });

  it('explains a shell', async () => {
    render(<PromptQueue session={session({ tool: 'shell' })} />);
    await waitFor(() => expect(screen.getByText(/no turns to queue between/)).toBeTruthy());
  });

  it('keeps each session’s queue to itself', () => {
    const { rerender } = render(<PromptQueue session={session({ id: 1 })} />);
    typeAndQueue('for one');
    rerender(<PromptQueue session={session({ id: 2 })} />);
    expect(screen.queryByText('for one')).toBeNull();
    expect(useUiStore.getState().promptQueues[1]).toEqual(['for one']);
  });
});

describe('delivery failures', () => {
  /// The requeue is correct and was invisible. A queue silently retrying
  /// against a wedged PTY looks exactly like one waiting patiently — and the
  /// queue exists for the case where nobody is watching.
  it('says a delivery failed and was put back', async () => {
    useUiStore.setState({ promptDeliveryFailures: { [SESSION_ID]: 1 } });
    render(<PromptQueue session={session()} />);
    expect(await screen.findByText(/could not be delivered/)).toBeTruthy();
  });

  it('counts repeats rather than stacking notices', async () => {
    useUiStore.setState({ promptDeliveryFailures: { [SESSION_ID]: 3 } });
    render(<PromptQueue session={session()} />);
    expect(await screen.findByText(/3 deliveries failed/)).toBeTruthy();
  });

  it('can be dismissed', async () => {
    useUiStore.setState({ promptDeliveryFailures: { [SESSION_ID]: 1 } });
    render(<PromptQueue session={session()} />);
    fireEvent.click(await screen.findByLabelText('Dismiss delivery failure notice'));
    expect(useUiStore.getState().promptDeliveryFailures[SESSION_ID]).toBeUndefined();
  });

  it('counts a requeue', () => {
    useUiStore.setState({ promptDeliveryFailures: {} });
    useUiStore.getState().requeuePrompt(SESSION_ID, 'step two');
    expect(useUiStore.getState().promptDeliveryFailures[SESSION_ID]).toBe(1);
  });

  it('forgets the failures when the queue is cleared', () => {
    useUiStore.setState({ promptDeliveryFailures: { [SESSION_ID]: 2 } });
    useUiStore.getState().clearPromptQueue(SESSION_ID);
    expect(useUiStore.getState().promptDeliveryFailures[SESSION_ID]).toBeUndefined();
  });
});

describe('clearing the queue', () => {
  /// The one destructive action left with neither a confirm in front of it nor
  /// a window after it — and the cheapest of all of them to take back, because
  /// the queue is in memory and nothing else changed.
  it('offers an undo after a clear', async () => {
    useUiStore.setState({ promptQueues: { [SESSION_ID]: ['one', 'two'] } });
    render(<PromptQueue session={session()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Clear/ }));

    expect(await screen.findByText(/Cleared 2 prompts/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(useUiStore.getState().promptQueues[SESSION_ID]).toEqual(['one', 'two']);
  });

  /// Restoring a list the user has since rebuilt would silently duplicate what
  /// they just typed.
  it('retires the undo once the queue is written to again', () => {
    useUiStore.setState({ promptQueues: { [SESSION_ID]: ['one'] } });
    useUiStore.getState().clearPromptQueue(SESSION_ID);
    expect(useUiStore.getState().clearedPromptQueues[SESSION_ID]).toEqual(['one']);

    useUiStore.getState().enqueuePrompt(SESSION_ID, 'something new');
    expect(useUiStore.getState().clearedPromptQueues[SESSION_ID]).toBeUndefined();
  });

  it('restores the order the user chose rather than appending', () => {
    useUiStore.setState({ promptQueues: { [SESSION_ID]: ['first', 'second'] } });
    useUiStore.getState().clearPromptQueue(SESSION_ID);
    useUiStore.getState().undoClearPromptQueue(SESSION_ID);
    expect(useUiStore.getState().promptQueues[SESSION_ID]).toEqual(['first', 'second']);
  });

  it('offers nothing to undo after clearing an empty queue', () => {
    useUiStore.setState({ promptQueues: {} });
    useUiStore.getState().clearPromptQueue(SESSION_ID);
    expect(useUiStore.getState().clearedPromptQueues[SESSION_ID]).toBeUndefined();
  });

  it('is a no-op when there is nothing staged', () => {
    useUiStore.setState({ promptQueues: {}, clearedPromptQueues: {} });
    useUiStore.getState().undoClearPromptQueue(SESSION_ID);
    expect(useUiStore.getState().promptQueues[SESSION_ID]).toBeUndefined();
  });
});

describe('PromptQueue — templates', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'list_tool_capabilities' ? Promise.resolve(CAPS) : Promise.resolve([]),
    );
    useUiStore.setState({ promptQueues: {} });
  });

  it('opens the templates modal from the queue', async () => {
    render(<PromptQueue session={session()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Templates…' }));
    expect(await screen.findByRole('dialog', { name: 'Prompt templates' })).toBeInTheDocument();
  });

  it('queues a used template into this session', async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'list_tool_capabilities') return Promise.resolve(CAPS);
      if (cmd === 'list_prompt_templates') {
        return Promise.resolve([
          {
            id: 1,
            name: 'Fix tests',
            body: 'no placeholders',
            created_at: 'x',
            updated_at: 'x',
          },
        ]);
      }
      return Promise.resolve([]);
    });
    render(<PromptQueue session={session()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Templates…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use template: Fix tests' }));

    expect(useUiStore.getState().promptQueues[SESSION_ID]).toEqual(['no placeholders']);
    // Using a template closes the modal.
    expect(screen.queryByRole('dialog', { name: 'Prompt templates' })).not.toBeInTheDocument();
  });
});

describe('PromptQueue — send now', () => {
  const writes = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'write_pty');

  beforeEach(() => {
    useUiStore.setState({ promptQueues: {}, inAppNotifications: [] });
  });

  it('types the draft into a waiting session at once, bypassing the queue', async () => {
    render(<PromptQueue session={session({ status: 'waiting', pending_approval: null })} />);
    fireEvent.change(screen.getByLabelText('Prompt to queue'), {
      target: { value: 'run the tests' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    const [, bytes, options] = writes()[0];
    expect(new TextDecoder().decode(bytes as Uint8Array)).toBe('run the tests\r');
    expect(options).toEqual({ headers: { 'x-session-id': String(SESSION_ID) } });
    await waitFor(() => expect(screen.getByLabelText('Prompt to queue')).toHaveValue(''));
    expect(useUiStore.getState().promptQueues[SESSION_ID]).toBeUndefined();
  });

  it('keeps the draft when the write is refused, so nothing typed is lost', async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'write_pty' ? Promise.reject(new Error('pty closed')) : Promise.resolve(CAPS),
    );
    render(<PromptQueue session={session({ status: 'waiting', pending_approval: null })} />);
    fireEvent.change(screen.getByLabelText('Prompt to queue'), {
      target: { value: 'run the tests' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    await waitFor(() => expect(useUiStore.getState().inAppNotifications).toHaveLength(1));
    expect(screen.getByLabelText('Prompt to queue')).toHaveValue('run the tests');
  });

  // A running turn would take the keystrokes as input to the agent, and an open
  // approval dialog would take the first of them as its answer.
  it.each([
    ['a running turn', { status: 'active' as const, pending_approval: null }],
    ['an open approval', { status: 'waiting' as const, pending_approval: 'Bash' }],
  ])('is not offered against %s', (_, overrides) => {
    render(<PromptQueue session={session(overrides)} />);
    expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull();
  });
});

describe('PromptQueue — capabilities', () => {
  it('ignores a capability answer for the tool the session no longer runs', async () => {
    let answerFirst: (caps: ToolCapabilities[]) => void = () => {};
    invokeMock.mockReset();
    invokeMock
      .mockImplementationOnce(
        () =>
          new Promise<ToolCapabilities[]>((resolve) => {
            answerFirst = resolve;
          }),
      )
      .mockResolvedValue(CAPS);

    const { rerender } = render(<PromptQueue session={session({ tool: 'pi' })} />);
    rerender(<PromptQueue session={session({ tool: 'claude-code' })} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));

    // The late answer was asked about `pi`; applying it would refuse the queue
    // to a tool whose state is authoritative.
    await act(async () => answerFirst(CAPS));
    expect(screen.getByLabelText('Prompt to queue')).toBeInTheDocument();
    expect(screen.queryByText(/turn has actually ended/)).toBeNull();
  });
});
