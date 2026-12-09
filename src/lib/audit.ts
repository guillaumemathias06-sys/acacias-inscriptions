import { schema, type DbOrTx } from "@/db";

export async function audit(
  tx: DbOrTx,
  e: { actorId?: string | null; action: string; entity: string; entityId?: string | null; before?: unknown; after?: unknown; ip?: string | null },
) {
  await tx.insert(schema.auditLogs).values({
    actorId: e.actorId ?? null,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    before: (e.before ?? null) as never,
    after: (e.after ?? null) as never,
    ip: e.ip ?? null,
  });
}
