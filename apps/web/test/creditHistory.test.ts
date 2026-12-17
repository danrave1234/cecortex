import {it,expect,vi} from "vitest";
import {GET} from "../src/app/api/cece/usage/route";
const db=vi.hoisted(()=>({failed:false, tenants:[] as string[]}));
vi.mock("../src/lib/admin/access",()=>({isAdminUser:()=>false}));
vi.mock("../src/lib/assistantUsage",()=>({creditRules:()=>({phpPerUsd:50,markup:2}),readWorkspaceUsage:async()=>null}));
vi.mock("../src/lib/ceceAccess",()=>({authorizeCeceRequest:async()=>({ok:true,user:{}}),resolveWorkspace:async()=>({tenantId:"allowed"})}));
vi.mock("../src/lib/supabase/server",()=>({createAdminClient:()=>({from:(table:string)=>({
  select(){return this},eq(_:string,id:string){db.tenants.push(id);return this},gte(){return this},order(){return this},
  maybeSingle(){return {data:null,error:db.failed?{}:null}},
  limit(n:number){return {data:table==="usage_ledger"?Array.from({length:n},()=>({category:"ai_tokens",estimated_cost_usd_micros:1,metadata:{secret:"private"}})):[]}}
})})}));
const read=()=>GET(new Request("https://local.test/api/cece/usage?tenantId=wrong"));
it("scopes all history reads, marks the cap and keeps fractional charges without metadata",async()=>{
 const data=await (await read()).json();expect(db.tenants).toEqual(["allowed","allowed","allowed"]);
 expect(data.recent.length).toBe(1000);expect(data.limited).toBe(true);expect(data.recent[0].credits).toBeCloseTo(.0001,6);expect(JSON.stringify(data)).not.toContain("private");
});
it("does not report pre-credit usage when quota lookup fails",async()=>{db.failed=true;expect((await read()).status).toBe(500)});
