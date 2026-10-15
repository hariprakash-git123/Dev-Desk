import type { ActivityEvent, ActivityKind } from '@devdesk/shared';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { activityMeta, ActivityRow } from '../components/rows';
import { SignInGate } from '../components/SignInGate';
import { AsyncView, Button, cx, EmptyState, inputClass, PageHeader, Panel } from '../components/ui';
import * as github from '../lib/github-api';
import { errorMessage } from '../lib/session';
import { useAsync } from '../lib/useAsync';
import * as workspace from '../lib/workspace-api';

/** The kinds DevDesk records today. Briefings join in Phase 6. */
const filterKinds: ActivityKind[] = [
  'commit',
  'issue',
  'pull_request',
  'task',
  'project',
  'incident',
];

function Feed({ kind }: { kind: ActivityKind | 'all' }) {
  const filter = kind === 'all' ? undefined : kind;
  const result = useAsync(async () => {
    const [events, repositories] = await Promise.all([
      workspace.listActivity({ kind: filter }),
      github.listTrackedRepositories(),
    ]);
    return { events, repositories };
  }, [filter]);

  /** Older pages fetched with "Load more", after the first page. */
  const [older, setOlder] = useState<ActivityEvent[]>([]);
  const [reachedEnd, setReachedEnd] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  async function loadMore(last: ActivityEvent) {
    setLoadingMore(true);
    setNotice(null);
    try {
      const page = await workspace.listActivity({ kind: filter, after: last });
      setOlder((current) => [...current, ...page]);
      if (page.length < workspace.ACTIVITY_PAGE_SIZE) setReachedEnd(true);
    } catch (error) {
      setNotice(errorMessage(error, 'Older activity could not be loaded.'));
    } finally {
      setLoadingMore(false);
    }
  }

  /** Reads GitHub again for repositories whose stored data is more than ten minutes old. */
  async function refresh() {
    setRefreshing(true);
    setNotice(null);
    try {
      const stale = (await github.listTrackedRepositories()).filter((repo) => github.isStale(repo));
      // One at a time: gentler on GitHub's rate limit than twenty requests at once.
      for (const repo of stale) await github.syncRepository(repo.id);
      setOlder([]);
      setReachedEnd(false);
      result.reload();
    } catch (error) {
      setNotice(errorMessage(error, 'GitHub could not be read.'));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <AsyncView result={result} rows={6}>
      {({ events: firstPage, repositories }) => {
        const events = [...firstPage, ...older];
        const hasMore = !reachedEnd && firstPage.length === workspace.ACTIVITY_PAGE_SIZE;
        const needle = query.trim().toLowerCase();
        const visible = events.filter((event) =>
          `${event.title} ${event.detail}`.toLowerCase().includes(needle),
        );
        const last = events.at(-1);

        return (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <label htmlFor="activity-search" className="sr-only">
                  Search loaded activity
                </label>
                <input
                  id="activity-search"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search loaded activity"
                  className={cx(inputClass, 'w-64')}
                />
              </div>
              <Button onClick={refresh} disabled={refreshing}>
                <RefreshCw
                  size={16}
                  aria-hidden="true"
                  className={refreshing ? 'animate-spin' : ''}
                />
                {refreshing ? 'Reading GitHub…' : 'Refresh from GitHub'}
              </Button>
            </div>

            {notice && (
              <p
                role="alert"
                className="mb-3 rounded-xl border border-down bg-down-soft px-4 py-3 text-sm"
              >
                {notice}
              </p>
            )}

            <Panel>
              {events.length === 0 ? (
                <EmptyState
                  title={kind === 'all' ? 'No activity yet' : 'No activity of this type yet'}
                  action={
                    kind === 'all' && repositories.length === 0 ? (
                      <Link to="/settings" className="font-semibold text-accent">
                        Choose repositories in Settings
                      </Link>
                    ) : undefined
                  }
                >
                  {kind === 'all'
                    ? 'Commits, new issues and pull requests from tracked repositories appear here, along with the projects and tasks you create.'
                    : 'Choose another type, or All types, to see more.'}
                </EmptyState>
              ) : visible.length === 0 ? (
                <EmptyState title={`Nothing loaded matches "${query.trim()}"`}>
                  Search covers the {events.length} events loaded so far.
                  {hasMore && ' Load more to search further back.'}
                </EmptyState>
              ) : (
                <ul className="divide-y divide-line">
                  {visible.map((event) => (
                    <ActivityRow
                      key={event.id}
                      event={event}
                      repoName={repositories.find((r) => r.id === event.repositoryId)?.name}
                    />
                  ))}
                </ul>
              )}
            </Panel>

            {events.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                {hasMore && last ? (
                  <Button onClick={() => loadMore(last)} disabled={loadingMore}>
                    {loadingMore ? 'Loading…' : 'Load more'}
                  </Button>
                ) : (
                  <p className="text-sm text-muted">That is everything recorded so far.</p>
                )}
                <p className="font-mono text-xs text-muted">{events.length} loaded</p>
              </div>
            )}
          </>
        );
      }}
    </AsyncView>
  );
}

export function ActivityFeed() {
  const [kind, setKind] = useState<ActivityKind | 'all'>('all');

  return (
    <>
      <PageHeader
        title="Activity"
        description="One timeline of repository events and the projects and tasks you create."
        actions={
          <div>
            <label htmlFor="activity-kind" className="sr-only">
              Filter by type
            </label>
            <select
              id="activity-kind"
              value={kind}
              onChange={(event) => setKind(event.target.value as typeof kind)}
              className={cx(inputClass, 'w-auto')}
            >
              <option value="all">All types</option>
              {filterKinds.map((value) => (
                <option key={value} value={value}>
                  {activityMeta[value].label}
                </option>
              ))}
            </select>
          </div>
        }
      />
      <SignInGate what="your activity">
        {/* The key starts a fresh list, with no older pages, whenever the type changes. */}
        <Feed key={kind} kind={kind} />
      </SignInGate>
    </>
  );
}
