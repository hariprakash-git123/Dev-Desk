import { createProjectSchema, updateProjectSchema, type Project } from '@devdesk/shared';
import { Router } from 'express';
import { recordAudit } from '../audit';
import { currentUser, idParam, notFound, parse, type Deps } from '../http';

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
    const input = parse(createProjectSchema, req.body);
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: { ...input, userId },
        include: withRepositories,
      });
      await recordAudit(tx, {
        userId,
        action: 'project.create',
        resourceType: 'project',
        resourceId: created.id,
      });
      return created;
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
    const input = parse(updateProjectSchema, req.body);
    // updateMany lets the ownership filter sit in the same statement as the write.
    const { count } = await prisma.project.updateMany({ where: { id, userId }, data: input });
    if (count === 0) throw notFound('That project');
    const row = await prisma.project.findFirstOrThrow({
      where: { id, userId },
      include: withRepositories,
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
