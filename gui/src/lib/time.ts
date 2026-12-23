/**
 * Coarse relative time, e.g. "42s ago", "3m 20s ago", "2h 5m ago", "4d 1h ago".
 * Two units above a minute: one alone reads as falsely precise for a session
 * list ("2h ago" covers two hours), three is noise.
 */
import { AGO_SUFFIX, formatDurationUnit } from './intl';

export function timeAgo(isoString: string): string {
  const diff = (Date.now() - new Date(isoString).getTime()) / 1000;
  const unit = formatDurationUnit;
  if (diff < 60) return `${unit(Math.floor(diff), 'second')} ${AGO_SUFFIX}`;
  if (diff < 3600) {
    const m = Math.floor(diff / 60);
    const s = Math.floor(diff % 60);
    return `${unit(m, 'minute')} ${unit(s, 'second')} ${AGO_SUFFIX}`;
  }
  if (diff < 86400) {
    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    return `${unit(h, 'hour')} ${unit(m, 'minute')} ${AGO_SUFFIX}`;
  }
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  return `${unit(d, 'day')} ${unit(h, 'hour')} ${AGO_SUFFIX}`;
}
