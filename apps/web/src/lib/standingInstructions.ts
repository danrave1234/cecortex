import { SupabaseTenantMemoryRepository } from "@cecortex/db";
import { isUuid, STANDING_LIMITS, STANDING_SUBJECT, tenantContextForSystem } from "@cecortex/domain";
import { createAdminClient } from "./supabase/server";

/**
 * How a workspace asked Cece to work ("always sign emails as Dana"), newest first.
 *
 * These are ordinary memory facts saved under `STANDING_SUBJECT`, so they show in the memory
 * drawer and can be removed there. Unlike facts about a customer they are read on every model
 * turn, because an instruction about how to write an email shares no keyword with the request
 * it applies to. Callers pass only a tenant id that `resolveWorkspace` has already checked.
 */
export async function standingInstructions(tenantId: string): Promise<string[]> {
  const id = tenantId.trim();
  if (!isUuid(id)) return [];
  const admin = createAdminClient();
  if (!admin) return [];
  const repo = new SupabaseTenantMemoryRepository(admin, "service");
  const rows = await repo.listFacts(tenantContextForSystem(id), {
    subject: STANDING_SUBJECT,
    limit: STANDING_LIMITS.count,
  });
  return rows.map((row) => row.fact);
}
