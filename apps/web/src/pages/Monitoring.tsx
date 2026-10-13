import {
  createMonitorSchema,
  MAX_MONITORS_PER_USER,
  type HealthCheck,
  type Project,
} from '@devdesk/shared';
import { Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { PulseStrip } from '../components/PulseStrip';
import {
  AsyncView,
  Badge,
  Button,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Panel,
  type Tone,
} from '../components/ui';
import * as api from '../lib/api';
import { formatDateTime, formatDuration, formatInterval, timeAgo } from '../lib/format';
import { healthLabel, monitorHealth, type MonitorHealth } from '../lib/status';
import { useAsync } from '../lib/useAsync';

const healthTone: Record<MonitorHealth, Tone> = {
  up: 'up',
  down: 'down',
  stale: 'warn',
  unknown: 'neutral',
};

const intervals = [300, 900, 1800, 3600];

type FieldErrors = Partial<Record<'name' | 'url', string>>;

function NewMonitorForm({ projects, onCreated }: { projects: Project[]; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [projectId, setProjectId] = useState('');
  const [intervalSeconds, setIntervalSeconds] = useState(300);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitError(null);
    const parsed = createMonitorSchema.safeParse({
      name,
      url,
      projectId: projectId || null,
      intervalSeconds,
    });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'name' || key === 'url') next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await api.createMonitor(parsed.data);
      setName('');
      setUrl('');
      onCreated();
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'The site could not be added.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4"
    >
      <Field id="monitor-name" label="Name" error={errors.name}>
        {(props) => (
          <input
            {...props}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Marketing site"
            className={inputClass}
          />
        )}
      </Field>
      <Field
        id="monitor-url"
        label="URL"
        error={errors.url}
        hint="Public http or https address. Private and local addresses are blocked."
      >
        {(props) => (
          <input
            {...props}
            type="url"
            inputMode="url"
            autoComplete="off"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com"
            className={`${inputClass} font-mono`}
          />
        )}
      </Field>
      <Field id="monitor-project" label="Project (optional)">
        {(props) => (
          <select
            {...props}
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
            className={inputClass}
          >
            <option value="">None</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field id="monitor-interval" label="Check">
        {(props) => (
          <select
            {...props}
            value={intervalSeconds}
            onChange={(event) => setIntervalSeconds(Number(event.target.value))}
            className={inputClass}
          >
            {intervals.map((seconds) => (
              <option key={seconds} value={seconds}>
                {formatInterval(seconds)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
        <Button type="submit" variant="primary" disabled={saving}>
          <Plus size={16} aria-hidden="true" />
          {saving ? 'Adding…' : 'Add site'}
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

function uptimePercent(checks: HealthCheck[]): string {
  if (checks.length === 0) return '–';
  const up = checks.filter((check) => check.outcome === 'up').length;
  return `${((up / checks.length) * 100).toFixed(1)}%`;
}

export function Monitoring() {
  const result = useAsync(async () => {
    const [monitors, checks, projects] = await Promise.all([
      api.listMonitors(),
      api.listHealthChecks(),
      api.listSampleProjects(),
    ]);
    return { monitors, checks, projects };
  }, []);

  return (
    <>
      <PageHeader
        title="Monitoring"
        description="DevDesk requests each URL on a schedule and records whether it answered. This shows reachability, not whether every feature works."
      />
      <AsyncView result={result} rows={4}>
        {({ monitors, checks, projects }) => (
          <div className="space-y-6">
            <Panel title={`Sites (${monitors.length} of ${MAX_MONITORS_PER_USER})`}>
              {monitors.length === 0 ? (
                <EmptyState title="No sites monitored yet">
                  Add the URL of a deployed site below to start recording its checks.
                </EmptyState>
              ) : (
                <ul className="divide-y divide-line">
                  {monitors.map((monitor) => {
                    const own = checks.filter((check) => check.monitorId === monitor.id);
                    const health = monitorHealth(monitor, own);
                    const latest = own[0];
                    return (
                      <li key={monitor.id}>
                        <Link
                          to={`/monitoring/${monitor.id}`}
                          className="grid items-center gap-x-4 gap-y-2 px-4 py-3 hover:bg-sunken sm:grid-cols-[1fr_auto_6rem]"
                        >
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-ink">{monitor.name}</span>
                              <Badge tone={healthTone[health]}>{healthLabel[health]}</Badge>
                            </span>
                            <span className="block truncate font-mono text-xs text-muted">
                              {monitor.url}
                            </span>
                            <span className="block text-xs text-muted">
                              {latest
                                ? `Checked ${timeAgo(latest.checkedAt)} · ${formatInterval(monitor.intervalSeconds)}`
                                : `Not checked yet · ${formatInterval(monitor.intervalSeconds)}`}
                              {health === 'stale' && ' · current status unknown'}
                            </span>
                          </span>
                          <PulseStrip checksNewestFirst={own} stale={health === 'stale'} />
                          <span className="font-mono text-sm sm:text-right">
                            {latest?.responseMs != null ? `${latest.responseMs} ms` : '–'}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            <Panel title="Add a site">
              {monitors.length >= MAX_MONITORS_PER_USER ? (
                <EmptyState
                  title={`You are monitoring the maximum of ${MAX_MONITORS_PER_USER} sites`}
                >
                  Remove one to add another.
                </EmptyState>
              ) : (
                <NewMonitorForm projects={projects} onCreated={result.reload} />
              )}
            </Panel>
          </div>
        )}
      </AsyncView>
    </>
  );
}

export function MonitorDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const result = useAsync(async () => {
    const [monitor, checks, incidents] = await Promise.all([
      api.getMonitor(id),
      api.listHealthChecks(id),
      api.listIncidents(id),
    ]);
    return { monitor, checks, incidents };
  }, [id]);

  async function handleDelete() {
    try {
      await api.deleteMonitor(id);
      navigate('/monitoring');
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'The site could not be removed.');
    }
  }

  return (
    <>
      <p className="mb-2 text-sm">
        <Link to="/monitoring" className="font-semibold text-accent">
          Monitoring
        </Link>
      </p>
      <AsyncView result={result} rows={4}>
        {({ monitor, checks, incidents }) => {
          const health = monitorHealth(monitor, checks);
          const latest = checks[0];
          const timed = checks.filter((check) => check.responseMs != null);
          const average =
            timed.length === 0
              ? null
              : Math.round(
                  timed.reduce((sum, check) => sum + (check.responseMs ?? 0), 0) / timed.length,
                );
          const facts = [
            { label: 'Status', value: healthLabel[health] },
            { label: 'Last checked', value: latest ? timeAgo(latest.checkedAt) : 'Never' },
            { label: `Uptime, last ${checks.length} checks`, value: uptimePercent(checks) },
            { label: 'Average response', value: average === null ? '–' : `${average} ms` },
          ];

          return (
            <>
              <PageHeader
                title={monitor.name}
                description={<span className="break-all font-mono text-sm">{monitor.url}</span>}
                actions={
                  <>
                    <Button disabled title="Checks run on the server, which is built in Phase 5.">
                      Check now
                    </Button>
                    {confirming ? (
                      <>
                        <Button variant="danger" onClick={handleDelete}>
                          <Trash2 size={16} aria-hidden="true" />
                          Remove {monitor.name}
                        </Button>
                        <Button onClick={() => setConfirming(false)}>Keep it</Button>
                      </>
                    ) : (
                      <Button variant="danger" onClick={() => setConfirming(true)}>
                        <Trash2 size={16} aria-hidden="true" />
                        Remove site
                      </Button>
                    )}
                  </>
                }
              />
              {deleteError && (
                <p role="alert" className="mb-4 text-sm font-semibold text-down">
                  {deleteError}
                </p>
              )}

              {health === 'stale' && latest && (
                <p className="mb-4 rounded-xl border border-warn bg-warn-soft px-4 py-3 text-sm">
                  <strong className="font-semibold text-warn">Stale data.</strong> The last check
                  ran {timeAgo(latest.checkedAt)}, but this site should be checked{' '}
                  {formatInterval(monitor.intervalSeconds)}. The site may be fine; the checker has
                  stopped reporting.
                </p>
              )}

              <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-4">
                {facts.map((fact) => (
                  <div key={fact.label} className="bg-surface px-4 py-3">
                    <dt className="text-xs text-muted">{fact.label}</dt>
                    <dd className="mt-0.5 font-mono text-lg font-semibold">{fact.value}</dd>
                  </div>
                ))}
              </dl>

              <div className="space-y-6">
                <Panel title="Incidents">
                  {incidents.length === 0 ? (
                    <EmptyState title="No incidents recorded">
                      An incident opens after three failed checks in a row.
                    </EmptyState>
                  ) : (
                    <ul className="divide-y divide-line">
                      {incidents.map((incident) => (
                        <li
                          key={incident.id}
                          className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-medium">{incident.cause}</p>
                            <p className="text-sm text-muted">
                              Started {formatDateTime(incident.startedAt)} ·{' '}
                              {incident.resolvedAt
                                ? `lasted ${formatDuration(incident.startedAt, incident.resolvedAt)}`
                                : `ongoing for ${formatDuration(incident.startedAt, null)}`}
                            </p>
                          </div>
                          <Badge tone={incident.resolvedAt ? 'up' : 'down'}>
                            {incident.resolvedAt ? 'Resolved' : 'Open'}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <Panel title="Check history">
                  {checks.length === 0 ? (
                    <EmptyState title="No checks yet">
                      The first result appears after the next scheduled check.
                    </EmptyState>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[32rem] text-left text-sm">
                        <thead className="text-xs text-muted">
                          <tr className="border-b border-line">
                            <th scope="col" className="px-4 py-2 font-semibold">
                              Checked
                            </th>
                            <th scope="col" className="px-4 py-2 font-semibold">
                              Result
                            </th>
                            <th scope="col" className="px-4 py-2 font-semibold">
                              Status code
                            </th>
                            <th scope="col" className="px-4 py-2 text-right font-semibold">
                              Response
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {checks.map((check) => (
                            <tr key={check.id}>
                              <td className="whitespace-nowrap px-4 py-2">
                                {formatDateTime(check.checkedAt)}
                              </td>
                              <td className="px-4 py-2">
                                <Badge tone={check.outcome === 'up' ? 'up' : 'down'}>
                                  {check.outcome === 'up' ? 'Up' : 'Failed'}
                                </Badge>
                                {check.failureReason && (
                                  <span className="ml-2 text-muted">{check.failureReason}</span>
                                )}
                              </td>
                              <td className="px-4 py-2 font-mono">{check.statusCode ?? '–'}</td>
                              <td className="px-4 py-2 text-right font-mono">
                                {check.responseMs != null ? `${check.responseMs} ms` : '–'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Panel>
              </div>
            </>
          );
        }}
      </AsyncView>
    </>
  );
}
