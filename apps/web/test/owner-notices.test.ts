import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "../src/app/api/cece/notifications/route";

const mock = vi.hoisted(() => ({
  alerts: vi.fn(), leads: vi.fn(), auth: vi.fn(), workspace: vi.fn(), session: vi.fn(), notes: vi.fn(), credits: vi.fn(),
}));
vi.mock("../src/lib/reviewStore",()=>({taskAlerts:mock.alerts}));
vi.mock("../src/lib/leadStore",()=>({listLeads:mock.leads}));
vi.mock("../src/lib/ceceAccess", () => ({authorizeCeceRequest: mock.auth, resolveWorkspace: mock.workspace}));
vi.mock("../src/lib/supabase/server", () => ({createSessionClient: mock.session}));
vi.mock("../src/lib/workspaceNotes", () => ({listNotes: mock.notes, NOTE_LIMITS: { perWorkspace: 500 }}));
vi.mock("../src/lib/assistantUsage", () => ({loadCreditState: mock.credits}));

const request = () => GET(new Request("https://local.test/api/cece/notifications?tenantId=shop&day=2026-12-13"));
const owner = {tenantId: "canonical", role: "owner", memoryAccess: "manage"};
const event = {id:"evt",tenant_id:"canonical",urgency:"urgent",category:"appointment_change",
  occurred_at:"2026-12-12T09:30:00Z",summary:"PRIVATE"};
const query = {
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(), limit: vi.fn(),
};
const from = vi.fn(() => query);
beforeEach(() => {
  vi.clearAllMocks();
  mock.leads.mockResolvedValue([]);
  mock.alerts.mockResolvedValue([]);
  mock.auth.mockResolvedValue({ok:true,user:{userId:"one"}});
  mock.workspace.mockResolvedValue(owner);
  mock.session.mockResolvedValue({from});
  mock.credits.mockResolvedValue({unlimited:false,balance:1});
  mock.notes.mockResolvedValue(["2026-12-12","2026-12-13","2026-12-14"].map(day=>({
    id:day,title:"Strategy: PRIVATE",body:"Status: Proposed — not approved for execution.\nGoal: PRIVATE\nReview date: "+day
  })));
  query.limit.mockResolvedValue({data:[event,{...event,tenant_id:"other",id:"bad"},
    {...event,urgency:"digest"}, {...event,id:"two",urgency:"important",category:"PRIVATE"}]});
});

it("denies unauthenticated requests before lookup", async () => {
  mock.auth.mockResolvedValue({ok:false,response:new Response(null,{status:401})});
  expect((await request()).status).toBe(401);
  expect(mock.workspace).not.toHaveBeenCalled();
});
it.each([null,{role:"admin"},{role:"agent"},{role:"viewer"}])("requires owner membership %j", async member => {
  mock.workspace.mockResolvedValue(member);
  expect((await request()).status).toBe(403);
  expect(mock.session).not.toHaveBeenCalled();
  expect(mock.notes).not.toHaveBeenCalled();
  expect(mock.credits).not.toHaveBeenCalled();
});
it("scopes processed events and projects only safe notices", async () => {
  const response = await request();
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(mock.workspace).toHaveBeenCalledWith("shop",expect.anything());
  expect(from).toHaveBeenCalledWith("cloud_events");
  expect(query.eq).toHaveBeenCalledWith("tenant_id","canonical");
  expect(query.eq).toHaveBeenCalledWith("status","processed");
  expect(query.in).toHaveBeenCalledWith("triage->>urgency",["urgent","important"]);
  expect(query.select.mock.calls[0]?.[0]).not.toMatch(/payload|summary|normalized/);
  expect(mock.notes).toHaveBeenCalledWith("canonical",500);
  const data = await response.json();
  expect(JSON.stringify(data)).not.toMatch(/PRIVATE|canonical|evt/);
  expect(data.items.map((item:{kind:string})=>item.kind).sort()).toEqual(["appointment_change","event","low","overdue","today"]);
  expect(data.items[0].urgency).toBe("urgent");
});
it("flags due leads without revealing contact details or including opt-outs",async()=>{
  mock.leads.mockResolvedValue(['New','Won','Lost','Do not contact'].map(stage=>({id:'secret',name:'PRIVATE',next:'2026-12-12',stage})));
  const data=await (await request()).json();
  expect(data.items.filter((x:{kind:string})=>x.kind==='followup')).toHaveLength(1);
  expect(JSON.stringify(data)).not.toMatch(/PRIVATE|secret/);
});
it("isolates acknowledgements by user and workspace", async () => {
  const a = await (await request()).json();
  mock.auth.mockResolvedValue({ok:true,user:{userId:"two"}});
  const b = await (await request()).json();
  mock.workspace.mockResolvedValue({...owner,tenantId:"another"});
  const c = await (await request()).json();
  expect(new Set([a.scope,b.scope,c.scope]).size).toBe(3);
  expect(a.scope).toMatch(/^[a-f0-9]{64}$/);
});
it("keeps other sources available on errors and respects unlimited and revoked access",async()=>{
  query.limit.mockResolvedValue({error:{message:"PRIVATE"}});
  mock.workspace.mockResolvedValue({...owner,memoryAccess:"none"});
  mock.credits.mockResolvedValue({unlimited:true,balance:0});
  const data = await (await request()).json();
  expect(data.partial).toBe(true);
  expect(data.items).toEqual([]);
  expect(mock.notes).not.toHaveBeenCalled();
  expect(JSON.stringify(data)).not.toContain("PRIVATE");
});

it("rejects invalid review days before loading workspace data", async () => {
  const response = await GET(new Request("https://local.test/api/cece/notifications?tenantId=shop&day=2026-02-30"));
  expect(response.status).toBe(400);
  expect(mock.session).not.toHaveBeenCalled();
  expect(mock.notes).not.toHaveBeenCalled();
});

it("keeps urgent events visible when the notes and balance cannot load", async () => {
  mock.notes.mockRejectedValue(new Error("PRIVATE"));
  mock.credits.mockRejectedValue(new Error("PRIVATE"));
  const data = await (await request()).json();
  expect(data.partial).toBe(true);
  expect(data.items).toHaveLength(2);
  expect(JSON.stringify(data)).not.toContain("PRIVATE");
});

it("distinguishes an exhausted balance and a healthy balance", async () => {
  mock.credits.mockResolvedValue({unlimited:false,balance:0});
  const empty = await (await request()).json();
  expect(empty.items).toContainEqual(expect.objectContaining({kind:"empty"}));
  mock.credits.mockResolvedValue({unlimited:false,balance:100});
  const healthy = await (await request()).json();
  expect(healthy.items).toHaveLength(4);
});
it("links review results without exposing task content",async()=>{
 mock.alerts.mockResolvedValue([{id:"private-task",last_at:"2026-12-12T05:00:00Z",state:"active",result:"PRIVATE"}]);
 const feed=await (await request()).json();
 expect(mock.alerts).toHaveBeenCalledWith("canonical");
 expect(feed.items).toContainEqual(expect.objectContaining({kind:"task",at:"2026-12-12"}));
 expect(JSON.stringify(feed)).not.toMatch(/private-task|PRIVATE/);
});
