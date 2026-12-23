import styles from '../DetailPanel.module.css';

interface ProjectDangerZoneProps {
  projectName: string;
  /** True once "Delete Project" has been clicked and the confirm pair is showing. */
  armed: boolean;
  onArm: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function ProjectDangerZone({
  projectName,
  armed,
  onArm,
  onCancel,
  onConfirm,
}: ProjectDangerZoneProps) {
  return (
    <div className={styles.group} role="group" aria-label="Danger">
      <div className={styles.groupLabel}>Danger</div>
      {armed ? (
        <div className={styles.dangerActions}>
          <button
            type="button"
            className={styles.dangerConfirm}
            onClick={onConfirm}
            aria-label={`Confirm delete project ${projectName}`}
          >
            Confirm delete
          </button>
          <button
            type="button"
            className={styles.dangerCancel}
            onClick={onCancel}
            aria-label="Cancel delete project"
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={styles.dangerButton}
          onClick={onArm}
          aria-label={`Delete project ${projectName}`}
        >
          Delete Project
        </button>
      )}
    </div>
  );
}
