import type { BriefingFact, BriefingReport, BriefingStatus } from '@devdesk/shared';
import { ExternalLink, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SignInGate } from '../components/SignInGate';
import { AsyncView, Badge, Button, cx, EmptyState, PageHeader, Panel } from '../components/ui';
import * as briefings from '../lib/briefing-api';
import { formatDateTime } from '../lib/format';
import { errorMessage } from '../lib/session';
import { useAsync } from '../lib/useAsync';

/** A link built by the server: an in-app path, or a GitHub page opened in a new tab. */
function SourceLink({
  href,
  children,
  className,
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
}) {
  if (href.startsWith('https://')) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link to={href} className={className}>
      {children}
    </Link>
  );
}

/** Says plainly who wrote the summary. Preview output is never called AI-written. */
function AuthorLabel({ briefing }: { briefing: BriefingReport }) {
  if (briefing.provider === 'preview') {
    return (
      <div>
        <Badge tone="warn">Preview — not AI-written</Badge>
        <p className="mt-1 text-xs text-muted">
          Written by DevDesk’s own templates from your facts, for local testing. No AI service was
          used.
        </p>
      </div>
    );
  }
  return (
    <div>
      <Badge tone="accent">AI-written summary — check the sources</Badge>
      <p className="mt-1 text-xs text-muted">
        Written by {briefing.model} from the facts below, then checked against them. The facts are
        authoritative.
      </p>
    </div>
  );
}

function BriefingView({ briefing }: { briefing: BriefingReport }) {
  const number = new Map(briefing.facts.map((fact, index) => [fact.id, index + 1]));
  const factById = new Map(briefing.facts.map((fact) => [fact.id, fact]));

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Panel className="lg:col-span-3">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3">
          <AuthorLabel briefing={briefing} />
          <p className="font-mono text-xs text-muted">{formatDateTime(briefing.createdAt)}</p>
        </div>

        {briefing.errorMessage && (
          <p role="alert" className="border-b border-line bg-down-soft px-5 py-3 text-sm">
            {briefing.errorMessage}
          </p>
        )}

        {briefing.items.length === 0 ? (
          !briefing.errorMessage && (
            <EmptyState title="Nothing to summarise">
              Your DevDesk data has nothing that needs a summary right now.
            </EmptyState>
          )
        ) : (
          <ul aria-label="Summary" className="space-y-4 px-5 py-5">
            {briefing.items.map((item, index) => (
              <li key={index} className="leading-relaxed">
                {/* Plain text only: summary text is never rendered as HTML or markdown. */}
                <span>{item.text}</span>{' '}
                {item.sourceIds.map((id) => {
                  const fact = factById.get(id);
                  if (!fact) return null;
                  return (
                    <SourceLink
                      key={id}
                      href={fact.href}
                      className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-accent-soft px-1 align-middle font-mono text-xs font-semibold text-accent"
                    >
                      <span aria-hidden="true">{number.get(id)}</span>
                      <span className="sr-only">
                        Source {number.get(id)}: {fact.label}
                      </span>
                    </SourceLink>
                  );
                })}
              </li>
            ))}
          </ul>
        )}

        {briefing.droppedItems > 0 && (
          <p className="border-t border-line px-5 py-3 text-xs text-muted">
            {briefing.droppedItems}{' '}
            {briefing.droppedItems === 1 ? 'sentence was' : 'sentences were'} removed because the
            facts did not support {briefing.droppedItems === 1 ? 'it' : 'them'}.
          </p>
        )}

        {briefing.notCovered.length > 0 && (
          <div className="border-t border-line px-5 py-4">
            <h2 className="text-sm font-semibold">Not covered</h2>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
              {briefing.notCovered.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          </div>
        )}
      </Panel>

      <Panel title="Facts" className="lg:col-span-2">
        <p className="border-b border-line px-4 py-2 text-xs text-muted">
          Taken from your DevDesk records when the briefing was made. These are authoritative; the
          summary only restates them.
        </p>
        {briefing.facts.length === 0 ? (
          <EmptyState title="No facts to report" />
        ) : (
          <ol aria-label="Facts" className="divide-y divide-line">
            {briefing.facts.map((fact: BriefingFact, index) => (
              <li key={fact.id} className="flex gap-3 px-4 py-3">
                <span className="font-mono text-xs font-semibold text-accent">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-muted">{fact.label}</p>
                  <p className="mt-0.5 text-sm">{fact.statement}</p>
                  <SourceLink
                    href={fact.href}
                    className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
                  >
                    {fact.href.startsWith('https://') ? (
                      <>
                        <ExternalLink size={12} aria-hidden="true" />
                        Open on GitHub
                      </>
                    ) : (
                      'Open in DevDesk'
                    )}
                  </SourceLink>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}

function StatusBar({
  status,
  onGenerate,
  busy,
}: {
  status: BriefingStatus;
  onGenerate: () => void;
  busy: boolean;
}) {
  const waitUntil = status.nextAllowedAt ? new Date(status.nextAllowedAt) : null;
  const waiting = waitUntil !== null && waitUntil.getTime() > Date.now();
  const blocked = !status.available || status.generating || waiting || status.monthlyCapReached;

  return (
    <Panel className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {status.available ? (
              status.provider === 'preview' ? (
                <Badge tone="warn">Preview mode — not AI-written</Badge>
              ) : (
                <Badge tone="accent">AI briefings · {status.model}</Badge>
              )
            ) : (
              <Badge>Briefings off</Badge>
            )}
            {status.available && (
              <span className="font-mono text-xs text-muted">
                {status.usedToday} of {status.dailyLimit} used today
              </span>
            )}
          </div>
          {!status.available && status.reason && (
            <p className="text-sm text-muted">{status.reason}</p>
          )}
          {status.available && status.monthlyCapReached && (
            <p className="text-sm text-muted">The monthly AI budget is used up until next month.</p>
          )}
          {status.available && !status.monthlyCapReached && waiting && waitUntil && (
            <p className="text-sm text-muted">
              Next briefing available {formatDateTime(waitUntil.toISOString())}.
            </p>
          )}
        </div>
        <Button variant="primary" disabled={blocked || busy} onClick={onGenerate}>
          <Sparkles size={16} aria-hidden="true" className={cx(busy && 'animate-pulse')} />
          {busy || status.generating ? 'Generating…' : 'Generate briefing'}
        </Button>
      </div>
    </Panel>
  );
}

function BriefingDesk() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const result = useAsync(async () => {
    const [status, briefing, history] = await Promise.all([
      briefings.getBriefingStatus(),
      selectedId ? briefings.getBriefing(selectedId) : briefings.getLatestBriefing(),
      briefings.listBriefings(),
    ]);
    return { status, briefing, history };
  }, [selectedId]);

  async function generate() {
    setBusy(true);
    setNotice(null);
    setFailure(null);
    try {
      const outcome = await briefings.generateBriefing();
      if (outcome.reused) {
        setNotice(
          'Nothing has changed since your last briefing, so it is shown again. No new briefing was made.',
        );
      }
      setSelectedId(null);
      result.reload();
    } catch (error) {
      setFailure(errorMessage(error, 'The briefing could not be generated.'));
      result.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <AsyncView result={result} rows={4}>
      {({ status, briefing, history }) => (
        <>
          <StatusBar status={status} onGenerate={generate} busy={busy} />
          {notice && (
            <p className="mb-4 rounded-xl border border-line bg-sunken px-4 py-3 text-sm">
              {notice}
            </p>
          )}
          {failure && (
            <p
              role="alert"
              className="mb-4 rounded-xl border border-down bg-down-soft px-4 py-3 text-sm"
            >
              {failure}
            </p>
          )}

          {briefing ? (
            <BriefingView briefing={briefing} />
          ) : (
            <Panel>
              <EmptyState title="No briefing yet">
                {status.available
                  ? 'Generate one to see a summary of your day, built from your own records.'
                  : 'Briefings are not available on this server yet.'}
              </EmptyState>
            </Panel>
          )}

          {history.length > 1 && (
            <Panel title="Earlier briefings" className="mt-6">
              <ul className="divide-y divide-line">
                {history.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(entry.id)}
                      aria-current={briefing?.id === entry.id ? 'true' : undefined}
                      className={cx(
                        'flex w-full flex-wrap items-center justify-between gap-2 px-4 py-2 text-left text-sm hover:bg-sunken',
                        briefing?.id === entry.id && 'bg-accent-soft',
                      )}
                    >
                      <span className="font-mono text-xs">{formatDateTime(entry.createdAt)}</span>
                      <span className="flex items-center gap-2">
                        {entry.provider === 'preview' ? (
                          <Badge tone="warn">Preview</Badge>
                        ) : (
                          <Badge tone="accent">AI</Badge>
                        )}
                        {entry.status === 'failed' ? (
                          <Badge tone="down">Failed</Badge>
                        ) : (
                          <span className="text-xs text-muted">
                            {entry.itemCount} {entry.itemCount === 1 ? 'sentence' : 'sentences'}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </AsyncView>
  );
}

export function Briefing() {
  return (
    <>
      <PageHeader
        title="Briefing"
        description="A short summary of your day, built only from your own DevDesk records. Every sentence links to the facts it restates."
      />
      <SignInGate what="your briefing">
        <BriefingDesk />
      </SignInGate>
    </>
  );
}
