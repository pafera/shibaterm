import styles from '../Sidebar.module.css';
import { SIDEBAR_KEYS } from '../../lib/shortcutReference';

interface SidebarSearchProps {
  search: string;
  searching: boolean;
  onSearchChange: (value: string) => void;
  onSearchingChange: (searching: boolean) => void;
}

export default function SidebarSearch({
  search,
  searching,
  onSearchChange,
  onSearchingChange,
}: SidebarSearchProps) {
  return (
    <div className={styles.searchBar}>
      {searching ? (
        <input
          autoFocus
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              onSearchingChange(false);
              onSearchChange('');
            }
          }}
          // Only collapse when empty, or blurring with an active filter hides why the list is short.
          onBlur={() => {
            if (!search) onSearchingChange(false);
          }}
          className={styles.searchInput}
          placeholder="Filter projects..."
          aria-label="Filter projects"
        />
      ) : (
        <button
          type="button"
          className={styles.searchPlaceholder}
          onClick={() => onSearchingChange(true)}
          aria-label="Open project filter"
        >
          {SIDEBAR_KEYS.filter} filter...
        </button>
      )}
    </div>
  );
}
