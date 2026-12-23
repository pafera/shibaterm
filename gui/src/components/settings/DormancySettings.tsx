import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../../stores/domain';
import { formatError } from '../../lib/errors';
import { Helper, SectionHeader, Segmented, SettingRow } from './controls';
import styles from '../SettingsPanel.module.css';

// Fixed set, not free-form: ends a running process, so a mistyped digit shouldn't be reachable. config.toml still takes any value.
const OPTIONS: { label: string; value: number }[] = [
  { label: 'Off', value: 0 },
  { label: '30m', value: 30 },
  { label: '2h', value: 120 },
  { label: '8h', value: 480 },
];

/**
 * Settings → Idle sessions: end the process behind a session nobody is using.
 * Saves on change, like Privacy: the gap before panel close is a gap in which
 * the old policy can still end a process. Reverts on write failure.
 */
export default function DormancySettings() {
  const { dormancy, setDormancy } = useDomainStore(
    useShallow((s) => ({ dormancy: s.dormancy, setDormancy: s.setDormancy })),
  );
  const [error, setError] = useState<string | null>(null);

  // `0` is this control's off; `null` is off in the config (backend refuses a literal 0 threshold).
  const selected = dormancy.end_idle_sessions_after_mins ?? 0;

  const choose = useCallback(
    async (mins: number) => {
      const next = { end_idle_sessions_after_mins: mins === 0 ? null : mins };
      setDormancy(next);
      setError(null);
      try {
        await invoke('save_dormancy', { dormancy: next });
      } catch (e) {
        setError(formatError(e));
        setDormancy(dormancy);
      }
    },
    [dormancy, setDormancy],
  );

  return (
    <>
      <SectionHeader title="IDLE SESSIONS" />
      <Helper tight>
        An AI session waiting for you still holds its process, and that process holds memory. After
        this long with no reply and no typing, ShibaTerm ends it and leaves the tab paused —
        clicking Resume picks the conversation up where it stopped. Shells are never touched: their
        state lives only in the process.
      </Helper>
      <SettingRow label="Pause after">
        <Segmented
          options={OPTIONS}
          value={selected}
          groupLabel="Idle timeout"
          onChange={(mins) => void choose(mins)}
        />
      </SettingRow>
      {selected > 0 && (
        <Helper tight>
          Only while ShibaTerm is in the background, so a session you are watching is never taken
          out from under you.
        </Helper>
      )}
      {error && (
        <div className={styles.storageStatus} data-kind="err" role="alert">
          {error}
        </div>
      )}
    </>
  );
}
