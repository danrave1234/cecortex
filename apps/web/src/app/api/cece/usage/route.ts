import { creditsForCostMicros, toUtcBillingMonth } from "@cecortex/domain";
import { NextResponse } from "next/server";
import { isAdminUser } from "../../../../lib/admin/access";
import { creditRules, readWorkspaceUsage } from "../../../../lib/assistantUsage";
import { authorizeCeceRequest, resolveWorkspace, unknownWorkspaceResponse } from "../../../../lib/ceceAccess";
import { createAdminClient } from "../../../../lib/supabase/server";

export const runtime = "nodejs";

type Kind = "reply" | "voice" | "listening" | "wake" | "streaming";

const KIND_LABEL: Record<Kind, string> = {
  reply: "Replies",
  voice: "Premium voice",
  listening: "Listening",
  wake: "Listening for “Hey Cece”",
  streaming: "Streaming listening",
};

function kindOf(row: { category: string; provider: string; metadata: unknown }): Kind {
  const source = (row.metadata as { source?: unknown } | null)?.source;
  if (row.category === "ai_tokens") return "reply";
  if (row.category === "tts_characters") return "voice";
  if (source === "web_wake") return "wake";
  if (row.provider.startsWith("elevenlabs")) return "streaming";
  return "listening";
}

function detailOf(kind: Kind, row: { quantity: number; model: string | null }): string {
  if (kind === "reply") return row.model ?? "AI model";
  if (kind === "voice") return `${row.quantity.toLocaleString("en-US")} characters`;
  return `${row.quantity} s`;
}

/**
 * Where a workspace's credits went: the balance, this month's credits by kind, recent activity
 * and recent top-ups. Members of the workspace only.
 */
export async function GET(request: Request) {
  const access = await authorizeCeceRequest(request, "config");
  if (!access.ok) return access.response;
  const workspace = await resolveWorkspace(new URL(request.url).searchParams.get("tenantId"), access);
  if (!workspace) return unknownWorkspaceResponse();
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "Usage is not available right now." }, { status: 503 });

  const rules = creditRules();
  const month = toUtcBillingMonth();
  // Only usage since credits began is charged against them, so only that is shown.
  const { data: quota, error: quotaError } = await admin
    .from("tenant_quotas")
    .select("credits_started_at")
    .eq("tenant_id", workspace.tenantId)
    .maybeSingle();
  if (quotaError) return NextResponse.json({ error: "Credit history unavailable. Try again." }, { status: 500 });
  const since = typeof quota?.credits_started_at === "string" ? quota.credits_started_at : new Date(0).toISOString();
  const [usage, ledger, grants] = await Promise.all([
    readWorkspaceUsage(workspace.tenantId),
    admin
      .from("usage_ledger")
      .select("category, provider, model, quantity, estimated_cost_usd_micros, occurred_at, billing_month, metadata")
      .eq("tenant_id", workspace.tenantId)
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: false })
      .limit(1000),
    admin
      .from("credit_grants")
      .select("credits, reason, created_at")
      .eq("tenant_id", workspace.tenantId)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  if (ledger.error || grants.error) {
    return NextResponse.json({ error: "Usage could not be read. Try again." }, { status: 500 });
  }

  const byKind = new Map<Kind, number>();
  const recent: Array<{ at: string; kind: Kind; label: string; detail: string; credits: number }> = [];
  for (const raw of ledger.data ?? []) {
    const row = {
      category: String(raw.category),
      provider: String(raw.provider ?? ""),
      model: raw.model ? String(raw.model) : null,
      quantity: Number(raw.quantity) || 0,
      metadata: raw.metadata,
    };
    const kind = kindOf(row);
    const credits = creditsForCostMicros(Number(raw.estimated_cost_usd_micros) || 0, rules);
    if (raw.billing_month === month) byKind.set(kind, (byKind.get(kind) ?? 0) + credits);
    if (recent.length < 1000) {
      recent.push({ at: String(raw.occurred_at), kind, label: KIND_LABEL[kind], detail: detailOf(kind, row), credits });
    }
  }


  return NextResponse.json(
    {
      balance: usage?.credits.balance ?? null,
      granted: usage?.credits.granted ?? null,
      unlimited: isAdminUser(access.user),
      thisMonth: [...byKind.entries()]
        .map(([kind, credits]) => ({ kind, label: KIND_LABEL[kind], credits }))
        .sort((a, b) => b.credits - a.credits),
      recent,
      limited: recent.length >= 1000,
      topUps: (grants.data ?? []).map((g) => ({ at: String(g.created_at), credits: Number(g.credits), reason: String(g.reason ?? "") })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
