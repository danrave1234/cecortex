import {it,expect,vi,afterEach} from 'vitest';
import {readiness} from '../src/lib/admin/readiness';
vi.mock('../src/lib/calls/push',()=>({pushReadiness:()=>({android:false,ios:false})}));
afterEach(()=>{vi.unstubAllGlobals(); vi.unstubAllEnvs();});
it('distinguishes absent database features, unverified checks and configured features without touching rows',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({paths:{'/rpc/create_first_workspace':{},'/google_action_approvals':{}}})).mockResolvedValueOnce(new Response(null,{status:403}));
  vi.stubGlobal('fetch',fetcher);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://project.supabase.co'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','fake-key');
  const result=await readiness();
  expect(result.signup).toBe('Configured');expect(result.google).toBe('Missing');
  expect(result.android).toBe('Missing');expect(result.ios).toBe('Missing');
  expect(fetcher.mock.calls[0][0]).toBe('https://project.supabase.co/rest/v1/');
  expect(JSON.stringify(result)).not.toContain('fake-key');
  expect((await readiness()).signup).toBe('Unknown');
});
