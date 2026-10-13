import type {
  ActivityEvent,
  ActivityKind,
  CheckState,
  Issue,
  PullRequest,
  ReviewState,
  Task,
  TaskPriority,
  TaskStatus,
} from '@devdesk/shared';
import {
  CircleDot,
  FolderKanban,
  GitCommitHorizontal,
  GitPullRequest,
  ListChecks,
  MessageSquare,
  Radio,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { describeDue, timeAgo, type DueTone } from '../lib/format';
import { Badge, type Tone } from './ui';

const rowClass = 'flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3';

function Meta({ children }: { children: ReactNode }) {
  return <p className="mt-0.5 text-sm text-muted">{children}</p>;
}

/** A record's title. Links out to GitHub when the record came from there. */
function Title({ href, children }: { href: string | null; children: string }) {
  if (!href) return <p className="font-medium text-ink">{children}</p>;
  return (
    <p className="font-medium text-ink">
      <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline">
        {children}
        <span className="sr-only"> (opens on GitHub)</span>
      </a>
    </p>
  );
}

export function IssueRow({ issue, repoName }: { issue: Issue; repoName?: string }) {
  return (
    <li className={rowClass}>
      <CircleDot size={18} className="mt-0.5 shrink-0 text-up" aria-hidden="true" />
      <div className="min-w-48 flex-1">
        <Title href={issue.htmlUrl}>{issue.title}</Title>
        <Meta>
          <span className="font-mono text-xs">
            {repoName ? `${repoName} ` : ''}#{issue.number}
          </span>{' '}
          · opened by {issue.author} · updated {timeAgo(issue.updatedAt)}
        </Meta>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {issue.labels.map((label) => (
          <Badge key={label}>{label}</Badge>
        ))}
        {issue.comments > 0 && (
          <span className="inline-flex items-center gap-1 text-xs text-muted">
            <MessageSquare size={14} aria-hidden="true" />
            {issue.comments}
            <span className="sr-only"> comments</span>
          </span>
        )}
      </div>
    </li>
  );
}

const reviewBadge: Record<ReviewState, { label: string; tone: Tone }> = {
  review_required: { label: 'Needs review', tone: 'accent' },
  approved: { label: 'Approved', tone: 'up' },
  changes_requested: { label: 'Changes requested', tone: 'warn' },
};

const checksBadge: Record<CheckState, { label: string; tone: Tone }> = {
  passing: { label: 'Checks passing', tone: 'up' },
  failing: { label: 'Checks failing', tone: 'down' },
  pending: { label: 'Checks running', tone: 'neutral' },
};

export function PullRow({ pull, repoName }: { pull: PullRequest; repoName?: string }) {
  // Null means DevDesk cannot read this yet, so no badge is shown at all.
  const review = pull.review && reviewBadge[pull.review];
  const checks = pull.checks && checksBadge[pull.checks];
  return (
    <li className={rowClass}>
      <GitPullRequest size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
      <div className="min-w-48 flex-1">
        <Title href={pull.htmlUrl}>{pull.title}</Title>
        <Meta>
          <span className="font-mono text-xs">
            {repoName ? `${repoName} ` : ''}#{pull.number}
          </span>{' '}
          · by {pull.author} · updated {timeAgo(pull.updatedAt)}
        </Meta>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {pull.draft && <Badge>Draft</Badge>}
        {review && <Badge tone={review.tone}>{review.label}</Badge>}
        {checks && <Badge tone={checks.tone}>{checks.label}</Badge>}
      </div>
    </li>
  );
}

export const priorityLabel: Record<TaskPriority, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};
const priorityTone: Record<TaskPriority, Tone> = { high: 'down', medium: 'warn', low: 'neutral' };

export const statusLabel: Record<TaskStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  done: 'Done',
};

const dueTone: Record<DueTone, Tone> = {
  overdue: 'down',
  today: 'accent',
  soon: 'neutral',
  later: 'neutral',
};

export function TaskRow({
  task,
  context,
  onStatusChange,
  actions,
  error,
}: {
  /** Extra controls, such as edit and delete, shown after the status. */
  actions?: ReactNode;
  /** Why the last change to this task failed, if it did. */
  error?: string;
  task: Task;
  /** Project or repository name shown under the title. */
  context?: string;
  onStatusChange?: (status: TaskStatus) => void;
}) {
  const due = task.status === 'done' ? null : describeDue(task.dueAt);
  return (
    <li className={rowClass}>
      <div className="min-w-48 flex-1">
        <p className={task.status === 'done' ? 'text-muted line-through' : 'font-medium text-ink'}>
          {task.title}
        </p>
        {context && <Meta>{context}</Meta>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {due && <Badge tone={dueTone[due.tone]}>{due.label}</Badge>}
        <Badge tone={priorityTone[task.priority]}>{priorityLabel[task.priority]} priority</Badge>
        {onStatusChange ? (
          <select
            aria-label={`Status of "${task.title}"`}
            value={task.status}
            onChange={(event) => onStatusChange(event.target.value as TaskStatus)}
            className="min-h-9 rounded-lg border border-line bg-surface px-2 text-xs font-semibold text-ink"
          >
            {Object.entries(statusLabel).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ) : (
          <Badge>{statusLabel[task.status]}</Badge>
        )}
        {actions}
      </div>
      {error && (
        <p role="alert" className="basis-full text-sm font-semibold text-down">
          {error}
        </p>
      )}
    </li>
  );
}

export const activityMeta: Record<ActivityKind, { label: string; icon: LucideIcon }> = {
  commit: { label: 'Commits', icon: GitCommitHorizontal },
  issue: { label: 'Issues', icon: CircleDot },
  pull_request: { label: 'Pull requests', icon: GitPullRequest },
  incident: { label: 'Incidents', icon: Radio },
  task: { label: 'Tasks', icon: ListChecks },
  project: { label: 'Projects', icon: FolderKanban },
  ai_report: { label: 'Briefings', icon: Sparkles },
};

export function ActivityRow({ event, repoName }: { event: ActivityEvent; repoName?: string }) {
  const Icon = activityMeta[event.kind].icon;
  const body = (
    <>
      <Icon size={18} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
      <div className="min-w-48 flex-1">
        <p className="font-medium text-ink">{event.title}</p>
        <Meta>
          {event.detail}
          {repoName && <span className="font-mono text-xs"> · {repoName}</span>}
        </Meta>
      </div>
      <time dateTime={event.occurredAt} className="whitespace-nowrap text-xs text-muted">
        {timeAgo(event.occurredAt)}
      </time>
    </>
  );
  return (
    <li>
      {event.href?.startsWith('https://') ? (
        <a
          href={event.href}
          target="_blank"
          rel="noopener noreferrer"
          className={`${rowClass} hover:bg-sunken`}
        >
          {body}
        </a>
      ) : event.href ? (
        <Link to={event.href} className={`${rowClass} hover:bg-sunken`}>
          {body}
        </Link>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
    </li>
  );
}
