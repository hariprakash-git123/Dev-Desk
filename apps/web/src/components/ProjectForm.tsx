import {
  createProjectSchema,
  projectStatuses,
  type Project,
  type ProjectStatus,
  type Repository,
} from '@devdesk/shared';
import { useState, type FormEvent } from 'react';
import { saveFailure, validationErrors, type FieldErrors } from '../lib/forms';
import * as workspace from '../lib/workspace-api';
import { Button, Field, inputClass } from './ui';

export const projectStatusLabel: Record<ProjectStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  done: 'Done',
};

/**
 * Creates a project, or edits the one passed in. When a save fails, the form
 * keeps everything that was typed and shows why.
 */
export function ProjectForm({
  project,
  repositories,
  onSaved,
  onCancel,
}: {
  project?: Project;
  repositories: Repository[];
  onSaved: (project: Project) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'active');
  const [repositoryIds, setRepositoryIds] = useState<string[]>(project?.repositoryIds ?? []);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const idPrefix = project ? `project-${project.id}` : 'new-project';

  function toggleRepository(id: string) {
    setRepositoryIds((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitError(null);
    const parsed = createProjectSchema.safeParse({ name, description, status, repositoryIds });
    if (!parsed.success) {
      setErrors(validationErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const saved = project
        ? await workspace.updateProject(project.id, parsed.data)
        : await workspace.createProject(parsed.data);
      if (!project) {
        setName('');
        setDescription('');
        setStatus('active');
        setRepositoryIds([]);
      }
      onSaved(saved);
    } catch (error) {
      const failure = saveFailure(error, 'The project could not be saved.');
      setErrors(failure.fields);
      setSubmitError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="grid gap-4 p-4 sm:grid-cols-3">
      <div className="sm:col-span-2">
        <Field id={`${idPrefix}-name`} label="Project name" error={errors.name}>
          {(props) => (
            <input
              {...props}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Checkout rebuild"
              className={inputClass}
            />
          )}
        </Field>
      </div>
      <Field id={`${idPrefix}-status`} label="Status" error={errors.status}>
        {(props) => (
          <select
            {...props}
            value={status}
            onChange={(event) => setStatus(event.target.value as ProjectStatus)}
            className={inputClass}
          >
            {projectStatuses.map((value) => (
              <option key={value} value={value}>
                {projectStatusLabel[value]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="sm:col-span-3">
        <Field
          id={`${idPrefix}-description`}
          label="Description (optional)"
          error={errors.description}
        >
          {(props) => (
            <textarea
              {...props}
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What is this project for?"
              className={`${inputClass} py-2`}
            />
          )}
        </Field>
      </div>
      <fieldset className="sm:col-span-3">
        <legend className="mb-1 text-sm font-semibold text-ink">Repositories (optional)</legend>
        {repositories.length === 0 ? (
          <p className="text-sm text-muted">
            You are not tracking any repositories yet. Choose some in Settings, then link them here.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            {repositories.map((repo) => (
              <li key={repo.id}>
                <label className="flex min-h-8 items-center gap-2 font-mono text-sm">
                  <input
                    type="checkbox"
                    checked={repositoryIds.includes(repo.id)}
                    onChange={() => toggleRepository(repo.id)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  {repo.owner}/{repo.name}
                </label>
              </li>
            ))}
          </ul>
        )}
        {errors.repositoryIds && (
          <p className="mt-1 text-xs font-semibold text-down">{errors.repositoryIds}</p>
        )}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? 'Saving…' : project ? 'Save changes' : 'Create project'}
        </Button>
        {onCancel && (
          <Button onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
        )}
        {submitError && (
          <p role="alert" className="text-sm font-semibold text-down">
            {submitError}
          </p>
        )}
      </div>
    </form>
  );
}
