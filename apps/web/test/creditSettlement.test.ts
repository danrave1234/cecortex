import { expect, it, vi } from 'vitest';
import { addCreditsAction, createAccountAction } from '../src/app/admin/actions';
const grants = new Map<string, unknown>();
const audit = vi.fn(() => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('../src/lib/admin/access', () => ({ requireAdmin: async () => ({userId:'owner'}) }));
vi.mock('../src/lib/userWorkspaces', () => ({}));
vi.mock('../src/lib/workspaceSettings', () => ({}));
vi.mock('../src/lib/supabase/server', () => ({createAdminClient: () => ({from: (name:string) => ({
  insert: name === 'audit_logs' ? audit : (data: {id:string}) => {
    const id = data.id ?? crypto.randomUUID();
    if (grants.has(id)) return {error:{code:'23505'}};
    grants.set(id,data); return {error:null};
  }
})})}));
function submit(reference:string, amount='100', tenantId='12345678-1234-1234-1234-123456789012') {
  const form=new FormData();
  for(const [key,value] of Object.entries({reference,credits:amount,tenantId,verified:reference==='NO-CHECK'?'':'yes'})) form.set(key,value);
  return addCreditsAction({error:null},form);
}
it('rejects unverified, invalid and sub-cent entries before recording',async()=>{
  for (const [ref,amount] of [['NO-CHECK','100'],['','50'],['REF-4000','3.125'],['REF-5000','1e5'],['REF-6000','-50']] as const) {
    expect((await submit(ref,amount)).error).toBeTruthy();
  }
  expect(grants.size).toBe(0);
});
it('disallows a separate unverified grant during account setup',async()=>{
  const form=new FormData(); form.set('email','account@example.test'); form.set('extraCredits','150');
  expect((await createAccountAction({error:null},form)).error).toMatch(/reference/i);
});
it('credits one verified receipt once across concurrent retries, even with a different destination', async()=>{
  const result=await Promise.all([submit('BANK-000019'),submit('bank-000019','500',crypto.randomUUID())]);
  expect(grants.size).toBe(1);
  expect(result.filter(x=>x.error)).toHaveLength(1);
  expect(audit).toHaveBeenCalledOnce();
  expect(JSON.stringify([...grants.values()])).not.toContain('BANK-000019');
});
