import { ArrowRight, CircleCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ActivityRow, TaskRow } from '../components/rows';
import { SignInGate } from '../components/SignInGate';
import { AsyncView, cx, EmptyState, Panel } from '../components/ui';
import { SiteList } from '../components/SiteList';
import * as github from '../lib/github-api';
import * as monitoring from '../lib/monitoring-api';
import { buildAttentionList, outstandingTasks } from '../lib/status';
import { useAsync } from '../lib/useAsync';
import * as workspace from '../lib/workspace-api';

async function loadDashboard() {
  const [repositories, projects, tasks, activity, monitors] = await Promise.all([
    github.listTrackedRepositories(),
    workspace.listProjects(),
    workspace.listTasks(),
    workspace.listActivity({ limit: 6 }),
    monitoring.listMonitors(),
  ]);
  // Pull requests are read live from GitHub, one repository at a time. If
  // GitHub fails for one, the rest of the page should still load.
  const perRepository = await Promise.allSettled(
    repositories.map((repo) => github.listRepositoryPulls(repo.id)),
  );
  const pulls = perRepository.flatMap((outcome) =>
    outcome.status === 'fulfilled' ? outcome.value : [],
  );
  const pullsUnavailable = perRepository.some((outcome) => outcome.status === 'rejected');
  return { repositories, projects, tasks, activity, pulls, pullsUnavailable, monitors };
}

const attentionBar = { down: 'bg-down', warn: 'bg-warn', accent: 'bg-accent' } as const;

function PanelLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-sm font-semibold text-accent">
      {children}
      <ArrowRight size={14} aria-hidden="true" />
    </Link>
  );
}

function Today() {
  const result = useAsync(loadDashboard, []);

  return (
    <AsyncView result={result} rows={5}>
      {(data) => {
        const repoName = (id: string) =>
          data.repositories.find((repo) => repo.id === id)?.name ?? 'Unknown repository';
        // Paused sites are left out: nobody is expecting them to be checked.
        const watched = data.monitors.filter((monitor) => monitor.enabled);
        const attention = buildAttentionList({
          monitors: watched,
          checks: watched.flatMap((monitor) => monitor.recentChecks),
          incidents: watched.flatMap((monitor) =>
            monitor.openIncident ? [monitor.openIncident] : [],
          ),
          tasks: data.tasks,
          pulls: data.pulls,
          repoName,
        });
        // Overdue first, then due today, then the coming week.
        const upcoming = outstandingTasks(data.tasks);
        const openPulls = data.pulls.length;

        return (
          <>
            <h1 className="mt-1 font-display text-4xl font-semibold tracking-tight sm:text-5xl">
              {attention.length === 0
                ? 'Nothing needs you right now.'
                : attention.length === 1
                  ? '1 thing needs you today.'
                  : `${attention.length} things need you today.`}
            </h1>

            <section aria-label="Needs attention" className="mt-6">
              {attention.length === 0 ? (
                <Panel>
                  <div className="flex items-center gap-3 px-4 py-5 text-muted">
                    <CircleCheck size={20} className="shrink-0 text-up" aria-hidden="true" />
                    {data.tasks.length === 0
                      ? 'No task is overdue or due today. Add tasks with due dates to see them here.'
                      : 'No task is overdue or due today.'}
                  </div>
                </Panel>
              ) : (
                <ol className="overflow-hidden rounded-xl border border-line bg-surface">
                  {attention.map((item) => (
                    <li key={item.id} className="border-b border-line last:border-b-0">
                      <Link
                        to={item.href}
                        className="group flex items-stretch gap-4 pr-4 hover:bg-sunken"
                      >
                        <span
                          aria-hidden="true"
                          className={cx('w-1.5 shrink-0', attentionBar[item.tone])}
                        />
                        <span className="min-w-0 flex-1 py-3.5">
                          <span className="block font-semibold text-ink">{item.title}</span>
                          <span className="block text-sm text-muted">{item.detail}</span>
                        </span>
                        <ArrowRight
                          size={18}
                          aria-hidden="true"
                          className="self-center text-muted transition-transform group-hover:translate-x-0.5"
                        />
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <div className="mt-8 grid gap-6 lg:grid-cols-5">
              <Panel
                title="Overdue and due this week"
                action={<PanelLink to="/tasks">All tasks</PanelLink>}
                className="lg:col-span-3"
              >
                {upcoming.length === 0 ? (
                  <EmptyState title="Nothing overdue or due this week" />
                ) : (
                  <ul className="divide-y divide-line">
                    {upcoming.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        context={data.projects.find((p) => p.id === task.projectId)?.name}
                      />
                    ))}
                  </ul>
                )}
              </Panel>

              <div className="space-y-6 lg:col-span-2">
                <Panel
                  title="Open pull requests"
                  action={<PanelLink to="/issues">See them</PanelLink>}
                >
                  <p className="px-4 py-4 text-sm text-muted">
                    <span className="font-display text-3xl font-semibold text-ink">
                      {openPulls}
                    </span>{' '}
                    across {data.repositories.length} tracked{' '}
                    {data.repositories.length === 1 ? 'repository' : 'repositories'}.
                    {data.pullsUnavailable &&
                      ' GitHub could not be read for at least one repository, so this may be low.'}
                  </p>
                </Panel>
                <Panel title="Sites" action={<PanelLink to="/monitoring">All sites</PanelLink>}>
                  <SiteList
                    monitors={data.monitors}
                    emptyTitle="No sites monitored yet"
                    emptyText="Add a deployed site to see whether it is answering."
                  />
                </Panel>
              </div>
            </div>

            <Panel
              title="Recent activity"
              action={<PanelLink to="/activity">All activity</PanelLink>}
              className="mt-6"
            >
              {data.activity.length === 0 ? (
                <EmptyState title="No activity yet">
                  Track a repository or create a project to start the timeline.
                </EmptyState>
              ) : (
                <ul className="divide-y divide-line">
                  {data.activity.map((event) => (
                    <ActivityRow
                      key={event.id}
                      event={event}
                      repoName={event.repositoryId ? repoName(event.repositoryId) : undefined}
                    />
                  ))}
                </ul>
              )}
            </Panel>
          </>
        );
      }}
    </AsyncView>
  );
}

export function Dashboard() {
  const today = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <>
      <p className="mb-2 font-mono text-xs uppercase tracking-widest text-muted">{today}</p>
      <SignInGate what="your day">
        <Today />
      </SignInGate>
    </>
  );
}
