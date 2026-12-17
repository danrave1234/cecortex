import { createClient } from "@supabase/supabase-js";
import { HybridModelRouter, type WorkersAiBinding } from "@cecortex/ai";
import { SupabaseFoundationRepository } from "@cecortex/db";
import { createApiApp } from "./app.js";
import { createSupabaseAuthVerifier } from "./auth.js";
import {
  consumeEventQueueBatch,
  runScheduledHealthAndRetrySweep,
  type EventQueueMessage,
  type RingMemberForEvent,
} from "./event-processor.js";

export interface WorkerRuntimeEnv extends Env {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  CECORTEX_INTERNAL_API_KEY?: string;
  OPENAI_API_KEY?: string;
  CF_AI_GATEWAY_BASE_URL?: string;
  CF_AI_GATEWAY_ID?: string;
  FACEBOOK_APP_SECRET?: string;
  FACEBOOK_WEBHOOK_VERIFY_TOKEN?: string;
  CUSTOM_WEBHOOK_SECRET?: string;
  /** The web app's origin, e.g. https://cecortex.vercel.app, which rings phones for urgent events. */
  CECORTEX_WEB_URL?: string;
  /** Shared with the web app; at least 32 characters. */
  CECORTEX_CALLS_SECRET?: string;
  CECORTEX_REVIEW_SECRET?: string;
}

/** Calls from Cece ring through the web app, which holds the push keys. Off until both values are set. */
function buildRingMember(env: WorkerRuntimeEnv): RingMemberForEvent | undefined {
  const base = (env.CECORTEX_WEB_URL ?? "").trim().replace(/\/+$/, "");
  const secret = (env.CECORTEX_CALLS_SECRET ?? "").trim();
  if (!base.startsWith("https://") || secret.length < 32) return undefined;
  return async (input) => {
    const res = await fetch(`${base}/api/calls/event`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`The web app did not ring (status ${res.status}).`);
  };
}

function buildRuntimeDeps(env: WorkerRuntimeEnv) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return null;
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

  const repository = new SupabaseFoundationRepository(supabaseClient);
  const modelRouter = new HybridModelRouter({
    openAiApiKey: env.OPENAI_API_KEY,
    openAiBaseUrl: env.CF_AI_GATEWAY_BASE_URL,
    workersAi: env.AI as unknown as WorkersAiBinding | undefined,
    cfAiGatewayId: env.CF_AI_GATEWAY_ID,
  });

  const enqueueEvent = async (message: EventQueueMessage): Promise<void> => {
    await env.EVENT_QUEUE.send(message, { contentType: "json" });
  };

  return { repository, modelRouter, enqueueEvent };
}

export default {
  async fetch(
    request: Request,
    env: WorkerRuntimeEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const deps = buildRuntimeDeps(env);
    if (!deps) {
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

    const app = createApiApp({
      repository: deps.repository,
      authVerifier: createSupabaseAuthVerifier(
        env.SUPABASE_URL!,
        env.SUPABASE_PUBLISHABLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY!,
      ),
      internalApiKey: env.CECORTEX_INTERNAL_API_KEY,
      modelRouter: deps.modelRouter,
      enqueueEvent: deps.enqueueEvent,
      webhookSecrets: {
        facebookAppSecret: env.FACEBOOK_APP_SECRET,
        facebookVerifyToken: env.FACEBOOK_WEBHOOK_VERIFY_TOKEN,
        customWebhookSecret: env.CUSTOM_WEBHOOK_SECRET,
      },
    });

    return app.fetch(request, env, ctx);
  },

  async queue(
    batch: MessageBatch<EventQueueMessage>,
    env: WorkerRuntimeEnv,
    _ctx: ExecutionContext,
  ): Promise<void> {
    const deps = buildRuntimeDeps(env);
    if (!deps) {
      batch.retryAll({ delaySeconds: 60 });
      return;
    }

    await consumeEventQueueBatch(batch.messages, {
      repository: deps.repository,
      modelRouter: deps.modelRouter,
      ringMember: buildRingMember(env),
    });
  },

  async scheduled(
    _controller: ScheduledController,
    env: WorkerRuntimeEnv,
    _ctx: ExecutionContext,
  ): Promise<void> {
    const deps = buildRuntimeDeps(env);
    if (!deps) {
      return;
    }

    const base = env.CECORTEX_WEB_URL?.trim().replace(/\/+$/, "");
    const key = env.CECORTEX_REVIEW_SECRET?.trim();
    if (base?.startsWith("https://") && key && key.length >= 32) {
      _ctx.waitUntil(fetch(base + "/api/internal/reviews", {
        method: "POST", redirect: "error", headers: {authorization: "Bearer " + key},
        signal: AbortSignal.timeout(25_000),
      }).then(response => {
        if (!response.ok) throw Error("Review sweep unavailable");
      }));
    }

    const summary = await runScheduledHealthAndRetrySweep({
      repository: deps.repository,
      enqueueEvent: deps.enqueueEvent,
    });
    console.log(
      JSON.stringify({
        level: "info",
        event: "scheduled_health_sweep",
        ...summary,
      }),
    );
  },
};
