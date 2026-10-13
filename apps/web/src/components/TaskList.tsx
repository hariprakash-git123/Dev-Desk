import type { Project, Repository, Task } from '@devdesk/shared';
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '../lib/session';
import * as workspace from '../lib/workspace-api';
import { TaskRow } from './rows';
import { TaskForm } from './TaskForm';
import { Button } from './ui';

/** A list of tasks that can each be re-statused, edited or deleted in place. */
export function TaskList({
  tasks,
  projects,
  repositories,
  contextOf,
  onChanged,
}: {
  tasks: Task[];
  projects: Project[];
  repositories: Repository[];
  /** The line shown under each title, such as the project or repository name. */
  contextOf: (task: Task) => string | undefined;
  onChanged: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ taskId: string; message: string } | null>(null);

  async function run(taskId: string, action: () => Promise<unknown>, fallback: string) {
    setBusyId(taskId);
    setFailure(null);
    try {
      await action();
      setDeletingId(null);
      onChanged();
    } catch (error) {
      setFailure({ taskId, message: errorMessage(error, fallback) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ul className="divide-y divide-line">
      {tasks.map((task) => {
        if (editingId === task.id) {
          return (
            <li key={task.id} className="bg-sunken">
              <TaskForm
                task={task}
                projects={projects}
                repositories={repositories}
                onCancel={() => setEditingId(null)}
                onSaved={() => {
                  setEditingId(null);
                  onChanged();
                }}
              />
            </li>
          );
        }
        const busy = busyId === task.id;
        return (
          <TaskRow
            key={task.id}
            task={task}
            context={contextOf(task)}
            onStatusChange={(status) =>
              run(
                task.id,
                () => workspace.updateTask(task.id, { status }),
                'The status could not be changed.',
              )
            }
            actions={
              deletingId === task.id ? (
                <>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      run(
                        task.id,
                        () => workspace.deleteTask(task.id),
                        'The task could not be deleted.',
                      )
                    }
                  >
                    {busy ? 'Deleting…' : 'Delete task'}
                  </Button>
                  <Button disabled={busy} onClick={() => setDeletingId(null)}>
                    Keep
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    aria-label={`Edit "${task.title}"`}
                    disabled={busy}
                    onClick={() => setEditingId(task.id)}
                    className="px-2.5"
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </Button>
                  <Button
                    aria-label={`Delete "${task.title}"`}
                    disabled={busy}
                    onClick={() => setDeletingId(task.id)}
                    className="px-2.5"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </Button>
                </>
              )
            }
            error={failure?.taskId === task.id ? failure.message : undefined}
          />
        );
      })}
    </ul>
  );
}
