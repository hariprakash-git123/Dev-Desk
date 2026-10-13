import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../lib/session';
import { EmptyState, Panel, Skeleton } from './ui';

/** Shows its children only to a signed-in user; otherwise explains what to do. */
export function SignInGate({ what, children }: { what: string; children: ReactNode }) {
  const { session } = useSession();

  if (session.status === 'loading') return <Skeleton rows={3} />;

  if (session.status === 'unreachable') {
    return (
      <Panel>
        <EmptyState title="The DevDesk API is not answering">
          Start the database with npm run db:up, then run npm run dev.
        </EmptyState>
      </Panel>
    );
  }

  if (!session.user) {
    return (
      <Panel>
        <EmptyState
          title={`Sign in to see ${what}`}
          action={
            <Link to="/settings" className="font-semibold text-accent">
              Go to Settings to sign in
            </Link>
          }
        >
          DevDesk keeps each person’s data private, so it needs to know who you are first.
        </EmptyState>
      </Panel>
    );
  }

  return <>{children}</>;
}
