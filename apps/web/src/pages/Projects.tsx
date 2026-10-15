import type { ProjectStatus } from '@devdesk/shared';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ProjectForm, projectStatusLabel } from '../components/ProjectForm';
import { SignInGate } from '../components/SignInGate';
import { TaskForm } from '../components/TaskForm';
import { TaskList } from '../components/TaskList';
import {
  AsyncView,
  Badge,
  Button,
  EmptyState,
  PageHeader,
  Panel,
  type Tone,
} from '../components/ui';
import { SiteList } from '../components/SiteList';
import * as github from '../lib/github-api';
import * as monitoring from '../lib/monitoring-api';
import { errorMessage } from '../lib/session';
import { useAsync } from '../lib/useAsync';
import * as workspace from '../lib/workspace-api';

const statusTone: Record<ProjectStatus, Tone> = { active: 'up', paused: 'neutral', done: 'accent' };

function ProjectList() {
  const navigate = useNavigate();
  const result = useAsync(async () => {
    const [projects, tasks, repositories] = await Promise.all([
      workspace.listProjects(),
      workspace.listTasks(),
      github.listTrackedRepositories(),
    ]);
    return { projects, tasks, repositories };
  }, []);
  const [creating, setCreating] = useState(false);

  return (
    <AsyncView result={result}>
      {({ projects, tasks, repositories }) => (
        <div className="space-y-6">
          {creating ? (
            <Panel title="New project">
              <ProjectForm
                repositories={repositories}
                onCancel={() => setCreating(false)}
                onSaved={(project) => navigate(`/projects/${project.id}`)}
              />
            </Panel>
          ) : (
            projects.length > 0 && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus size={16} aria-hidden="true" />
                New project
              </Button>
            )
          )}

          {projects.length === 0 && !creating ? (
            <Panel>
              <EmptyState
                title="No projects yet"
                action={
                  <Button variant="primary" onClick={() => setCreating(true)}>
                    <Plus size={16} aria-hidden="true" />
                    Create your first project
                  </Button>
                }
              >
                A project groups the repositories and tasks that belong to one piece of work.
              </EmptyState>
            </Panel>
          ) : (
            <ul className="grid gap-4 md:grid-cols-2">
              {projects.map((project) => {
                const own = tasks.filter((task) => task.projectId === project.id);
                const done = own.filter((task) => task.status === 'done').length;
                return (
                  <li key={project.id}>
                    <Link
                      to={`/projects/${project.id}`}
                      className="block h-full rounded-xl border border-line bg-surface p-4 transition-colors hover:border-accent"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <h2 className="font-display text-lg font-semibold">{project.name}</h2>
                        <Badge tone={statusTone[project.status]}>
                          {projectStatusLabel[project.status]}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted">
                        {project.description || 'No description.'}
                      </p>
                      <div className="mt-4">
                        <div className="mb-1 flex justify-between font-mono text-xs text-muted">
                          <span>
                            {done} of {own.length} tasks done
                          </span>
                          <span>
                            {project.repositoryIds.length}{' '}
                            {project.repositoryIds.length === 1 ? 'repository' : 'repositories'}
                          </span>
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
          )}
        </div>
      )}
    </AsyncView>
  );
}

export function Projects() {
  return (
    <>
      <PageHeader
        title="Projects"
        description="A project groups the repositories and tasks that belong to one piece of work."
      />
      <SignInGate what="your projects">
        <ProjectList />
      </SignInGate>
    </>
  );
}

function ProjectView({ id }: { id: string }) {
  const navigate = useNavigate();
  const result = useAsync(async () => {
    const [project, tasks, projects, repositories, monitors] = await Promise.all([
      workspace.getProject(id),
      workspace.listTasks(id),
      workspace.listProjects(),
      github.listTrackedRepositories(),
      monitoring.listMonitors(),
    ]);
    return { project, tasks, projects, repositories, monitors };
  }, [id]);
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await workspace.deleteProject(id);
      navigate('/projects');
    } catch (error) {
      setDeleteError(errorMessage(error, 'The project could not be deleted.'));
      setDeleting(false);
    }
  }

  return (
    <AsyncView result={result} rows={4}>
      {({ project, tasks, projects, repositories, monitors }) => {
        const linked = repositories.filter((repo) => project.repositoryIds.includes(repo.id));
        return (
          <>
            <PageHeader
              title={project.name}
              description={project.description || 'No description.'}
              actions={
                mode === 'delete' ? (
                  <>
                    <Button variant="danger" disabled={deleting} onClick={handleDelete}>
                      <Trash2 size={16} aria-hidden="true" />
                      {deleting
                        ? 'Deleting…'
                        : `Delete project and its ${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`}
                    </Button>
                    <Button disabled={deleting} onClick={() => setMode('view')}>
                      Keep project
                    </Button>
                  </>
                ) : (
                  <>
                    <Badge tone={statusTone[project.status]}>
                      {projectStatusLabel[project.status]}
                    </Badge>
                    <Button onClick={() => setMode(mode === 'edit' ? 'view' : 'edit')}>
                      <Pencil size={16} aria-hidden="true" />
                      Edit project
                    </Button>
                    <Button variant="danger" onClick={() => setMode('delete')}>
                      <Trash2 size={16} aria-hidden="true" />
                      Delete project
                    </Button>
                  </>
                )
              }
            />
            {deleteError && (
              <p role="alert" className="mb-4 text-sm font-semibold text-down">
                {deleteError}
              </p>
            )}

            {mode === 'edit' && (
              <Panel title="Edit project" className="mb-6">
                <ProjectForm
                  project={project}
                  repositories={repositories}
                  onCancel={() => setMode('view')}
                  onSaved={() => {
                    setMode('view');
                    result.reload();
                  }}
                />
              </Panel>
            )}

            <div className="grid gap-6 lg:grid-cols-3">
              <div className="space-y-6 lg:col-span-2">
                <Panel title={`Tasks (${tasks.length})`}>
                  {tasks.length === 0 ? (
                    <EmptyState title="No tasks in this project yet">
                      Add the first one below.
                    </EmptyState>
                  ) : (
                    <TaskList
                      tasks={tasks}
                      projects={projects}
                      repositories={repositories}
                      contextOf={(task) =>
                        repositories.find((repo) => repo.id === task.repositoryId)?.name
                      }
                      onChanged={result.reload}
                    />
                  )}
                </Panel>
                <Panel title="Add a task">
                  <TaskForm
                    projects={projects}
                    repositories={repositories}
                    defaultProjectId={project.id}
                    onSaved={result.reload}
                  />
                </Panel>
              </div>
              <div className="space-y-6">
                <Panel title="Repositories">
                  {linked.length === 0 ? (
                    <EmptyState title="None linked">
                      Choose Edit project to link the repositories this work touches.
                    </EmptyState>
                  ) : (
                    <ul className="divide-y divide-line">
                      {linked.map((repo) => (
                        <li key={repo.id}>
                          <Link
                            to={`/repositories/${repo.id}`}
                            className="block break-all px-4 py-3 font-mono text-sm hover:bg-sunken"
                          >
                            {repo.owner}/{repo.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
                <Panel title="Sites">
                  <SiteList
                    monitors={monitors.filter((monitor) => monitor.projectId === project.id)}
                    emptyTitle="No sites linked"
                    emptyText="Choose this project when you add a site on the Monitoring page."
                  />
                </Panel>
              </div>
            </div>
          </>
        );
      }}
    </AsyncView>
  );
}

export function ProjectDetail() {
  const { id = '' } = useParams();
  return (
    <>
      <p className="mb-2 text-sm">
        <Link to="/projects" className="font-semibold text-accent">
          Projects
        </Link>
      </p>
      <SignInGate what="your projects">
        {/* The key resets edit and delete state when moving between projects. */}
        <ProjectView key={id} id={id} />
      </SignInGate>
    </>
  );
}
