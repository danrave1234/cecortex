import type { TtsProviderPreference } from "./ceceServerConfig";
import { createAdminClient } from "./supabase/server";

/**
 * A workspace's own voice and chat model, kept in `tenant_assistant_settings`.
 *
 * Both start unset: the voice then follows the plan (the trial's ElevenLabs voice) and the
 * model follows the server default. Members choose the voice; only a CeCortex admin may set
 * the model, because it decides what each reply costs.
 */

/** Models an admin may give a workspace. Anything else is refused before it reaches the database. */
export const CHAT_MODELS = ["gpt-5.4-mini", "gpt-5.4", "gpt-5.5", "gpt-5.5-pro", "gpt-4.1-mini", "gpt-4.1"] as const;
export type ChatModel = (typeof CHAT_MODELS)[number];

/** Speech engines a workspace may choose. The free voice needs no choice: it is the fallback. */
export const WORKSPACE_VOICE_ENGINES = ["elevenlabs", "openai"] as const;
export type WorkspaceVoiceEngine = (typeof WORKSPACE_VOICE_ENGINES)[number];

export interface WorkspaceSettings {
  /** Null: the plan's voice. */
  voiceEngine: WorkspaceVoiceEngine | null;
  voiceId: string | null;
  /** Null: the server's default model. */
  chatModel: ChatModel | null;
}

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = { voiceEngine: null, voiceId: null, chatModel: null };

const VOICE_ID = /^[A-Za-z0-9 ._:-]{1,64}$/;

export function isChatModel(value: unknown): value is ChatModel {
  return typeof value === "string" && (CHAT_MODELS as readonly string[]).includes(value);
}

export function isWorkspaceVoiceEngine(value: unknown): value is WorkspaceVoiceEngine {
  return typeof value === "string" && (WORKSPACE_VOICE_ENGINES as readonly string[]).includes(value);
}

export function isVoiceId(value: unknown): value is string {
  return typeof value === "string" && VOICE_ID.test(value.trim());
}

/** What the speech engine needs from the settings, or nothing when the plan decides. */
export function voiceChoice(settings: WorkspaceSettings): { provider: TtsProviderPreference; voice: string } | null {
  return settings.voiceEngine && settings.voiceId ? { provider: settings.voiceEngine, voice: settings.voiceId } : null;
}

/** A workspace's settings; the defaults when none are stored or they cannot be read. */
export async function readWorkspaceSettings(tenantId: string): Promise<WorkspaceSettings> {
  const client = createAdminClient();
  if (!client) return DEFAULT_WORKSPACE_SETTINGS;
  const { data, error } = await client
    .from("tenant_assistant_settings")
    .select("voice_provider, voice_id, chat_model")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) {
    // A reply still goes out with the defaults; the cause is logged for the operator.
    console.error("[settings] could not read workspace settings", { tenantId, error: error.message });
    return DEFAULT_WORKSPACE_SETTINGS;
  }
  if (!data) return DEFAULT_WORKSPACE_SETTINGS;
  return {
    voiceEngine: isWorkspaceVoiceEngine(data.voice_provider) ? data.voice_provider : null,
    voiceId: isVoiceId(data.voice_id) ? data.voice_id.trim() : null,
    chatModel: isChatModel(data.chat_model) ? data.chat_model : null,
  };
}

/**
 * Saves part of a workspace's settings. `undefined` leaves a field as it is; `null` clears it.
 * Callers check who may change which field before calling.
 */
export async function saveWorkspaceSettings(
  tenantId: string,
  userId: string,
  patch: { voice?: { engine: WorkspaceVoiceEngine; id: string } | null; chatModel?: ChatModel | null },
): Promise<WorkspaceSettings> {
  const client = createAdminClient();
  if (!client) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed to save workspace settings.");
  const row: Record<string, unknown> = { tenant_id: tenantId, updated_by: userId };
  if (patch.voice !== undefined) {
    row.voice_provider = patch.voice ? patch.voice.engine : "device_native";
    row.voice_id = patch.voice ? patch.voice.id.trim() : null;
  }
  if (patch.chatModel !== undefined) row.chat_model = patch.chatModel;
  const { error } = await client.from("tenant_assistant_settings").upsert(row, { onConflict: "tenant_id" });
  if (error) throw new Error("Could not save the workspace settings.");
  return readWorkspaceSettings(tenantId);
}
