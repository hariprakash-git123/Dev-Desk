import { ArrowRight, CircleCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PulseStrip } from '../components/PulseStrip';
import { ActivityRow, TaskRow } from '../components/rows';
import { AsyncView, Badge, cx, EmptyState, Panel, type Tone } from '../components/ui';
import * as api from '../lib/api';
import { describeDue, timeAgo } from '../lib/format';
import { buildAttentionList, healthLabel, monitorHealth, type MonitorHealth } from '../lib/status';
import { useAsync } from '../lib/useAsync';

async function loadDashboard() {
  const [repositories, pulls, projects, tasks, monitors, checks, incidents, activity] =
    await Promise.all([
      api.listRepositories(),
      api.listPullRequests(),
      api.listProjects(),
      api.listTasks(),
      api.listMonitors(),
      api.listHealthChecks(),
      api.listIncidents(),
      api.listActivity(),
    ]);
  return { repositories, pulls, projects, tasks, monitors, checks, incidents, activity };
}

const healthTone: Record<MonitorHealth, Tone> = {
  up: 'up',
  down: 'down',
  stale: 'warn',
  unknown: 'neutral',
};

const attentionBar = { down: 'bg-down', warn: 'bg-warn', accent: 'bg-accent' } as const;

function PanelLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-sm font-semibold text-accent">
      {children}
      <ArrowRight size={14} aria-hidden="true" />
    </Link>
  );
}

export function Dashboard() {
  const result = useAsync(loadDashboard, []);
  const today = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <>
      <p className="font-mono text-xs uppercase tracking-widest text-muted">{today}</p>
      <AsyncView result={result} rows={5}>
        {(data) => {
          const repoName = (id: string) =>
            data.repositories.find((repo) => repo.id === id)?.name ?? 'Unknown repository';
          const attention = buildAttentionList({ ...data, repoName });
          const upcoming = data.tasks
            .filter((task) => task.status !== 'done' && task.dueAt)
            .filter((task) => {
              const tone = describeDue(task.dueAt)?.tone;
              return tone === 'today' || tone === 'soon';
            })
            .sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''));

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
                      <CircleCheck size={20} className="text-up" aria-hidden="true" />
                      Every site is up, no task is overdue and no pull request is blocked.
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
                  title="Sites"
                  action={<PanelLink to="/monitoring">All monitors</PanelLink>}
                  className="lg:col-span-3"
                >
                  {data.monitors.length === 0 ? (
                    <EmptyState title="No sites monitored yet">
                      Add a URL on the Monitoring page to see its checks here.
                    </EmptyState>
                  ) : (
                    <ul>
                      {data.monitors.map((monitor) => {
                        const checks = data.checks.filter((c) => c.monitorId === monitor.id);
                        const health = monitorHealth(monitor, checks);
                        return (
                          <li key={monitor.id} className="border-b border-line last:border-b-0">
                            <Link
                              to={`/monitoring/${monitor.id}`}
                              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 hover:bg-sunken"
                            >
                              <span className="min-w-0 flex-1">
                                <span className="block font-semibold text-ink">{monitor.name}</span>
                                <span className="block truncate font-mono text-xs text-muted">
                                  {checks[0]
                                    ? `checked ${timeAgo(checks[0].checkedAt)}`
                                    : 'not checked yet'}
                                </span>
                              </span>
                              <PulseStrip checksNewestFirst={checks} stale={health === 'stale'} />
                              <span className="w-24 text-right">
                                <Badge tone={healthTone[health]}>{healthLabel[health]}</Badge>
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Panel>

                <Panel
                  title="Due this week"
                  action={<PanelLink to="/tasks">All tasks</PanelLink>}
                  className="lg:col-span-2"
                >
                  {upcoming.length === 0 ? (
                    <EmptyState title="Nothing due this week" />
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
              </div>

              <Panel
                title="Since your last visit"
                action={<PanelLink to="/activity">All activity</PanelLink>}
                className="mt-6"
              >
                <ul className="divide-y divide-line">
                  {data.activity.slice(0, 6).map((event) => (
                    <ActivityRow
                      key={event.id}
                      event={event}
                      repoName={event.repositoryId ? repoName(event.repositoryId) : undefined}
                    />
                  ))}
                </ul>
              </Panel>
            </>
          );
        }}
      </AsyncView>
    </>
  );
}
