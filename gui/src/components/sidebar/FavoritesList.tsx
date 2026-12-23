import { Project } from '../../types';
import { parentDirLabel } from '../../lib/paths';
import styles from '../Sidebar.module.css';
import CloseIcon from './CloseIcon';

interface FavoritesListProps {
  favoriteProjectIds: number[];
  projectById: Map<number, Project>;
  onOpen: (projectId: number) => void;
  onRemove: (projectId: number) => void;
}

export default function FavoritesList({
  favoriteProjectIds,
  projectById,
  onOpen,
  onRemove,
}: FavoritesListProps) {
  if (favoriteProjectIds.length === 0) return null;

  return (
    <section className={styles.section} aria-label="Favorites">
      <div className={styles.sectionLabel}>Favorites</div>
      <div role="list" aria-label="Favorites">
        {favoriteProjectIds.map((projectId) => {
          const project = projectById.get(projectId);
          if (!project) return null;
          return (
            <div key={projectId} role="listitem" className={styles.row}>
              <button
                type="button"
                className={styles.rowBody}
                onClick={() => onOpen(projectId)}
                aria-label={`Open favorite: ${project.name}`}
              >
                <span className={styles.favoriteMarker} aria-hidden="true">
                  ★
                </span>
                <span className={styles.rowText}>
                  <span className={styles.rowTitle}>{project.name}</span>
                  <span className={styles.rowSubtitle}>{parentDirLabel(project.path)}</span>
                </span>
              </button>
              <button
                type="button"
                className={styles.closeButton}
                onClick={() => onRemove(projectId)}
                aria-label={`Remove favorite: ${project.name}`}
              >
                <CloseIcon />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
