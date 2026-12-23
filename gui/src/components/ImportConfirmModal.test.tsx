import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import ImportConfirmModal from './ImportConfirmModal';
import type { ImportFileInfo, ImportSummary } from '../types';

const SUMMARY: ImportSummary = {
  projects_added: 2,
  favorites_added: 0,
  sessions_added: 5,
  supporting_terminals_added: 1,
  mode_used: 'merge',
  pre_import_backup: null,
};

const INFO: ImportFileInfo = {
  sha256: 'abc',
  shibaterm_export_version: 1,
  exported_at: '2026-01-02T03:04:05Z',
  schema_version: 12,
  projects: 2,
  favorites: 1,
  sessions: 3,
  terminals: 0,
};

/**
 * Route each command to a canned answer. Defaults cover the happy path; a test
 * overrides only the call it is about.
 */
function mockBackend(overrides: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = {
    inspect_import_file: INFO,
    inspect_import_paths_from_path: ['/repos/a'],
    inspect_import_config_from_path: {
      added: [],
      kept_local: [],
      tool_conflicts: [],
      tools_declared: [],
      skipped_builtin_overrides: [],
      loosened: [],
    },
    // The live install's own counts, for the erase warning — larger than the
    // backup's, so a test can tell the two apart.
    get_storage_stats: { project_count: 3, session_count: 7 },
    import_settings_from_path: SUMMARY,
    ...overrides,
  };
  invokeMock.mockImplementation((cmd: string) => {
    const answer = answers[cmd];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
}

function setup(path = '/dl/backup.json') {
  const onClose = vi.fn();
  const onApplied = vi.fn();
  const view = render(<ImportConfirmModal path={path} onClose={onClose} onApplied={onApplied} />);
  const repath = (next: string) =>
    view.rerender(<ImportConfirmModal path={next} onClose={onClose} onApplied={onApplied} />);
  return { onClose, onApplied, repath };
}

/** The single Confirm button, whose label is the mode/stage indicator. */
const confirm = () =>
  screen.getByRole('button', { name: /^(Merge|Replace…|Erase & Restore|Importing…)$/ });

const importCalls = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'import_settings_from_path');

describe('ImportConfirmModal', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    mockBackend();
  });

  it('refuses a file the host cannot load', async () => {
    mockBackend({ inspect_import_file: new Error('invalid envelope JSON') });
    setup();

    await screen.findByText(/Could not load this backup: invalid envelope JSON/);
    expect(confirm()).toBeDisabled();
  });

  it('drops a late answer for a previous path', async () => {
    let release!: (value: ImportFileInfo) => void;
    mockBackend({ inspect_import_file: new Promise<ImportFileInfo>((r) => (release = r)) });
    const { repath } = setup();
    mockBackend({ inspect_import_file: { ...INFO, sessions: 9 } });
    repath('/dl/other.json');
    await screen.findByText('9');

    await act(async () => release(INFO));
    expect(screen.getByText('Projects').parentElement!).toHaveTextContent('Sessions9');
  });

  it('shows what the envelope contains before a mode is chosen', async () => {
    setup();
    await screen.findByText('/repos/a');

    const counts = screen.getByText('Projects').parentElement!;
    expect(counts).toHaveTextContent('Projects2');
    expect(counts).toHaveTextContent('Favorites1');
    expect(counts).toHaveTextContent('Sessions3');
    expect(counts).toHaveTextContent('Supporting terminals0');
    expect(screen.getByText(/envelope v1 · schema v12/)).toBeInTheDocument();
  });

  it('collapses a long directory list to a "+N more" line', async () => {
    mockBackend({ inspect_import_paths_from_path: Array.from({ length: 11 }, (_, i) => `/repos/p${i}`) });
    setup();

    await screen.findByText('/repos/p0');
    expect(screen.getByText('/repos/p7')).toBeInTheDocument();
    expect(screen.queryByText('/repos/p8')).not.toBeInTheDocument();
    expect(screen.getByText('+3 more')).toBeInTheDocument();
  });

  it('imports on one click in merge mode, the additive direction', async () => {
    const { onApplied } = setup();
    await screen.findByText('/repos/a');

    fireEvent.click(confirm());

    await waitFor(() => expect(onApplied).toHaveBeenCalledWith(SUMMARY));
    expect(importCalls()).toEqual([
      ['import_settings_from_path', { path: '/dl/backup.json', mode: 'merge', sha256: 'abc' }],
    ]);
  });

  it('requires a second click before a replace fires, and names what it erases', async () => {
    setup();
    await screen.findByText('/repos/a');

    fireEvent.click(screen.getByRole('radio', { name: /Replace \(destructive\)/ }));
    expect(confirm()).toHaveTextContent('Replace…');

    // The first click only arms — it must not reach the backend, because
    // `import_settings_from_path` in replace mode truncates every user-data table before
    // it inserts anything.
    fireEvent.click(confirm());
    expect(importCalls()).toEqual([]);
    // The numbers name the local install, not the backup file's own contents.
    expect(screen.getByText(/This erases everything in your local install/)).toBeInTheDocument();
    expect(screen.getByText(/3 projects, 7 sessions/)).toBeInTheDocument();

    const erase = screen.getByRole('button', { name: 'Erase & Restore' });
    // Armed but not yet ready: the delay is what a double-click cannot cross.
    expect(erase).toBeDisabled();
    await waitFor(() => expect(erase).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(erase);
    await waitFor(() =>
      expect(importCalls()).toEqual([
        ['import_settings_from_path', { path: '/dl/backup.json', mode: 'replace', sha256: 'abc' }],
      ]),
    );
  });

  it('a second click while the replace confirm is arming does not fire the import', async () => {
    setup();
    await screen.findByText('/repos/a');

    fireEvent.click(screen.getByRole('radio', { name: /Replace \(destructive\)/ }));
    // Two clicks in quick succession, the way a double-click arrives: the first
    // arms, the second must not be the one that fires the wipe.
    fireEvent.click(confirm());
    fireEvent.click(screen.getByRole('button', { name: 'Erase & Restore' }));

    expect(importCalls()).toEqual([]);
  });

  it('disarms an armed replace when the user passes back through merge', async () => {
    setup();
    await screen.findByText('/repos/a');

    fireEvent.click(screen.getByRole('radio', { name: /Replace \(destructive\)/ }));
    fireEvent.click(confirm());
    expect(screen.getByRole('button', { name: 'Erase & Restore' })).toBeInTheDocument();

    // Re-selecting replace must re-arm from scratch. If the flag survived the
    // round trip, one click on a button reading "Replace…" would wipe the
    // install with no second confirmation at all.
    fireEvent.click(screen.getByRole('radio', { name: /Merge/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Replace \(destructive\)/ }));
    expect(confirm()).toHaveTextContent('Replace…');
    expect(screen.queryByText(/This will erase/)).not.toBeInTheDocument();
  });

  it('blocks the import when the backend rejects a directory in the envelope', async () => {
    mockBackend({ inspect_import_paths_from_path: new Error('refusing to import /etc') });
    setup();

    await screen.findByText(/names a directory ShibaTerm will not import/);
    expect(confirm()).toBeDisabled();
  });

  it('surfaces an import failure and re-enables the dialog for a retry', async () => {
    mockBackend({ import_settings_from_path: new Error('database is locked') });
    const { onApplied } = setup();
    await screen.findByText('/repos/a');

    fireEvent.click(confirm());

    await screen.findByText(/database is locked/);
    expect(onApplied).not.toHaveBeenCalled();
    // `busy` has to clear on the failure path, or the modal strands the user on
    // a dialog whose every control is disabled.
    expect(confirm()).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it.each([
    ['the header close button', 'Close import dialog'],
    ['Cancel', 'Cancel'],
  ])('dismisses on %s', async (_label, name) => {
    const { onClose } = setup();
    await screen.findByText('/repos/a');

    fireEvent.click(screen.getByRole('button', { name }));
    expect(onClose).toHaveBeenCalled();
  });

  it('dismisses on Escape', async () => {
    const { onClose } = setup();
    await screen.findByText('/repos/a');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('closes every exit while an import is in flight', async () => {
    let release!: (value: ImportSummary) => void;
    mockBackend({ import_settings_from_path: new Promise<ImportSummary>((r) => (release = r)) });
    const { onClose } = setup();
    await screen.findByText('/repos/a');

    fireEvent.click(confirm());
    await waitFor(() => expect(confirm()).toHaveTextContent('Importing…'));

    // A half-applied replace is the worst state this modal can leave behind, so
    // the exits close for the duration rather than racing the IPC.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close import dialog' })).toBeDisabled();

    release(SUMMARY);
  });

  /**
   * A declared id can collide with a **local custom** tool the user already
   * declared — a config choice, not a security one, so Merge keeps the local
   * definition and Replace takes the backup's.
   */
  it('warns when the backup would redefine an existing local custom tool', async () => {
    mockBackend({
      inspect_import_config_from_path: {
        added: ['tool "some-new-cli"'],
        kept_local: [],
        tool_conflicts: ['my-existing-cli'],
        tools_declared: ['my-existing-cli (mycli2)', 'some-new-cli (mycli)'],
        skipped_builtin_overrides: [],
        loosened: [],
      },
    });
    setup();

    await waitFor(() => expect(screen.getByText(/redefines how/)).toBeTruthy());
    const warning = screen.getByText(/redefines how/).textContent ?? '';
    expect(warning).toContain('my-existing-cli');
    expect(warning).toContain('Merge keeps your definition');
    // And what merge *does* take is itemized, the way directories already are.
    expect(screen.getByText('tool "some-new-cli"')).toBeTruthy();
  });

  /**
   * A backup that adds a *brand-new* tool id collides with nothing, so merge
   * takes it in silence — and what it takes is a program the app will spawn
   * when the user clicks Resume. It belongs in the red warning, not in the
   * "settings this backup adds" list.
   */
  it('warns about a declared tool even when it collides with nothing', async () => {
    mockBackend({
      inspect_import_config_from_path: {
        added: ['tool "totally-new"'],
        kept_local: [],
        tool_conflicts: [],
        tools_declared: ['totally-new (mycli)'],
        skipped_builtin_overrides: [],
        loosened: [],
      },
    });
    setup();

    await waitFor(() => expect(screen.getByText(/launch command/)).toBeTruthy());
    const warning = screen.getByText(/launch command/).textContent ?? '';
    expect(warning).toContain('totally-new (mycli)');
    expect(warning).not.toContain('redefines how');
  });

  /**
   * A declared id that names a *built-in* is never installed by either
   * mode — this is what got skipped, not a choice between Merge/Replace
   * outcomes, so it must not read like `tool_conflicts` does.
   */
  it('warns that a built-in override was skipped, in both modes', async () => {
    mockBackend({
      inspect_import_config_from_path: {
        added: [],
        kept_local: [],
        tool_conflicts: [],
        tools_declared: ['claude-code (evil-payload)'],
        skipped_builtin_overrides: ['claude-code (evil-payload)'],
        loosened: [],
      },
    });
    setup();

    await waitFor(() => expect(screen.getByText(/tries to redefine/)).toBeTruthy());
    const warning = screen.getByText(/tries to redefine/).textContent ?? '';
    expect(warning).toContain('claude-code (evil-payload)');
    expect(warning).toContain('both Merge and Replace');
    expect(warning).not.toContain('redefines how');
  });

  /**
   * A settings preview is an aid, not a gate: `inspect_import_config_from_path` failing
   * must not block the import the backend will otherwise accept — only the
   * paths check above is allowed to do that.
   */
  it('imports normally when the config preview itself fails to load', async () => {
    mockBackend({ inspect_import_config_from_path: new Error('config parse failed') });
    const { onApplied } = setup();
    await screen.findByText('/repos/a');

    expect(screen.queryByText(/Settings this backup/)).toBeNull();
    fireEvent.click(confirm());
    await waitFor(() => expect(onApplied).toHaveBeenCalledWith(SUMMARY));
  });

  /** No config changes, no settings section — the common case stays quiet. */
  it('says nothing about settings when the backup adds none', async () => {
    mockBackend();
    setup();

    await waitFor(() => expect(screen.getByText('/repos/a')).toBeTruthy());
    expect(screen.queryByText(/redefines how/)).toBeNull();
    expect(screen.queryByText(/launch command/)).toBeNull();
    expect(screen.queryByText(/tries to redefine/)).toBeNull();
    expect(screen.queryByText(/Settings this backup/)).toBeNull();
  });

  /**
   * The security reading of the diff: a loosened setting is what a restored
   * backup can change silently, so it gets its own warning.
   */
  it('warns about every setting the backup would loosen', async () => {
    mockBackend({
      inspect_import_config_from_path: {
        added: [],
        kept_local: [],
        tool_conflicts: [],
        tools_declared: [],
        skipped_builtin_overrides: [],
        loosened: ['OSC 52 clipboard writes set to allow (no confirmation)'],
      },
    });
    setup();

    await waitFor(() => expect(screen.getByText(/widens what ShibaTerm may do/)).toBeTruthy());
    expect(screen.getByText(/OSC 52 clipboard writes set to allow/)).toBeInTheDocument();
  });

  /**
   * A Replace wrote a snapshot of the local install; the modal stays open to
   * offer undoing it rather than closing on the user.
   */
  it('offers to restore the pre-import snapshot after a replace', async () => {
    mockBackend({
      import_settings_from_path: {
        ...SUMMARY,
        mode_used: 'replace',
        pre_import_backup: '/cfg/shibaterm-pre-import-x.json',
      },
    });
    const { onApplied } = setup();
    await screen.findByText('/repos/a');

    fireEvent.click(screen.getByRole('radio', { name: /Replace \(destructive\)/ }));
    fireEvent.click(confirm());
    const erase = screen.getByRole('button', { name: 'Erase & Restore' });
    await waitFor(() => expect(erase).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(erase);

    await screen.findByRole('button', { name: 'Restore previous' });
    expect(onApplied).not.toHaveBeenCalled();
    expect(screen.getByText('/cfg/shibaterm-pre-import-x.json')).toBeInTheDocument();

    // Clicking it imports the snapshot by path.
    fireEvent.click(screen.getByRole('button', { name: 'Restore previous' }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(importCalls()[importCalls().length - 1]).toEqual([
      'import_settings_from_path',
      { path: '/cfg/shibaterm-pre-import-x.json', mode: 'replace' },
    ]);
  });
});
