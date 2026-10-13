import type { AvailableRepository } from '@devdesk/shared';
import { MAX_TRACKED_REPOSITORIES } from '@devdesk/shared';
import { ExternalLink, Lock } from 'lucide-react';
import { useState } from 'react';
import * as github from '../lib/github-api';
import { useSession } from '../lib/session';
import { useAsync } from '../lib/useAsync';
import { AsyncView, Badge, Button, EmptyState, Panel } from './ui';

const externalLink =
  'inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline';

function Picker() {
  const { refresh } = useSession();
  const result = useAsync(github.listAvailableRepositories, []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);

  async function run(id: string, action: () => Promise<unknown>, after: () => unknown) {
    setBusyId(id);
    setError(null);
    try {
      await action();
      await after();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not work. Try again.');
    } finally {
      setBusyId(null);
    }
  }

  const toggle = (repo: AvailableRepository) =>
    run(
      repo.githubRepoId,
      () =>
        repo.trackedId
          ? github.untrackRepository(repo.trackedId)
          : github.trackRepository(repo.githubRepoId),
      result.reload,
    );

  return (
    <>
      <AsyncView result={result} rows={2}>
        {({ manageAccessUrl, repositories }) => {
          const tracked = repositories.filter((repo) => repo.trackedId).length;
          const manageLink = manageAccessUrl && (
            <a
              href={manageAccessUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={externalLink}
            >
              <ExternalLink size={14} aria-hidden="true" />
              Change which repositories DevDesk can read on GitHub
            </a>
          );

          if (repositories.length === 0) {
            return (
              <EmptyState
                title="GitHub has not shared any repositories with DevDesk yet"
                action={manageLink}
              >
                {manageAccessUrl
                  ? 'On GitHub, install the DevDesk app and pick the repositories it may read. Then come back and reload this page.'
                  : 'Open your GitHub App’s page on GitHub, choose Install App, and pick the repositories it may read. Then reload this page.'}
              </EmptyState>
            );
          }

          return (
            <>
              <p className="border-b border-line px-4 py-3 text-sm text-muted">
                GitHub lets DevDesk read these {repositories.length} repositories. Track the ones
                you want on your dashboard ({tracked} of {MAX_TRACKED_REPOSITORIES} used). Access is
                read-only: DevDesk cannot push code, merge or change settings.
              </p>
              <ul className="divide-y divide-line">
                {repositories.map((repo) => (
                  <li
                    key={repo.githubRepoId}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-mono text-sm">
                        <span className="break-all">
                          <span className="text-muted">{repo.owner}/</span>
                          <span className="font-semibold">{repo.name}</span>
                        </span>
                        {repo.private && (
                          <Badge>
                            <Lock size={12} aria-hidden="true" />
                            Private
                          </Badge>
                        )}
                        {repo.trackedId && <Badge tone="up">Tracked</Badge>}
                      </p>
                      {repo.description && (
                        <p className="mt-0.5 text-sm text-muted">{repo.description}</p>
                      )}
                    </div>
                    <Button
                      disabled={busyId !== null}
                      variant={repo.trackedId ? 'secondary' : 'primary'}
                      aria-label={`${repo.trackedId ? 'Stop tracking' : 'Track'} ${repo.owner}/${repo.name}`}
                      onClick={() => toggle(repo)}
                    >
                      {busyId === repo.githubRepoId
                        ? 'Working…'
                        : repo.trackedId
                          ? 'Stop tracking'
                          : 'Track'}
                    </Button>
                  </li>
                ))}
              </ul>
              {manageLink && <p className="border-t border-line px-4 py-3">{manageLink}</p>}
            </>
          );
        }}
      </AsyncView>

      {error && (
        <p role="alert" className="border-t border-line px-4 py-3 text-sm font-semibold text-down">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line px-4 py-4">
        <div className="min-w-0 max-w-xl">
          <p className="font-semibold">Disconnect GitHub</p>
          <p className="mt-0.5 text-sm text-muted">
            Withdraws DevDesk’s access on GitHub, deletes the stored tokens and repository data, and
            signs you out. Your projects and tasks are kept.
          </p>
        </div>
        {confirmingDisconnect ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              disabled={busyId !== null}
              onClick={() => run('disconnect', github.disconnectGithub, refresh)}
            >
              Disconnect and sign out
            </Button>
            <Button onClick={() => setConfirmingDisconnect(false)}>Stay connected</Button>
          </div>
        ) : (
          <Button variant="danger" onClick={() => setConfirmingDisconnect(true)}>
            Disconnect GitHub
          </Button>
        )}
      </div>
    </>
  );
}

/** The Settings panel where a signed-in user picks which repositories to track. */
export function RepositoryAccess() {
  const { session } = useSession();
  const signedIn = session.status === 'ready' && session.user !== null;
  return (
    <Panel title="Repositories">
      {signedIn ? (
        <Picker />
      ) : (
        <EmptyState title="Sign in to choose repositories">
          You pick exactly which repositories DevDesk can read, including private ones only if you
          choose them.
        </EmptyState>
      )}
    </Panel>
  );
}
