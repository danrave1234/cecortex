import {taskAlerts} from "../../../../lib/reviewStore";
import {listLeads} from "../../../../lib/leadStore";
import {due} from "../../../../lib/leadDesk";
import { createHash } from "node:crypto";
import { LOW_BALANCE_SAVER_CREDITS } from "@cecortex/domain";
import { authorizeCeceRequest, resolveWorkspace } from "../../../../lib/ceceAccess";
import { createSessionClient } from "../../../../lib/supabase/server";
import { listNotes, NOTE_LIMITS } from "../../../../lib/workspaceNotes";
import { loadCreditState } from "../../../../lib/assistantUsage";
import { brief } from "../../../../lib/businessBrief";
import { isValidCalendarTime } from "../../../../lib/connections/calendarTime";
import type { NoticeFeed, OwnerNotice } from "../../../../lib/ownerNotices";

export const runtime = "nodejs";
const opaque = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const headers = { "Cache-Control": "private, no-store" };
const error = (status: number) => Response.json({error:"Notifications unavailable"}, {status, headers});

async function events(tenantId: string) {
  // Keep the session's conversations:read RLS policy in addition to checking ownership.
  const db = await createSessionClient();
  if (!db) throw new Error("Session unavailable");
  const {data, error} = await db.from("cloud_events")
    .select("id,tenant_id,occurred_at,urgency:triage->>urgency,category:triage->>classification")
    .eq("tenant_id", tenantId)
    .eq("status", "processed")
    .in("triage->>urgency", ["urgent", "important"])
    .order("occurred_at", {ascending:false})
    .limit(50);
  if (error || !data) throw new Error("Events unavailable");
  const result: OwnerNotice[] = [];
  for (const row of data) {
    if (row.tenant_id !== tenantId || !row.id || !Number.isFinite(Date.parse(row.occurred_at))) continue;
    const urgency = row.urgency;
    if (urgency !== "urgent" && urgency !== "important") continue;
    const category = row.category;
    const kind = category === "appointment_change" || category === "high_intent_inquiry" ||
      category === "general_inquiry" || category === "time_sensitive_issue" ? category : "event";
    result.push({id:opaque("event", row.id, urgency), kind, urgency, at:new Date(row.occurred_at).toISOString()});
  }
  return result;
}

async function reviews(tenantId: string, day: string): Promise<OwnerNotice[]> {
  const notes = await listNotes(tenantId, NOTE_LIMITS.perWorkspace);
  return brief(notes, day).flatMap<OwnerNotice>(({id, day, kind}) =>
    kind === "today" || kind === "overdue" ? [{id:opaque("review", id, day, kind), kind, at:day}] : []);
}

export async function GET(request: Request) {
  try {
    const access = await authorizeCeceRequest(request, "memory");
    if (!access.ok) return access.response;
    const params = new URL(request.url).searchParams;
    const workspace = await resolveWorkspace(params.get("tenantId"), access);
    if (!workspace || workspace.role !== "owner") return error(403);
    const day = params.get("day") ?? new Date().toISOString().slice(0,10);
    if (day.length !== 10 || !isValidCalendarTime(day)) return error(400);
    const {tenantId} = workspace;
    const [activity, strategy, credit, leads, tasks] = await Promise.allSettled([
      events(tenantId),
      workspace.memoryAccess === "read" || workspace.memoryAccess === "manage" ? reviews(tenantId, day) : [],
      loadCreditState(workspace, access),
      workspace.memoryAccess === "manage" ? listLeads(tenantId) : [],
      workspace.memoryAccess === "manage" ? taskAlerts(tenantId) : [],
    ]);
    const feed: NoticeFeed = {
      scope: opaque("owner", access.user.userId, tenantId),
      items: activity.status === "fulfilled" ? activity.value : [],
      partial: [activity, strategy, credit, leads, tasks].some(source => source.status === "rejected"),
    };
    if (credit.status === "fulfilled" && !credit.value.unlimited) {
      const balance = credit.value.balance;
      if (balance === null || !Number.isFinite(balance)) feed.partial = true;
      else if (balance < LOW_BALANCE_SAVER_CREDITS) {
        const kind = balance <= 0 ? "empty" : "low";
        feed.items.push({kind,id:opaque("credits",kind,day)});
      }
    }
    if (tasks.status === "fulfilled") for (const task of tasks.value) {
      const kind = task.state === "failed" ? "taskFailed" : "task";
      feed.items.push({kind,id:opaque(kind,task.id,task.last_at??""),at:task.last_at?.slice(0,10)});
    }
    if (leads.status === "fulfilled") {
      const pending = leads.value.filter(x=>due(x,day)).map(x=>x.id).sort();
      if (pending.length) feed.items.push({kind:"followup",id:opaque("leads",day,...pending),at:day});
    }
    if (strategy.status === "fulfilled") feed.items.push(...strategy.value);
    const order = (item: OwnerNotice) => item.urgency === "urgent" ? 0 : item.urgency ? 2 : 1;
    feed.items.sort((a,b) => order(a) - order(b));
    return Response.json(feed, {headers});
  } catch {
    return error(503);
  }
}
