import { taskStatuses, type TaskStatus } from '@devdesk/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { statusLabel } from '../components/rows';
import { SignInGate } from '../components/SignInGate';
import { TaskForm } from '../components/TaskForm';
import { TaskList } from '../components/TaskList';
import { AsyncView, cx, EmptyState, inputClass, PageHeader, Panel } from '../components/ui';
import * as github from '../lib/github-api';
import { useAsync } from '../lib/useAsync';
import * as workspace from '../lib/workspace-api';

function TaskBoard() {
  const result = useAsync(async () => {
    const [tasks, projects, repositories] = await Promise.all([
      workspace.listTasks(),
      workspace.listProjects(),
      github.listTrackedRepositories(),
    ]);
    return { tasks, projects, repositories };
  }, []);
  const [status, setStatus] = useState<TaskStatus | 'open' | 'all'>('open');
  const [query, setQuery] = useState('');

  return (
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
          .filter((task) => task.title.toLowerCase().includes(needle));

        return (
          <div className="space-y-6">
            <Panel title="Add a task">
              {projects.length === 0 ? (
                <EmptyState
                  title="Create a project first"
                  action={
                    <Link to="/projects" className="font-semibold text-accent">
                      Go to Projects
                    </Link>
                  }
                >
                  Every task belongs to a project.
                </EmptyState>
              ) : (
                <TaskForm projects={projects} repositories={repositories} onSaved={result.reload} />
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
                  <TaskList
                    tasks={visible}
                    projects={projects}
                    repositories={repositories}
                    contextOf={(task) => projects.find((p) => p.id === task.projectId)?.name}
                    onChanged={result.reload}
                  />
                )}
              </Panel>
            </div>
          </div>
        );
      }}
    </AsyncView>
  );
}

export function Tasks() {
  return (
    <>
      <PageHeader title="Tasks" description="Your own to-do list across every project." />
      <SignInGate what="your tasks">
        <TaskBoard />
      </SignInGate>
    </>
  );
}
