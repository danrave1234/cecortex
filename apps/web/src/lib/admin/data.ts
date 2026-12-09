import {
  creditBalance,
  decideCreditAllowance,
  toUtcBillingMonth,
  type AssistantAllowance,
} from "@cecortex/domain";
import { creditRules } from "../assistantUsage";
import { createAdminClient } from "../supabase/server";

/** Most rows the dashboard reads at once. Enough for early use; past it the totals are marked partial. */
// The database API returns at most 1,000 rows per request; asking for more silently got 1,000
// and the "partial" warning never showed. Totals past this need summing in the database.
const ROW_LIMIT = 1_000;

export interface AdminWorkspaceRow {
  tenantId: string;
  name: string;
  slug: string;
  createdAt: string;
  ownerEmail: string | null;
  members: number;
  /** Credits granted (starter credits and top-ups) and what is left. */
  credits: { granted: number; balance: number };
  /** Usage this month. */
  used: { modelReplies: number; serverListeningSeconds: number; paidVoiceCharacters: number };
  allowance: AssistantAllowance;
  costThisMonthUsd: number;
  costAllTimeUsd: number;
  lastActiveAt: string | null;
}

export interface AdminUserRow {
  id: string;
  email: string;
  provider: string;
  createdAt: string;
  lastSignInAt: string | null;
  confirmed: boolean;
  username: string | null;
  workspace: string | null;
}

/**
 * The company a ledger row's cost goes to. Rows name the engine in detail
 * ("openai-gpt-4o-mini-tts:nova", "elevenlabs-flash:<voice>"); the dashboard totals by company.
 */
function providerLabel(provider: string): string {
  const p = provider.toLowerCase();
  if (p.startsWith("openai")) return "OpenAI";
  if (p.startsWith("elevenlabs")) return "ElevenLabs";
  if (p.startsWith("edge")) return "Microsoft Edge voice (free)";
  if (p.startsWith("voicebox")) return "Voicebox (local)";
  if (p.includes("workers") || p.startsWith("cloudflare")) return "Cloudflare Workers AI";
  return provider || "Unknown";
}

const CATEGORY_USE: Record<string, string> = {
  ai_tokens: "replies",
  tts_characters: "voice",
  stt_seconds: "listening",
};

export interface AdminOverview {
  workspaces: AdminWorkspaceRow[];
  users: AdminUserRow[];
  totals: {
    workspaces: number;
    users: number;
    outOfCredits: number;
    costThisMonthUsd: number;
    repliesToday: number;
    /** This month's estimated cost per provider, largest first, with what it was spent on. */
    costByProvider: Array<{ provider: string; usd: number; uses: string[] }>;
  };
  partial: boolean;
  error: string | null;
}

const EMPTY: AdminOverview = {
  workspaces: [],
  users: [],
  totals: { workspaces: 0, users: 0, outOfCredits: 0, costThisMonthUsd: 0, repliesToday: 0, costByProvider: [] },
  partial: false,
  error: null,
};

const toUsd = (micros: number) => Math.round(micros) / 1_000_000;

/** Everything the dashboard shows, read with the service role. Only called after `requireAdmin`. */
export async function loadAdminOverview(): Promise<AdminOverview> {
  const admin = createAdminClient();
  if (!admin) return { ...EMPTY, error: "SUPABASE_SERVICE_ROLE_KEY is not set on this server." };

  const [tenants, memberships, profiles, ledger, authUsers] = await Promise.all([
    admin.from("tenants").select("id, name, slug, created_at, status").order("created_at", { ascending: false }).limit(ROW_LIMIT),
    admin.from("tenant_memberships").select("tenant_id, user_id, role, status").limit(ROW_LIMIT),
    admin.from("profiles").select("id, email, username").limit(ROW_LIMIT),
    admin
      .from("usage_ledger")
      .select("tenant_id, category, provider, quantity, estimated_cost_usd_micros, occurred_at, billing_month, metadata")
      .order("occurred_at", { ascending: false })
      .limit(ROW_LIMIT),
    admin.auth.admin.listUsers({ page: 1, perPage: 200 }),
  ]);

  const failed = [tenants, memberships, profiles, ledger].find((res) => res.error)?.error ?? authUsers.error;
  if (failed) return { ...EMPTY, error: `Could not read the database: ${failed.message}` };

  const month = toUtcBillingMonth();
  const today = new Date();
  const dayStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());

  const profileById = new Map((profiles.data ?? []).map((p) => [p.id as string, p]));

  type Tally = {
    repliesToday: number;
    repliesMonth: number;
    listeningMonth: number;
    voiceMonth: number;
    costMonth: number;
    costAll: number;
    last: string | null;
  };
  const tally = new Map<string, Tally>();
  const byProvider = new Map<string, { micros: number; uses: Set<string> }>();
  for (const row of ledger.data ?? []) {
    const id = row.tenant_id as string;
    const t = tally.get(id) ?? { repliesToday: 0, repliesMonth: 0, listeningMonth: 0, voiceMonth: 0, costMonth: 0, costAll: 0, last: null };
    const isToday = Date.parse(row.occurred_at as string) >= dayStart;
    const thisMonth = row.billing_month === month;
    const source = (row.metadata as { source?: unknown } | null)?.source;
    if (row.category === "ai_tokens" && source === "web_chat") {
      if (thisMonth) t.repliesMonth += 1;
      if (isToday) t.repliesToday += 1;
    }
    if (row.category === "tts_characters" && thisMonth) t.voiceMonth += Number(row.quantity) || 0;
    if (row.category === "stt_seconds" && thisMonth) t.listeningMonth += Number(row.quantity) || 0;
    const cost = Number(row.estimated_cost_usd_micros) || 0;
    t.costAll += cost;
    if (row.billing_month === month) {
      t.costMonth += cost;
      const provider = providerLabel(String(row.provider ?? ""));
      const entry = byProvider.get(provider) ?? { micros: 0, uses: new Set<string>() };
      entry.micros += cost;
      entry.uses.add(CATEGORY_USE[String(row.category)] ?? String(row.category));
      byProvider.set(provider, entry);
    }
    t.last ??= row.occurred_at as string;
    tally.set(id, t);
  }

  // Each workspace's credits, summed in the database (no row limit).
  const rules = creditRules();
  const creditRows = await Promise.all(
    (tenants.data ?? []).map(async (tenant) => {
      const { data, error } = await admin.rpc("credit_summary", { p_tenant_id: tenant.id as string });
      if (error) {
        console.error("[admin] credit summary failed", { tenantId: tenant.id, error: error.message });
        return [tenant.id as string, { granted: Number.NaN, balance: Number.NaN }] as const;
      }
      const row = (Array.isArray(data) ? data[0] : data) as { granted?: number | string; used_cost_micros?: number | string } | null;
      const granted = Number(row?.granted) || 0;
      return [tenant.id as string, { granted, balance: creditBalance(granted, Number(row?.used_cost_micros) || 0, rules) }] as const;
    }),
  );
  const creditsByTenant = new Map(creditRows);

  const workspaces: AdminWorkspaceRow[] = (tenants.data ?? []).map((tenant) => {
    const id = tenant.id as string;
    const t = tally.get(id);
    const credits = creditsByTenant.get(id) ?? { granted: 0, balance: 0 };
    const members = (memberships.data ?? []).filter((m) => m.tenant_id === id && m.status === "active");
    const owner = members.find((m) => m.role === "owner");
    return {
      tenantId: id,
      name: tenant.name as string,
      slug: tenant.slug as string,
      createdAt: tenant.created_at as string,
      ownerEmail: owner ? ((profileById.get(owner.user_id as string)?.email as string | undefined) ?? null) : null,
      members: members.length,
      credits,
      used: {
        modelReplies: t?.repliesMonth ?? 0,
        serverListeningSeconds: t?.listeningMonth ?? 0,
        paidVoiceCharacters: t?.voiceMonth ?? 0,
      },
      allowance: decideCreditAllowance(credits.balance, rules),
      costThisMonthUsd: toUsd(t?.costMonth ?? 0),
      costAllTimeUsd: toUsd(t?.costAll ?? 0),
      lastActiveAt: t?.last ?? null,
    };
  });

  const workspaceByUser = new Map<string, string>();
  for (const m of memberships.data ?? []) {
    const tenant = (tenants.data ?? []).find((t) => t.id === m.tenant_id);
    if (tenant) workspaceByUser.set(m.user_id as string, tenant.name as string);
  }

  const users: AdminUserRow[] = (authUsers.data?.users ?? []).map((u) => ({
    id: u.id,
    email: u.email ?? "",
    provider: String(u.app_metadata?.provider ?? "email"),
    createdAt: u.created_at,
    lastSignInAt: u.last_sign_in_at ?? null,
    confirmed: Boolean(u.email_confirmed_at),
    username: (profileById.get(u.id)?.username as string | null | undefined) ?? null,
    workspace: workspaceByUser.get(u.id) ?? null,
  }));

  return {
    workspaces,
    users,
    totals: {
      workspaces: workspaces.length,
      users: users.length,
      outOfCredits: workspaces.filter((w) => w.allowance.locked && !Number.isNaN(w.credits.balance)).length,
      costThisMonthUsd: Math.round(workspaces.reduce((sum, w) => sum + w.costThisMonthUsd, 0) * 1e6) / 1e6,
      repliesToday: [...tally.values()].reduce((sum, t) => sum + t.repliesToday, 0),
      costByProvider: [...byProvider.entries()]
        .map(([provider, entry]) => ({ provider, usd: toUsd(entry.micros), uses: [...entry.uses].sort() }))
        .sort((a, b) => b.usd - a.usd),
    },
    partial: (ledger.data?.length ?? 0) >= ROW_LIMIT || (tenants.data?.length ?? 0) >= ROW_LIMIT,
    error: null,
  };
}


