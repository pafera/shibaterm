import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
const saveDialog = vi.fn();
const openDialog = vi.fn();
vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: (...args: unknown[]) => saveDialog(...args),
  open: (...args: unknown[]) => openDialog(...args),
}));

import BackupSettings from './BackupSettings';

/**
 * The export half of Settings → Backup.
 *
 * This component does not apply an import — it hands the chosen path to `ImportConfirmModal`, which owns the destructive `replace` path and
 * is tested separately. What it does own is what *leaves* the machine: the
 * redaction opt-in, and the two cancel paths where a dialog dismissal must not
 * be reported as a failure.
 *
 * The redaction flag is the reason these tests are worth writing. It decides
 * whether an exported file carries the user's home paths and any secret-shaped
 * values in their session titles, and it is a boolean with no other guard — a
 * default flipped by an unrelated refactor would be invisible in review and
 * would first be noticed in a bug report someone had already posted publicly.
 */

const REDACT_LABEL = /Redact home paths and secrets/;
const callsTo = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);

function renderPanel(over: Partial<React.ComponentProps<typeof BackupSettings>> = {}) {
  const onStatusChange = vi.fn();
  const onImportFileChosen = vi.fn();
  render(
    <BackupSettings
      status={null}
      onStatusChange={onStatusChange}
      onImportFileChosen={onImportFileChosen}
      {...over}
    />,
  );
  return { onStatusChange, onImportFileChosen };
}

beforeEach(() => {
  invokeMock.mockReset();
  saveDialog.mockReset();
  openDialog.mockReset();
  invokeMock.mockResolvedValue(null);
});

describe('BackupSettings export', () => {
  // Off by default is deliberate: a true backup needs real paths to round-trip.
  // The test pins the default because the whole point of the flag is that the
  // user opts in for one click, and a silent flip either way is a bug nobody
  // sees until the file is already somewhere.
  it('does not redact unless the user asks', async () => {
    saveDialog.mockResolvedValue('/tmp/backup.json');
    renderPanel();

    expect(screen.getByLabelText(REDACT_LABEL)).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }));

    await waitFor(() => expect(callsTo('export_settings_to_path')).toHaveLength(1));
    expect(callsTo('export_settings_to_path')[0][1]).toEqual({ path: '/tmp/backup.json', redactForSharing: false });
  });

  it('passes the redaction opt-in through to the export', async () => {
    saveDialog.mockResolvedValue('/tmp/backup.json');
    renderPanel();

    fireEvent.click(screen.getByLabelText(REDACT_LABEL));
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }));

    await waitFor(() => expect(callsTo('export_settings_to_path')).toHaveLength(1));
    expect(callsTo('export_settings_to_path')[0][1]).toEqual({ path: '/tmp/backup.json', redactForSharing: true });
  });

  it('writes the export to the path the user chose', async () => {
    saveDialog.mockResolvedValue('/tmp/backup.json');
    const { onStatusChange } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Export…' }));

    await waitFor(() =>
      expect(onStatusChange).toHaveBeenCalledWith({
        kind: 'ok',
        text: 'Exported to /tmp/backup.json',
      }),
    );
  });

  // A dismissed save dialog is the user deciding not to export. Reporting it as
  // a failure would teach them to ignore the status line, which is the same
  // line a real failure has to arrive on.
  it('treats a cancelled save dialog as nothing happening', async () => {
    saveDialog.mockResolvedValue(null);
    const { onStatusChange } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Export…' }));

    await waitFor(() => expect(saveDialog).toHaveBeenCalledOnce());
    expect(callsTo('export_settings_to_path')).toHaveLength(0);
    // The only call is the pre-flight clear, never an error.
    expect(onStatusChange.mock.calls.every(([s]) => s === null)).toBe(true);
  });

  it('reports a failed export rather than leaving the panel silent', async () => {
    saveDialog.mockResolvedValue('/tmp/backup.json');
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'export_settings_to_path' ? Promise.reject(new Error('disk full')) : Promise.resolve(null),
    );
    const { onStatusChange } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Export…' }));

    await waitFor(() =>
      expect(onStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'err', text: expect.stringContaining('Export failed') }),
      ),
    );
  });
});

describe('BackupSettings import hand-off', () => {
  // This component picks; `ImportConfirmModal` decides.
  it('hands the path to the confirm modal without reading or applying anything', async () => {
    openDialog.mockResolvedValue('/tmp/backup.json');
    const { onImportFileChosen } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Import…' }));

    await waitFor(() => expect(onImportFileChosen).toHaveBeenCalledWith('/tmp/backup.json'));
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('treats a cancelled open dialog as nothing happening', async () => {
    openDialog.mockResolvedValue(null);
    const { onImportFileChosen, onStatusChange } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Import…' }));

    await waitFor(() => expect(openDialog).toHaveBeenCalledOnce());
    expect(onImportFileChosen).not.toHaveBeenCalled();
    expect(onStatusChange.mock.calls.every(([s]) => s === null)).toBe(true);
  });

  // The dialog can hand back an array when `multiple` is misconfigured. The
  // guard exists; this pins it, because an
  // array path handed to the host would fail in a way the user cannot act on.
  it('ignores a non-string path rather than passing it to the backend', async () => {
    openDialog.mockResolvedValue(['/tmp/a.json', '/tmp/b.json']);
    const { onImportFileChosen } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Import…' }));

    await waitFor(() => expect(openDialog).toHaveBeenCalledOnce());
    expect(onImportFileChosen).not.toHaveBeenCalled();
  });

  it('reports a failed dialog', async () => {
    openDialog.mockRejectedValue(new Error('no dialog'));
    const { onStatusChange, onImportFileChosen } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Import…' }));

    await waitFor(() =>
      expect(onStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'err', text: expect.stringContaining('Import failed') }),
      ),
    );
    expect(onImportFileChosen).not.toHaveBeenCalled();
  });
});
