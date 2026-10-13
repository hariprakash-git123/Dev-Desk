import { useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RepositoryAccess } from '../components/RepositoryAccess';
import { Button, PageHeader, Panel, Skeleton } from '../components/ui';
import { apiFetch, useSession } from '../lib/session';

function Row({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
      <div className="min-w-0 max-w-xl">
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 text-sm text-muted">{children}</p>
      </div>
      {action}
    </div>
  );
}

const signInMessages: Record<string, string> = {
  failed: 'Sign-in did not complete. Nothing was saved. Try again.',
  cancelled: 'You cancelled sign-in on GitHub. Nothing was saved.',
};

const linkButton =
  'inline-flex min-h-10 items-center justify-center rounded-lg bg-accent px-3.5 text-sm font-semibold text-accent-ink hover:opacity-90';

function Account() {
  const { session, refresh } = useSession();
  const navigate = useNavigate();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setConfirmingDelete(false);
      await refresh();
      navigate('/settings', { replace: true });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (session.status === 'loading') {
    return (
      <div className="p-4">
        <Skeleton rows={1} />
      </div>
    );
  }

  if (session.status === 'unreachable') {
    return (
      <Row title="The DevDesk API is not answering">
        Sign-in needs the API. Start the database with <code>npm run db:up</code>, then run{' '}
        <code>npm run dev</code>, which starts the API and this page together.
      </Row>
    );
  }

  if (!session.user) {
    return (
      <Row
        title="Not signed in"
        action={
          session.signInAvailable ? (
            // A full-page navigation: the API redirects the browser to GitHub.
            <a href="/api/auth/github/start" className={linkButton}>
              Sign in with GitHub
            </a>
          ) : (
            <Button variant="primary" disabled>
              Sign in with GitHub
            </Button>
          )
        }
      >
        {session.signInAvailable
          ? 'DevDesk signs you in through GitHub and never asks for a password.'
          : 'Sign-in is switched off because the API has no GitHub App credentials yet. Follow docs/github-app-setup.md, add them to .env and restart the API.'}
      </Row>
    );
  }

  return (
    <>
      <Row
        title={session.user.name}
        action={
          <Button
            disabled={busy}
            onClick={() => run(() => apiFetch('/auth/logout', { method: 'POST' }))}
          >
            Sign out
          </Button>
        }
      >
        Signed in{session.user.githubLogin ? ` with GitHub as @${session.user.githubLogin}` : ''}.
      </Row>
      <div className="border-t border-line">
        <Row
          title="Delete account"
          action={
            confirmingDelete ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => run(() => apiFetch('/me', { method: 'DELETE' }))}
                >
                  Delete everything
                </Button>
                <Button disabled={busy} onClick={() => setConfirmingDelete(false)}>
                  Keep my account
                </Button>
              </div>
            ) : (
              <Button variant="danger" onClick={() => setConfirmingDelete(true)}>
                Delete account
              </Button>
            )
          }
        >
          Permanently deletes your account, projects, tasks and stored GitHub connection. This
          cannot be undone.
        </Row>
      </div>
      {error && (
        <p role="alert" className="border-t border-line px-4 py-3 text-sm font-semibold text-down">
          {error}
        </p>
      )}
    </>
  );
}

export function Settings() {
  const [params] = useSearchParams();
  const signInMessage = signInMessages[params.get('signin') ?? ''];

  return (
    <>
      <PageHeader
        title="Settings"
        description="Your account, your GitHub connection and your data."
      />
      {signInMessage && (
        <p
          role="alert"
          className="mb-6 rounded-xl border border-warn bg-warn-soft px-4 py-3 text-sm"
        >
          {signInMessage}
        </p>
      )}
      <div className="space-y-6">
        <Panel title="Account">
          <Account />
        </Panel>

        <RepositoryAccess />
      </div>
    </>
  );
}
