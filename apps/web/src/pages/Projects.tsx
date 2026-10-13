import type { ProjectStatus } from '@devdesk/shared';
import { Link, useParams } from 'react-router-dom';
import { TaskRow } from '../components/rows';
import { AsyncView, Badge, EmptyState, PageHeader, Panel, type Tone } from '../components/ui';
import * as api from '../lib/api';
import { useAsync } from '../lib/useAsync';

const projectStatus: Record<ProjectStatus, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'up' },
  paused: { label: 'Paused', tone: 'neutral' },
  done: { label: 'Done', tone: 'accent' },
};

export function Projects() {
  const result = useAsync(async () => {
    const [projects, tasks] = await Promise.all([api.listProjects(), api.listTasks()]);
    return { projects, tasks };
  }, []);

  return (
    <>
      <PageHeader
        title="Projects"
        description="A project groups the repositories, tasks and sites that belong to one piece of work."
      />
      <AsyncView result={result}>
        {({ projects, tasks }) =>
          projects.length === 0 ? (
            <Panel>
              <EmptyState title="No projects yet">
                Creating projects arrives with the backend in a later phase.
              </EmptyState>
            </Panel>
          ) : (
            <ul className="grid gap-4 md:grid-cols-2">
              {projects.map((project) => {
                const own = tasks.filter((task) => task.projectId === project.id);
                const done = own.filter((task) => task.status === 'done').length;
                const status = projectStatus[project.status];
                return (
                  <li key={project.id}>
                    <Link
                      to={`/projects/${project.id}`}
                      className="block h-full rounded-xl border border-line bg-surface p-4 transition-colors hover:border-accent"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <h2 className="font-display text-lg font-semibold">{project.name}</h2>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted">{project.description}</p>
                      <div className="mt-4">
                        <div className="mb-1 flex justify-between font-mono text-xs text-muted">
                          <span>
                            {done} of {own.length} tasks done
                          </span>
                          <span>{project.repositoryIds.length} repositories</span>
                        </div>
                        <progress
                          value={done}
                          max={Math.max(own.length, 1)}
                          aria-label={`${project.name} progress`}
                          className="h-1.5 w-full overflow-hidden rounded-full [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-sunken [&::-webkit-progress-value]:bg-accent"
                        />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )
        }
      </AsyncView>
    </>
  );
}

export function ProjectDetail() {
  const { id = '' } = useParams();
  const result = useAsync(async () => {
    const [project, tasks, repositories, monitors] = await Promise.all([
      api.getProject(id),
      api.listTasks(id),
      api.listRepositories(),
      api.listMonitors(),
    ]);
    return { project, tasks, repositories, monitors };
  }, [id]);

  return (
    <>
      <p className="mb-2 text-sm">
        <Link to="/projects" className="font-semibold text-accent">
          Projects
        </Link>
      </p>
      <AsyncView result={result} rows={4}>
        {({ project, tasks, repositories, monitors }) => {
          const linkedRepos = repositories.filter((r) => project.repositoryIds.includes(r.id));
          const linkedMonitors = monitors.filter((m) => m.projectId === project.id);
          return (
            <>
              <PageHeader title={project.name} description={project.description} />
              <div className="grid gap-6 lg:grid-cols-3">
                <Panel title={`Tasks (${tasks.length})`} className="lg:col-span-2">
                  {tasks.length === 0 ? (
                    <EmptyState title="No tasks in this project">
                      Add one from the Tasks page.
                    </EmptyState>
                  ) : (
                    <ul className="divide-y divide-line">
                      {tasks.map((task) => (
                        <TaskRow
                          key={task.id}
                          task={task}
                          context={repositories.find((r) => r.id === task.repositoryId)?.name}
                          onStatusChange={async (status) => {
                            await api.setTaskStatus(task.id, status);
                            result.reload();
                          }}
                        />
                      ))}
                    </ul>
                  )}
                </Panel>
                <div className="space-y-6">
                  <Panel title="Repositories">
                    {linkedRepos.length === 0 ? (
                      <EmptyState title="None linked" />
                    ) : (
                      <ul className="divide-y divide-line">
                        {linkedRepos.map((repo) => (
                          <li key={repo.id}>
                            <Link
                              to={`/repositories/${repo.id}`}
                              className="block px-4 py-3 font-mono text-sm hover:bg-sunken"
                            >
                              {repo.owner}/{repo.name}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                  <Panel title="Sites">
                    {linkedMonitors.length === 0 ? (
                      <EmptyState title="None linked" />
                    ) : (
                      <ul className="divide-y divide-line">
                        {linkedMonitors.map((monitor) => (
                          <li key={monitor.id}>
                            <Link
                              to={`/monitoring/${monitor.id}`}
                              className="block px-4 py-3 hover:bg-sunken"
                            >
                              <span className="block font-semibold">{monitor.name}</span>
                              <span className="block truncate font-mono text-xs text-muted">
                                {monitor.url}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                </div>
              </div>
            </>
          );
        }}
      </AsyncView>
    </>
  );
}
