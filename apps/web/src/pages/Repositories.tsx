import type { Repository } from '@devdesk/shared';
import {
  CircleDot,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Lock,
  RefreshCw,
  Star,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ActivityRow, IssueRow, PullRow } from '../components/rows';
import { SignInGate } from '../components/SignInGate';
import {
  AsyncView,
  Badge,
  Button,
  cx,
  EmptyState,
  inputClass,
  PageHeader,
  Panel,
} from '../components/ui';
import { timeAgo } from '../lib/format';
import * as github from '../lib/github-api';
import { useAsync } from '../lib/useAsync';

const lastCommit = (repo: Repository) =>
  repo.lastCommitAt ? `last push ${timeAgo(repo.lastCommitAt)}` : 'no pushes yet';

function RepositoryList() {
  const result = useAsync(github.listTrackedRepositories, []);
  const [query, setQuery] = useState('');

  return (
    <AsyncView result={result} rows={4}>
      {(repositories) => {
        if (repositories.length === 0) {
          return (
            <Panel>
              <EmptyState
                title="No repositories tracked yet"
                action={
                  <Link to="/settings" className="font-semibold text-accent">
                    Choose repositories in Settings
                  </Link>
                }
              >
                Pick the repositories you want on your dashboard. DevDesk only ever reads them.
              </EmptyState>
            </Panel>
          );
        }
        const needle = query.trim().toLowerCase();
        const visible = repositories.filter((repo) =>
          `${repo.owner}/${repo.name} ${repo.description ?? ''}`.toLowerCase().includes(needle),
        );
        return (
          <>
            <label htmlFor="repo-search" className="sr-only">
              Search repositories
            </label>
            <input
              id="repo-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search repositories"
              className={cx(inputClass, 'mb-4 max-w-sm')}
            />
            {visible.length === 0 ? (
              <Panel>
                <EmptyState title={`No repository matches "${query.trim()}"`} />
              </Panel>
            ) : (
              <ul className="grid gap-4 md:grid-cols-2">
                {visible.map((repo) => (
                  <li key={repo.id}>
                    <Link
                      to={`/repositories/${repo.id}`}
                      className="block h-full rounded-xl border border-line bg-surface p-4 transition-colors hover:border-accent"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 break-words font-mono text-sm">
                          <span className="text-muted">{repo.owner}/</span>
                          <span className="font-semibold text-ink">{repo.name}</span>
                        </p>
                        {repo.private && (
                          <Badge>
                            <Lock size={12} aria-hidden="true" />
                            Private
                          </Badge>
                        )}
                      </div>
                      <p className="mt-2 min-h-10 text-sm text-muted">
                        {repo.description ?? 'No description.'}
                      </p>
                      <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                        <div className="flex items-center gap-1">
                          <dt className="sr-only">Open issues</dt>
                          <CircleDot size={14} aria-hidden="true" />
                          <dd>{repo.openIssues} issues</dd>
                        </div>
                        <div className="flex items-center gap-1">
                          <dt className="sr-only">Open pull requests</dt>
                          <GitPullRequest size={14} aria-hidden="true" />
                          <dd>{repo.openPulls} pull requests</dd>
                        </div>
                        <div>
                          <dt className="sr-only">Last push</dt>
                          <dd>{lastCommit(repo)}</dd>
                        </div>
                      </dl>
                      <p className="mt-2 font-mono text-xs text-muted">
                        {repo.syncedAt
                          ? `read from GitHub ${timeAgo(repo.syncedAt)}`
                          : 'not read from GitHub yet'}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        );
      }}
    </AsyncView>
  );
}

export function Repositories() {
  return (
    <>
      <PageHeader
        title="Repositories"
        description="The repositories you chose to track, read from GitHub."
        actions={
          <Link
            to="/settings"
            className="inline-flex min-h-10 items-center rounded-lg border border-line bg-surface px-3.5 text-sm font-semibold hover:bg-sunken"
          >
            Choose repositories
          </Link>
        }
      />
      <SignInGate what="your repositories">
        <RepositoryList />
      </SignInGate>
    </>
  );
}

function RepositoryView({ id }: { id: string }) {
  const result = useAsync(async () => {
    const [repository, issues, pulls, activity] = await Promise.all([
      github.getTrackedRepository(id),
      github.listRepositoryIssues(id),
      github.listRepositoryPulls(id),
      github.listRepositoryActivity(id),
    ]);
    return { repository, issues, pulls, activity };
  }, [id]);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const { reload } = result;

  async function sync() {
    setSyncing(true);
    setSyncError(null);
    try {
      await github.syncRepository(id);
      reload();
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : 'GitHub could not be read.');
    } finally {
      setSyncing(false);
    }
  }

  // Refresh once per visit when the stored numbers are more than ten minutes old.
  const autoSynced = useRef<string | null>(null);
  const repository = result.data?.repository;
  useEffect(() => {
    if (repository && autoSynced.current !== id && github.isStale(repository)) {
      autoSynced.current = id;
      void sync();
    }
    // sync is recreated every render; the repository and id are what matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repository, id]);

  return (
    <AsyncView result={result} rows={4}>
      {({ repository, issues, pulls, activity }) => (
        <>
          <PageHeader
            title={repository.name}
            description={repository.description ?? 'No description.'}
            actions={
              <>
                <Button onClick={sync} disabled={syncing}>
                  <RefreshCw
                    size={16}
                    aria-hidden="true"
                    className={syncing ? 'animate-spin' : ''}
                  />
                  {syncing ? 'Reading GitHub…' : 'Refresh from GitHub'}
                </Button>
                {repository.htmlUrl && (
                  <a
                    href={repository.htmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3.5 text-sm font-semibold hover:bg-sunken"
                  >
                    <ExternalLink size={16} aria-hidden="true" />
                    Open on GitHub
                  </a>
                )}
              </>
            }
          />
          {syncError && (
            <p
              role="alert"
              className="mb-4 rounded-xl border border-down bg-down-soft px-4 py-3 text-sm"
            >
              {syncError}
            </p>
          )}
          <dl className="mb-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
            <div>
              <dt className="sr-only">Owner</dt>
              <dd className="font-mono">{repository.owner}</dd>
            </div>
            <div className="flex items-center gap-1.5">
              <GitBranch size={16} aria-hidden="true" />
              <dt className="sr-only">Default branch</dt>
              <dd className="font-mono">{repository.defaultBranch}</dd>
            </div>
            {repository.language && (
              <div>
                <dt className="sr-only">Language</dt>
                <dd>{repository.language}</dd>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <Star size={16} aria-hidden="true" />
              <dt className="sr-only">Stars</dt>
              <dd>{repository.stars}</dd>
            </div>
            <div>
              <dt className="sr-only">Visibility</dt>
              <dd>{repository.private ? 'Private' : 'Public'}</dd>
            </div>
            <div>
              <dt className="sr-only">Last push</dt>
              <dd>{lastCommit(repository)}</dd>
            </div>
            <div>
              <dt className="sr-only">Read from GitHub</dt>
              <dd>
                {repository.syncedAt
                  ? `Read from GitHub ${timeAgo(repository.syncedAt)}`
                  : 'Not read from GitHub yet'}
              </dd>
            </div>
          </dl>

          <div className="grid gap-6">
            <Panel title={`Open pull requests (${pulls.length})`}>
              {pulls.length === 0 ? (
                <EmptyState title="No open pull requests" />
              ) : (
                <ul className="divide-y divide-line">
                  {pulls.map((pull) => (
                    <PullRow key={pull.id} pull={pull} />
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title={`Open issues (${issues.length})`}>
              {issues.length === 0 ? (
                <EmptyState title="No open issues" />
              ) : (
                <ul className="divide-y divide-line">
                  {issues.map((issue) => (
                    <IssueRow key={issue.id} issue={issue} />
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Recent activity">
              {activity.length === 0 ? (
                <EmptyState title="No recent activity recorded">
                  Commits and newly opened issues and pull requests appear here after a refresh.
                </EmptyState>
              ) : (
                <ul className="divide-y divide-line">
                  {activity.map((event) => (
                    <ActivityRow key={event.id} event={event} />
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </>
      )}
    </AsyncView>
  );
}

export function RepositoryDetail() {
  const { id = '' } = useParams();
  return (
    <>
      <p className="mb-2 text-sm">
        <Link to="/repositories" className="font-semibold text-accent">
          Repositories
        </Link>
      </p>
      <SignInGate what="your repositories">
        <RepositoryView id={id} />
      </SignInGate>
    </>
  );
}
