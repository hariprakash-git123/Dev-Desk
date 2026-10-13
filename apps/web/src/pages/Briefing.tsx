import { Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AsyncView, Button, EmptyState, PageHeader, Panel, SampleTag } from '../components/ui';
import * as api from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useAsync } from '../lib/useAsync';

export function Briefing() {
  const result = useAsync(api.getLatestBriefing, []);

  return (
    <>
      <PageHeader
        title="Briefing"
        description="A short summary of what changed, written from your repository activity, tasks and checks. Every statement links to the record it came from."
        actions={
          <Button
            variant="primary"
            disabled
            title="Generating a briefing needs the AI service, which is built in Phase 6."
          >
            <Sparkles size={16} aria-hidden="true" />
            Generate briefing
          </Button>
        }
      />
      <AsyncView result={result} rows={4}>
        {(briefing) => {
          if (!briefing) {
            return (
              <Panel>
                <EmptyState title="No briefing yet">
                  Generate one to see a summary of your day.
                </EmptyState>
              </Panel>
            );
          }
          const sourceNumber = new Map(
            briefing.sources.map((source, index) => [source.id, index + 1]),
          );
          return (
            <div className="grid gap-6 lg:grid-cols-3">
              <Panel className="lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
                  <p className="font-mono text-xs text-muted">
                    Saved {formatDateTime(briefing.generatedAt)}
                  </p>
                  <SampleTag />
                </div>
                <p className="border-b border-line bg-sunken px-5 py-3 text-sm text-muted">
                  This example was written by hand to show the layout. No AI model produced it.
                </p>
                <ul className="space-y-4 px-5 py-5">
                  {briefing.items.map((item) => (
                    <li key={item.text} className="text-base leading-relaxed">
                      {item.text}{' '}
                      {item.sourceIds.map((sourceId) => {
                        const source = briefing.sources.find((s) => s.id === sourceId);
                        if (!source) return null;
                        return (
                          <Link
                            key={sourceId}
                            to={source.href}
                            aria-label={`Source: ${source.label}`}
                            className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-accent-soft px-1 font-mono text-xs font-semibold text-accent"
                          >
                            {sourceNumber.get(sourceId)}
                          </Link>
                        );
                      })}
                    </li>
                  ))}
                </ul>
                {briefing.missingData.length > 0 && (
                  <div className="border-t border-line px-5 py-4">
                    <h2 className="text-sm font-semibold">Not covered</h2>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
                      {briefing.missingData.map((gap) => (
                        <li key={gap}>{gap}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </Panel>

              <Panel title="Sources">
                <ol className="divide-y divide-line">
                  {briefing.sources.map((source, index) => (
                    <li key={source.id}>
                      <Link
                        to={source.href}
                        className="flex gap-3 px-4 py-3 text-sm hover:bg-sunken"
                      >
                        <span className="font-mono text-xs font-semibold text-accent">
                          {index + 1}
                        </span>
                        {source.label}
                      </Link>
                    </li>
                  ))}
                </ol>
              </Panel>
            </div>
          );
        }}
      </AsyncView>
    </>
  );
}
