import type { Prisma } from '@devdesk/database';
import {
  createProjectSchema,
  MAX_TRACKED_REPOSITORIES,
  updateProjectSchema,
  type Project,
} from '@devdesk/shared';
import { Router } from 'express';
import { z } from 'zod';
import { recordActivity } from '../activity';
import { recordAudit } from '../audit';
import { currentUser, idParam, notFound, parse, type Deps } from '../http';

// The shared schemas accept any non-empty id so the web form can use them.
// The API additionally requires real UUIDs before anything reaches the database.
const repositoryIds = z.array(z.uuid()).max(MAX_TRACKED_REPOSITORIES);
const createBody = createProjectSchema.extend({ repositoryIds: repositoryIds.default([]) });
const updateBody = updateProjectSchema.and(z.object({ repositoryIds: repositoryIds.optional() }));

const withRepositories = { repositories: { select: { repositoryId: true } } } as const;

function toProject(row: {
  id: string;
  name: string;
  description: string;
  status: Project['status'];
  repositories: Array<{ repositoryId: string }>;
}): Project {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    repositoryIds: row.repositories.map((link) => link.repositoryId),
  };
}

/** Every query here filters on the session's userId. Never trust an id alone. */
export function projectRoutes(deps: Deps): Router {
  const router = Router();
  const { prisma } = deps;

  /**
   * Replaces a project's repository links. Each repository must be one this
   * user tracks. The database enforces the same rule: project_repositories
   * references (repository_id, user_id) and (project_id, user_id) together.
   */
  async function setRepositories(
    tx: Prisma.TransactionClient,
    userId: string,
    projectId: string,
    ids: string[],
  ) {
    const unique = [...new Set(ids)];
    if (unique.length > 0) {
      const owned = await tx.repository.count({ where: { userId, id: { in: unique } } });
      if (owned !== unique.length) throw notFound('That repository');
    }
    await tx.projectRepository.deleteMany({ where: { projectId, userId } });
    await tx.projectRepository.createMany({
      data: unique.map((repositoryId) => ({ projectId, repositoryId, userId })),
    });
  }

  router.get('/', async (_req, res) => {
    const { userId } = currentUser(res);
    const rows = await prisma.project.findMany({
      where: { userId },
      include: withRepositories,
      orderBy: { createdAt: 'asc' },
    });
    res.json(rows.map(toProject));
  });

  router.post('/', async (req, res) => {
    const { userId } = currentUser(res);
    const { repositoryIds: linked, ...fields } = parse(createBody, req.body);
    // One transaction: the project, its links, its feed entry and its audit
    // entry are all saved, or none of them are.
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({ data: { ...fields, userId } });
      await setRepositories(tx, userId, created.id, linked);
      await recordActivity(tx, {
        userId,
        type: 'project_created',
        subjectId: created.id,
        title: 'Project created',
        detail: created.name,
        url: `/projects/${created.id}`,
      });
      await recordAudit(tx, {
        userId,
        action: 'project.create',
        resourceType: 'project',
        resourceId: created.id,
      });
      return tx.project.findFirstOrThrow({
        where: { id: created.id, userId },
        include: withRepositories,
      });
    });
    res.status(201).json(toProject(row));
  });

  router.get('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const row = await prisma.project.findFirst({
      where: { id: idParam(req, 'That project'), userId },
      include: withRepositories,
    });
    if (!row) throw notFound('That project');
    res.json(toProject(row));
  });

  router.patch('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That project');
    const { repositoryIds: linked, ...fields } = parse(updateBody, req.body);
    const row = await prisma.$transaction(async (tx) => {
      // updateMany lets the ownership filter sit in the same statement as the write.
      // With no scalar fields it still confirms the project is the caller's.
      const { count } = await tx.project.updateMany({ where: { id, userId }, data: fields });
      if (count === 0) throw notFound('That project');
      if (linked !== undefined) await setRepositories(tx, userId, id, linked);
      return tx.project.findFirstOrThrow({ where: { id, userId }, include: withRepositories });
    });
    res.json(toProject(row));
  });

  router.delete('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That project');
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.project.deleteMany({ where: { id, userId } });
      if (count === 0) throw notFound('That project');
      await recordAudit(tx, {
        userId,
        action: 'project.delete',
        resourceType: 'project',
        resourceId: id,
      });
    });
    res.status(204).end();
  });

  return router;
}
