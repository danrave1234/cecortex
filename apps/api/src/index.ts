import { createClient } from "@supabase/supabase-js";
import { HybridModelRouter, type WorkersAiBinding } from "@cecortex/ai";
import { SupabaseFoundationRepository } from "@cecortex/db";
import { createApiApp } from "./app.js";
import { createSupabaseAuthVerifier } from "./auth.js";
import {
  consumeEventQueueBatch,
  runScheduledHealthAndRetrySweep,
  type EventQueueMessage,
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
