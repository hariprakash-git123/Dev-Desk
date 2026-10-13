import {
  createTaskSchema,
  taskPriorities,
  taskStatuses,
  type Project,
  type Repository,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from '@devdesk/shared';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { saveFailure, validationErrors, type FieldErrors } from '../lib/forms';
import * as workspace from '../lib/workspace-api';
import { priorityLabel, statusLabel } from './rows';
import { Button, Field, inputClass } from './ui';

/**
 * Adds a task, or edits the one passed in. When a save fails, the form keeps
 * everything that was typed and shows why.
 */
export function TaskForm({
  task,
  projects,
  repositories,
  defaultProjectId,
  onSaved,
  onCancel,
}: {
  task?: Task;
  projects: Project[];
  repositories: Repository[];
  defaultProjectId?: string;
  onSaved: (task: Task) => void;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [projectId, setProjectId] = useState(
    task?.projectId ?? defaultProjectId ?? projects[0]?.id ?? '',
  );
  const [repositoryId, setRepositoryId] = useState(task?.repositoryId ?? '');
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'medium');
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? 'todo');
  const [dueAt, setDueAt] = useState(task?.dueAt ?? '');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const idPrefix = task ? `task-${task.id}` : 'task';

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitError(null);
    const parsed = createTaskSchema.safeParse({
      title,
      projectId,
      repositoryId: repositoryId || null,
      priority,
      dueAt: dueAt || null,
    });
    if (!parsed.success) {
      setErrors(validationErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const saved = task
        ? await workspace.updateTask(task.id, { ...parsed.data, status })
        : await workspace.createTask(parsed.data);
      if (!task) {
        // Keep the project, repository and priority: the next task is often alike.
        setTitle('');
        setDueAt('');
      }
      onSaved(saved);
    } catch (error) {
      const failure = saveFailure(error, 'The task could not be saved.');
      setErrors(failure.fields);
      setSubmitError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-6"
    >
      <div className="sm:col-span-2 lg:col-span-6">
        <Field id={`${idPrefix}-title`} label="Task" error={errors.title}>
          {(props) => (
            <input
              {...props}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="What needs doing?"
              className={inputClass}
            />
          )}
        </Field>
      </div>
      <div className="lg:col-span-2">
        <Field id={`${idPrefix}-project`} label="Project" error={errors.projectId}>
          {(props) => (
            <select
              {...props}
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              className={inputClass}
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <div className="lg:col-span-2">
        <Field
          id={`${idPrefix}-repository`}
          label="Repository (optional)"
          error={errors.repositoryId}
        >
          {(props) => (
            <select
              {...props}
              value={repositoryId}
              onChange={(event) => setRepositoryId(event.target.value)}
              className={inputClass}
            >
              <option value="">None</option>
              {repositories.map((repo) => (
                <option key={repo.id} value={repo.id}>
                  {repo.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <Field id={`${idPrefix}-priority`} label="Priority" error={errors.priority}>
        {(props) => (
          <select
            {...props}
            value={priority}
            onChange={(event) => setPriority(event.target.value as TaskPriority)}
            className={inputClass}
          >
            {taskPriorities.map((value) => (
              <option key={value} value={value}>
                {priorityLabel[value]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field id={`${idPrefix}-due`} label="Due date (optional)" error={errors.dueAt}>
        {(props) => (
          <input
            {...props}
            type="date"
            value={dueAt}
            onChange={(event) => setDueAt(event.target.value)}
            className={inputClass}
          />
        )}
      </Field>
      {task && (
        <div className="lg:col-span-2">
          <Field id={`${idPrefix}-status`} label="Status" error={errors.status}>
            {(props) => (
              <select
                {...props}
                value={status}
                onChange={(event) => setStatus(event.target.value as TaskStatus)}
                className={inputClass}
              >
                {taskStatuses.map((value) => (
                  <option key={value} value={value}>
                    {statusLabel[value]}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-6">
        <Button type="submit" variant="primary" disabled={saving}>
          {!task && <Plus size={16} aria-hidden="true" />}
          {saving ? 'Saving…' : task ? 'Save changes' : 'Add task'}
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
