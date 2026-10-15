import type { Prisma, PrismaClient } from '@devdesk/database';

export type AuditAction =
  | 'auth.login'
  | 'auth.logout'
  | 'account.delete'
  | 'github.disconnect'
  | 'project.create'
  | 'project.delete'
  | 'repository.add'
  | 'repository.remove'
  | 'monitor.create'
  | 'monitor.delete'
  | 'briefing.generate'
  | 'ai.cap_reached';

/**
 * Records a security-relevant action. Only ids and the action name are stored:
 * never tokens, request bodies or anything else that could hold a secret.
 */
export function recordAudit(
  db: PrismaClient | Prisma.TransactionClient,
  entry: { userId: string; action: AuditAction; resourceType: string; resourceId?: string },
) {
  return db.auditLog.create({ data: entry });
}
