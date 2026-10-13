import type { Prisma } from '@devdesk/database';
import {
  createTaskSchema,
  taskPriorities,
  taskStatuses,
  updateTaskSchema,
  type Task,
} from '@devdesk/shared';
import { Router } from 'express';
import { z } from 'zod';
import { recordActivity } from '../activity';
import { currentUser, idParam, notFound, parse, type Deps } from '../http';

// The shared schemas accept any non-empty id so the web form can use them.
// The API additionally requires real UUIDs before anything reaches the database.
const references = { projectId: z.uuid(), repositoryId: z.uuid().nullable() };
const createBody = createTaskSchema.extend(references);
const updateBody = updateTaskSchema.and(z.object(references).partial());

const listQuery = z.object({
  projectId: z.uuid().optional(),
  status: z.enum(taskStatuses).optional(),
  priority: z.enum(taskPriorities).optional(),
  q: z.string().trim().max(200).optional(),
});

function toTask(row: {
  id: string;
  projectId: string;
  repositoryId: string | null;
  title: string;
  priority: Task['priority'];
  status: Task['status'];
  dueAt: Date | null;
  createdAt: Date;
}): Task {
  return {
    id: row.id,
    projectId: row.projectId,
    repositoryId: row.repositoryId,
    title: row.title,
    priority: row.priority,
    status: row.status,
    dueAt: row.dueAt ? row.dueAt.toISOString().slice(0, 10) : null,
    createdAt: row.createdAt.toISOString(),
  };
}

const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** Every query here filters on the session's userId. Never trust an id alone. */
export function taskRoutes(deps: Deps): Router {
  const router = Router();
  const { prisma } = deps;

  /** A task may only point at a project and repository the same user owns. */
  async function assertOwnsReferences(
    db: Prisma.TransactionClient,
    userId: string,
    refs: { projectId?: string; repositoryId?: string | null },
  ) {
    if (refs.projectId !== undefined) {
      const project = await db.project.findFirst({ where: { id: refs.projectId, userId } });
      if (!project) throw notFound('That project');
    }
    if (refs.repositoryId) {
      const repository = await db.repository.findFirst({
        where: { id: refs.repositoryId, userId },
      });
      if (!repository) throw notFound('That repository');
    }
  }

  router.get('/', async (req, res) => {
    const { userId } = currentUser(res);
    const query = parse(listQuery, req.query);
    const rows = await prisma.task.findMany({
      where: {
        userId,
        projectId: query.projectId,
        status: query.status,
        priority: query.priority,
        title: query.q ? { contains: query.q, mode: 'insensitive' } : undefined,
      },
      orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
    });
    res.json(rows.map(toTask));
  });

  router.post('/', async (req, res) => {
    const { userId } = currentUser(res);
    const input = parse(createBody, req.body);
    const row = await prisma.$transaction(async (tx) => {
      await assertOwnsReferences(tx, userId, input);
      const created = await tx.task.create({
        data: { ...input, userId, dueAt: input.dueAt ? toDate(input.dueAt) : null },
      });
      await recordActivity(tx, {
        userId,
        type: 'task_created',
        subjectId: created.id,
        repositoryId: created.repositoryId,
        title: 'Task created',
        detail: created.title,
        url: `/projects/${created.projectId}`,
      });
      return created;
    });
    res.status(201).json(toTask(row));
  });

  router.get('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const row = await prisma.task.findFirst({ where: { id: idParam(req, 'That task'), userId } });
    if (!row) throw notFound('That task');
    res.json(toTask(row));
  });

  router.patch('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That task');
    const { dueAt, status, ...rest } = parse(updateBody, req.body);
    const row = await prisma.$transaction(async (tx) => {
      await assertOwnsReferences(tx, userId, rest);

      // "Completed" is recorded only when the task actually moves to done. The
      // status filter is part of the write, so marking a done task as done
      // again, or two requests arriving at once, produces exactly one event.
      let completedNow = false;
      if (status === 'done') {
        const moved = await tx.task.updateMany({
          where: { id, userId, status: { not: 'done' } },
          data: { status: 'done' },
        });
        completedNow = moved.count === 1;
      }

      const { count } = await tx.task.updateMany({
        where: { id, userId },
        data: {
          ...rest,
          ...(status === undefined || status === 'done' ? {} : { status }),
          ...(dueAt === undefined ? {} : { dueAt: dueAt ? toDate(dueAt) : null }),
        },
      });
      if (count === 0) throw notFound('That task');

      const updated = await tx.task.findFirstOrThrow({ where: { id, userId } });
      if (completedNow) {
        await recordActivity(tx, {
          userId,
          type: 'task_completed',
          subjectId: updated.id,
          repositoryId: updated.repositoryId,
          title: 'Task completed',
          detail: updated.title,
          url: `/projects/${updated.projectId}`,
        });
      }
      return updated;
    });
    res.json(toTask(row));
  });

  router.delete('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const { count } = await prisma.task.deleteMany({
      where: { id: idParam(req, 'That task'), userId },
    });
    if (count === 0) throw notFound('That task');
    res.status(204).end();
  });

  return router;
}
