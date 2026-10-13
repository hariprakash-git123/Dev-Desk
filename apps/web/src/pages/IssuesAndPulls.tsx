import { useState } from 'react';
import { Link } from 'react-router-dom';
import { IssueRow, PullRow } from '../components/rows';
import { SignInGate } from '../components/SignInGate';
import { AsyncView, cx, EmptyState, inputClass, PageHeader, Panel } from '../components/ui';
import * as github from '../lib/github-api';
import { useAsync } from '../lib/useAsync';

type Tab = 'pulls' | 'issues';

function OpenWork() {
  const result = useAsync(async () => {
    const repositories = await github.listTrackedRepositories();
    const [issues, pulls] = await Promise.all([
      Promise.all(repositories.map((repo) => github.listRepositoryIssues(repo.id))),
      Promise.all(repositories.map((repo) => github.listRepositoryPulls(repo.id))),
    ]);
    return { repositories, issues: issues.flat(), pulls: pulls.flat() };
  }, []);
  const [tab, setTab] = useState<Tab>('pulls');
  const [repositoryId, setRepositoryId] = useState('all');

  return (
    <>
      <AsyncView result={result} rows={5}>
        {({ repositories, issues, pulls }) => {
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
                  Issues and pull requests appear here once you track a repository.
                </EmptyState>
              </Panel>
            );
          }
          const repoName = (id: string) => repositories.find((r) => r.id === id)?.name;
          const inRepo = <T extends { repositoryId: string; updatedAt: string }>(items: T[]) =>
            items
              .filter((item) => repositoryId === 'all' || item.repositoryId === repositoryId)
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          const visiblePulls = inRepo(pulls);
          const visibleIssues = inRepo(issues);
          const tabs: Array<{ id: Tab; label: string; count: number }> = [
            { id: 'pulls', label: 'Pull requests', count: visiblePulls.length },
            { id: 'issues', label: 'Issues', count: visibleIssues.length },
          ];

          return (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Type"
                  className="flex gap-1 rounded-lg bg-sunken p-1"
                >
                  {tabs.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      id={`tab-${item.id}`}
                      aria-selected={tab === item.id}
                      aria-controls="issues-pulls-panel"
                      onClick={() => setTab(item.id)}
                      className={cx(
                        'min-h-9 rounded-md px-3 text-sm font-semibold',
                        tab === item.id ? 'bg-surface text-ink shadow-sm' : 'text-muted',
                      )}
                    >
                      {item.label} <span className="font-mono text-xs">{item.count}</span>
                    </button>
                  ))}
                </div>
                <div>
                  <label htmlFor="repo-filter" className="sr-only">
                    Filter by repository
                  </label>
                  <select
                    id="repo-filter"
                    value={repositoryId}
                    onChange={(event) => setRepositoryId(event.target.value)}
                    className={cx(inputClass, 'w-auto')}
                  >
                    <option value="all">All repositories</option>
                    {repositories.map((repo) => (
                      <option key={repo.id} value={repo.id}>
                        {repo.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <Panel>
                <div id="issues-pulls-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
                  {tab === 'pulls' &&
                    (visiblePulls.length === 0 ? (
                      <EmptyState title="No open pull requests" />
                    ) : (
                      <ul className="divide-y divide-line">
                        {visiblePulls.map((pull) => (
                          <PullRow
                            key={pull.id}
                            pull={pull}
                            repoName={repoName(pull.repositoryId)}
                          />
                        ))}
                      </ul>
                    ))}
                  {tab === 'issues' &&
                    (visibleIssues.length === 0 ? (
                      <EmptyState title="No open issues" />
                    ) : (
                      <ul className="divide-y divide-line">
                        {visibleIssues.map((issue) => (
                          <IssueRow
                            key={issue.id}
                            issue={issue}
                            repoName={repoName(issue.repositoryId)}
                          />
                        ))}
                      </ul>
                    ))}
                </div>
              </Panel>
            </>
          );
        }}
      </AsyncView>
    </>
  );
}

export function IssuesAndPulls() {
  return (
    <>
      <PageHeader
        title="Issues and pull requests"
        description="Everything open across your tracked repositories, most recently updated first."
      />
      <SignInGate what="your issues and pull requests">
        <OpenWork />
      </SignInGate>
    </>
  );
}
