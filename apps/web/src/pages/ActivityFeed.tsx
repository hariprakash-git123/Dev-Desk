import type { ActivityKind } from '@devdesk/shared';
import { useState } from 'react';
import { activityMeta, ActivityRow } from '../components/rows';
import { AsyncView, cx, EmptyState, inputClass, PageHeader, Panel } from '../components/ui';
import * as api from '../lib/api';
import { useAsync } from '../lib/useAsync';

export function ActivityFeed() {
  const result = useAsync(async () => {
    const [activity, repositories] = await Promise.all([
      api.listActivity(),
      api.listRepositories(),
    ]);
    return { activity, repositories };
  }, []);
  const [kind, setKind] = useState<ActivityKind | 'all'>('all');
  const [query, setQuery] = useState('');

  return (
    <>
      <PageHeader
        title="Activity"
        description="One timeline of repository events, incidents, task changes and briefings."
      />
      <AsyncView result={result} rows={6}>
        {({ activity, repositories }) => {
          const needle = query.trim().toLowerCase();
          const visible = activity
            .filter((event) => kind === 'all' || event.kind === kind)
            .filter((event) => `${event.title} ${event.detail}`.toLowerCase().includes(needle));
          return (
            <>
              <div className="mb-3 flex flex-wrap gap-3">
                <div>
                  <label htmlFor="activity-search" className="sr-only">
                    Search activity
                  </label>
                  <input
                    id="activity-search"
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search activity"
                    className={cx(inputClass, 'w-56')}
                  />
                </div>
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
                    {Object.entries(activityMeta).map(([value, meta]) => (
                      <option key={value} value={value}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <Panel>
                {visible.length === 0 ? (
                  <EmptyState
                    title={activity.length === 0 ? 'No activity yet' : 'No activity matches'}
                  >
                    {activity.length === 0
                      ? 'Events appear here once repositories and sites are connected.'
                      : 'Change the search or the type filter to see more.'}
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
            </>
          );
        }}
      </AsyncView>
    </>
  );
}
