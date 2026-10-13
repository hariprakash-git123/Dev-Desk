import {
  createTaskSchema,
  taskPriorities,
  taskStatuses,
  type Project,
  type Repository,
  type TaskPriority,
  type TaskStatus,
} from '@devdesk/shared';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { priorityLabel, statusLabel, TaskRow } from '../components/rows';
import {
  AsyncView,
  Button,
  cx,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Panel,
} from '../components/ui';
import * as api from '../lib/api';
import { useAsync } from '../lib/useAsync';

type FieldErrors = Partial<Record<'title' | 'projectId' | 'dueAt', string>>;

function NewTaskForm({
  projects,
  repositories,
  onCreated,
}: {
  projects: Project[];
  repositories: Repository[];
  onCreated: () => void;
}) {
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [repositoryId, setRepositoryId] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueAt, setDueAt] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'title' || key === 'projectId' || key === 'dueAt') next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await api.createTask(parsed.data);
      setTitle('');
      setDueAt('');
      onCreated();
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'The task could not be added.');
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
        <Field id="task-title" label="Task" error={errors.title}>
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
        <Field id="task-project" label="Project" error={errors.projectId}>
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
        <Field id="task-repository" label="Repository (optional)">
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
      <Field id="task-priority" label="Priority">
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
      <Field id="task-due" label="Due date (optional)" error={errors.dueAt}>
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
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-6">
        <Button type="submit" variant="primary" disabled={saving}>
          <Plus size={16} aria-hidden="true" />
          {saving ? 'Adding…' : 'Add task'}
        </Button>
        {submitError && (
          <p role="alert" className="text-sm font-semibold text-down">
            {submitError}
          </p>
        )}
      </div>
    </form>
  );
}

export function Tasks() {
  const result = useAsync(async () => {
    const [tasks, projects, repositories] = await Promise.all([
      api.listTasks(),
      api.listProjects(),
      api.listRepositories(),
    ]);
    return { tasks, projects, repositories };
  }, []);
  const [status, setStatus] = useState<TaskStatus | 'open' | 'all'>('open');
  const [query, setQuery] = useState('');

  return (
    <>
      <PageHeader title="Tasks" description="Your own to-do list across every project." />
      <AsyncView result={result} rows={5}>
        {({ tasks, projects, repositories }) => {
          const needle = query.trim().toLowerCase();
          const visible = tasks
            .filter((task) =>
              status === 'all'
                ? true
                : status === 'open'
                  ? task.status !== 'done'
                  : task.status === status,
            )
            .filter((task) => task.title.toLowerCase().includes(needle))
            // Dated tasks first, soonest at the top; undated tasks keep their order below.
            .sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'));

          return (
            <div className="space-y-6">
              <Panel title="Add a task">
                {projects.length === 0 ? (
                  <EmptyState title="Create a project first">
                    Every task belongs to a project.
                  </EmptyState>
                ) : (
                  <NewTaskForm
                    projects={projects}
                    repositories={repositories}
                    onCreated={result.reload}
                  />
                )}
              </Panel>

              <div>
                <div className="mb-3 flex flex-wrap gap-3">
                  <div>
                    <label htmlFor="task-search" className="sr-only">
                      Search tasks
                    </label>
                    <input
                      id="task-search"
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search tasks"
                      className={cx(inputClass, 'w-56')}
                    />
                  </div>
                  <div>
                    <label htmlFor="task-status-filter" className="sr-only">
                      Filter by status
                    </label>
                    <select
                      id="task-status-filter"
                      value={status}
                      onChange={(event) => setStatus(event.target.value as typeof status)}
                      className={cx(inputClass, 'w-auto')}
                    >
                      <option value="open">Open tasks</option>
                      <option value="all">All tasks</option>
                      {taskStatuses.map((value) => (
                        <option key={value} value={value}>
                          {statusLabel[value]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <Panel>
                  {visible.length === 0 ? (
                    <EmptyState title={tasks.length === 0 ? 'No tasks yet' : 'No tasks match'}>
                      {tasks.length === 0
                        ? 'Add your first task above.'
                        : 'Change the search or the status filter to see more.'}
                    </EmptyState>
                  ) : (
                    <ul className="divide-y divide-line">
                      {visible.map((task) => (
                        <TaskRow
                          key={task.id}
                          task={task}
                          context={projects.find((p) => p.id === task.projectId)?.name}
                          onStatusChange={async (next) => {
                            await api.setTaskStatus(task.id, next);
                            result.reload();
                          }}
                        />
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>
            </div>
          );
        }}
      </AsyncView>
    </>
  );
}
