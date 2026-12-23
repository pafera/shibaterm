import { useEffect, useRef, useState } from 'react';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import ErrorText from './ErrorText';
import { notifyError } from '../lib/notifications';
import {
  createPromptTemplate,
  deletePromptTemplate,
  extractPlaceholders,
  fillTemplate,
  loadPromptTemplates,
  updatePromptTemplate,
  validateTemplateBody,
  validateTemplateName,
} from '../lib/promptTemplates';
import type { PromptTemplate } from '../types';
import styles from './Modal.module.css';

interface Props {
  onClose: () => void;
  /**
   * Present only when opened somewhere that can act on a filled prompt (the
   * palette, the prompt queue). Absent, a row's only actions are edit/delete
   * — pure authoring, e.g. from Settings.
   */
  onUse?: (text: string) => void;
}

/**
 * Author, edit, delete, and (when `onUse` is given) fill and insert named
 * prompt templates.
 *
 * One modal for both jobs rather than two: a "fill" flow with no authoring
 * nearby would leave a typo undiscoverable until the next time it's used,
 * and authoring only ever matters in service of using a template later.
 */
export default function PromptTemplatesModal({ onClose, onUse }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(dialogRef);
  useModalDismiss(onClose);

  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Placeholders being filled in before `onUse`, or `null` while browsing.
  const [filling, setFilling] = useState<{
    template: PromptTemplate;
    values: Record<string, string>;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadPromptTemplates().then((list) => {
      if (!cancelled) {
        setTemplates(list);
        setLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setBody('');
    setError(null);
  };

  const startEdit = (template: PromptTemplate) => {
    setEditingId(template.id);
    setName(template.name);
    setBody(template.body);
    setError(null);
  };

  const save = async () => {
    const nameError = validateTemplateName(name, templates, editingId);
    if (nameError) return setError(nameError);
    const bodyError = validateTemplateBody(body);
    if (bodyError) return setError(bodyError);

    setSaving(true);
    setError(null);
    const trimmedName = name.trim();
    const saved =
      editingId === null
        ? await createPromptTemplate({ name: trimmedName, body })
        : await updatePromptTemplate(editingId, { name: trimmedName, body });
    setSaving(false);
    if (saved === null) {
      setError('Could not save the template.');
      return;
    }
    setTemplates((current) => {
      const rest = current.filter((t) => t.id !== saved.id);
      return [saved, ...rest];
    });
    resetForm();
  };

  const remove = async (id: number) => {
    // Optimistic, but reversible: gone from the strip at once, and put back if
    // the backend refuses — a swallowed failure would read as a successful
    // delete until the template reappeared on the next open.
    const removed = templates.find((t) => t.id === id);
    const index = templates.findIndex((t) => t.id === id);
    setTemplates((current) => current.filter((t) => t.id !== id));
    if (editingId === id) resetForm();
    const deleted = await deletePromptTemplate(id);
    if (!deleted) {
      if (removed) {
        setTemplates((current) => {
          if (current.some((t) => t.id === id)) return current;
          const next = [...current];
          next.splice(Math.max(0, Math.min(index, next.length)), 0, removed);
          return next;
        });
      }
      notifyError('Could not delete the template', 'It is still saved.');
    }
  };

  const startUse = (template: PromptTemplate) => {
    const placeholders = extractPlaceholders(template.body);
    if (placeholders.length === 0) {
      onUse?.(template.body);
      onClose();
      return;
    }
    setFilling({ template, values: Object.fromEntries(placeholders.map((p) => [p, ''])) });
  };

  const insertFilled = () => {
    if (!filling) return;
    onUse?.(fillTemplate(filling.template.body, filling.values));
    onClose();
  };

  return (
    <div
      className={styles.scrim}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Prompt templates"
        className={styles.panel}
      >
        <div className={styles.title}>Prompt Templates</div>

        {filling ? (
          <>
            <div className={styles.fieldWide}>
              <div className={styles.fieldLabelWide}>Fill in “{filling.template.name}”</div>
              {Object.keys(filling.values).map((placeholder) => (
                <div className={styles.field} key={placeholder}>
                  <div className={styles.fieldLabel}>{placeholder}</div>
                  <input
                    className={styles.input}
                    value={filling.values[placeholder]}
                    aria-label={`Value for ${placeholder}`}
                    autoFocus={Object.keys(filling.values)[0] === placeholder}
                    onChange={(e) =>
                      setFilling({
                        template: filling.template,
                        values: { ...filling.values, [placeholder]: e.target.value },
                      })
                    }
                  />
                </div>
              ))}
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.cancelButton}
                onClick={() => setFilling(null)}
              >
                Back
              </button>
              <button type="button" className={styles.primaryButton} onClick={insertFilled}>
                Insert
              </button>
            </div>
          </>
        ) : (
          <>
            {loaded && templates.length > 0 && (
              <div className={styles.fieldWide}>
                <div className={styles.fieldLabelWide}>Saved</div>
                <div className={styles.chips} role="group" aria-label="Saved templates">
                  {templates.map((template) => (
                    <span key={template.id} className={styles.presetChip}>
                      <button
                        type="button"
                        className={styles.presetChipBody}
                        onClick={() => (onUse ? startUse(template) : startEdit(template))}
                        title={template.body}
                        aria-label={
                          onUse
                            ? `Use template: ${template.name}`
                            : `Edit template: ${template.name}`
                        }
                      >
                        {template.name}
                      </button>
                      {onUse && (
                        <button
                          type="button"
                          className={styles.presetChipForget}
                          onClick={() => startEdit(template)}
                          aria-label={`Edit template: ${template.name}`}
                        >
                          ✎
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.presetChipForget}
                        onClick={() => void remove(template.id)}
                        aria-label={`Delete template: ${template.name}`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className={styles.fieldWide}>
              <div className={styles.fieldLabelWide}>
                {editingId === null ? 'New template' : 'Edit template'}
              </div>
              <input
                className={styles.input}
                placeholder="Name"
                value={name}
                aria-label="Template name"
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className={styles.fieldWide}>
              <textarea
                className={styles.input}
                placeholder="Run the tests in {{path}}, fix what fails, then {{next_step}}."
                value={body}
                rows={4}
                aria-label="Template body"
                onChange={(e) => setBody(e.target.value)}
              />
            </div>

            {error !== null && <ErrorText className={styles.error}>{error}</ErrorText>}

            <div className={styles.actions}>
              {editingId !== null && (
                <button type="button" className={styles.cancelButton} onClick={resetForm}>
                  Cancel edit
                </button>
              )}
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => void save()}
                disabled={saving || name.trim() === '' || body.trim() === ''}
              >
                {editingId === null ? 'Save template' : 'Save changes'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
