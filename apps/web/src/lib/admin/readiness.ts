import { pushReadiness } from '../calls/push';

// Server-only. Inspect the API description, never rows, after requireAdmin().
async function schemaPaths(): Promise<Set<string> | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  try {
    const target = new URL('/rest/v1/',url);
    if (target.protocol !== 'https:') return null;
    const response = await fetch(target.href, { headers: {apikey:key, Authorization:`Bearer ${key}`},
      redirect:'error', cache:'no-store', signal:AbortSignal.timeout(2500) });
    if (!response.ok) return null;
    const paths = (await response.json()).paths;
    return paths && typeof paths === 'object' && !Array.isArray(paths) && Object.keys(paths).length ? new Set(Object.keys(paths)) : null;
  } catch { return null; }
}
export async function readiness() {
  const paths = await schemaPaths();
  const available = (...keys:string[]) => !paths ? 'Unknown' : keys.every(k=>paths.has(k)) ? 'Configured' : 'Missing';
  const push = pushReadiness();
  const configured = (value:boolean) => value ? 'Configured' : 'Missing';
  return {
    signup: available('/rpc/create_first_workspace'),
    google: available('/google_action_approvals','/rpc/claim_google_action'),
    android: configured(push.android), ios: configured(push.ios),
    calls: configured(Boolean(process.env.CECORTEX_CALLS_SECRET?.trim())),
  };
}
