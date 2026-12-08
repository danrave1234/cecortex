import { createClient } from "@supabase/supabase-js";
import { SupabaseFoundationRepository } from "@cecortex/db";
import { createApiApp } from "./app.js";
import { createSupabaseAuthVerifier } from "./auth.js";

export interface WorkerRuntimeEnv extends Env {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  CECORTEX_INTERNAL_API_KEY?: string;
}

export default {
  async fetch(
    request: Request,
    env: WorkerRuntimeEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return new Response(
        JSON.stringify({
          error: {
            code: "MISCONFIGURED_RUNTIME",
            message:
              "Worker runtime requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY secrets.",
          },
        }),
        {
          status: 503,
          headers: { "content-type": "application/json" },
        },
      );
    }

    const supabaseClient = createClient(
      env.SUPABASE_URL,
      env.SUPABASE_SERVICE_ROLE_KEY,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );

    const app = createApiApp({
      repository: new SupabaseFoundationRepository(supabaseClient),
      authVerifier: createSupabaseAuthVerifier(
        env.SUPABASE_URL,
        env.SUPABASE_PUBLISHABLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY,
      ),
      internalApiKey: env.CECORTEX_INTERNAL_API_KEY,
    });

    return app.fetch(request, env, ctx);
  },
};
