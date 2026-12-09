import { WORKSPACE_PROFILE_LIMITS } from "@cecortex/domain";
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
export const CHAT_MODELS = [
  "gpt-5.4-mini",
  "gpt-5.6-luna",
  "gpt-5.6-terra",
  "gpt-5.4",
  "gpt-5.5",
  "gpt-5.5-pro",
  "gpt-4.1-mini",
  "gpt-4.1",
] as const;
export type ChatModel = (typeof CHAT_MODELS)[number];

/** Speech engines a workspace may choose: ElevenLabs (paid, within the plan) or Edge (free). */
export const WORKSPACE_VOICE_ENGINES = ["elevenlabs", "edge"] as const;
export type WorkspaceVoiceEngine = (typeof WORKSPACE_VOICE_ENGINES)[number];

export interface WorkspaceSettings {
  /** Null: the plan's voice. */
  voiceEngine: WorkspaceVoiceEngine | null;
  voiceId: string | null;
  /** Null: the server's default model. */
  chatModel: ChatModel | null;
  /** What the business does, in its own words. Empty until someone writes it. */
  businessProfile: string;
  /** What the business uses Cece for. */
  assistantPurpose: string;
  /** How speech becomes text: uploaded clips, or streamed while the user talks. */
  listeningEngine: ListeningEngine;
  /** Free voices and the browser's own listening, so only replies use credits. */
  creditSaver: boolean;
}

export const LISTENING_ENGINES = ["standard", "streaming"] as const;

/** Longest one streamed session may run: a request is far shorter, and this caps what one token can cost. */
export const STREAM_SESSION_MAX_SECONDS = 90;

/**
 * Listening charged when a stream token is issued, before any audio is sent. A short request is
 * covered by it, and a browser that never reports its usage still pays for every session it opens;
 * the report only adds time beyond this.
 */
export const STREAM_PREPAID_SECONDS = 10;
export type ListeningEngine = (typeof LISTENING_ENGINES)[number];

export function isListeningEngine(value: unknown): value is ListeningEngine {
  return typeof value === "string" && (LISTENING_ENGINES as readonly string[]).includes(value);
}

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  voiceEngine: null,
  voiceId: null,
  chatModel: null,
  businessProfile: "",
  assistantPurpose: "",
  listeningEngine: "standard",
  creditSaver: false,
};

/** Trims and caps a profile text to what the database accepts. */
export function cleanProfileText(value: unknown, field: "businessProfile" | "assistantPurpose"): string | null {
  if (typeof value !== "string") return null;
  return value.replace(/\r\n?/g, "\n").trim().slice(0, WORKSPACE_PROFILE_LIMITS[field]);
}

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
    .select("voice_provider, voice_id, chat_model, business_profile, assistant_purpose, listening_engine, credit_saver")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) {
    // A reply still goes out with the defaults; the cause is logged for the operator.
    console.error("[settings] could not read workspace settings", { tenantId, error: error.message });
    // Fail safe: without the stored settings nothing paid beyond replies runs.
    return { ...DEFAULT_WORKSPACE_SETTINGS, creditSaver: true };
  }
  if (!data) return DEFAULT_WORKSPACE_SETTINGS;
  return {
    voiceEngine: isWorkspaceVoiceEngine(data.voice_provider) ? data.voice_provider : null,
    voiceId: isVoiceId(data.voice_id) ? data.voice_id.trim() : null,
    chatModel: isChatModel(data.chat_model) ? data.chat_model : null,
    businessProfile: typeof data.business_profile === "string" ? data.business_profile : "",
    assistantPurpose: typeof data.assistant_purpose === "string" ? data.assistant_purpose : "",
    listeningEngine: isListeningEngine(data.listening_engine) ? data.listening_engine : "standard",
    creditSaver: data.credit_saver === true,
  };
}

/**
 * Saves part of a workspace's settings. `undefined` leaves a field as it is; `null` clears it.
 * Callers check who may change which field before calling.
 */
export async function saveWorkspaceSettings(
  tenantId: string,
  userId: string,
  patch: {
    voice?: { engine: WorkspaceVoiceEngine; id: string } | null;
    chatModel?: ChatModel | null;
    businessProfile?: string;
    assistantPurpose?: string;
    listeningEngine?: ListeningEngine;
    creditSaver?: boolean;
  },
): Promise<WorkspaceSettings> {
  const client = createAdminClient();
  if (!client) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed to save workspace settings.");
  const row: Record<string, unknown> = { tenant_id: tenantId, updated_by: userId };
  if (patch.voice !== undefined) {
    row.voice_provider = patch.voice ? patch.voice.engine : "device_native";
    row.voice_id = patch.voice ? patch.voice.id.trim() : null;
  }
  if (patch.chatModel !== undefined) row.chat_model = patch.chatModel;
  if (patch.businessProfile !== undefined) row.business_profile = patch.businessProfile;
  if (patch.assistantPurpose !== undefined) row.assistant_purpose = patch.assistantPurpose;
  if (patch.listeningEngine !== undefined) row.listening_engine = patch.listeningEngine;
  if (patch.creditSaver !== undefined) row.credit_saver = patch.creditSaver;
  const { error } = await client.from("tenant_assistant_settings").upsert(row, { onConflict: "tenant_id" });
  if (error) throw new Error("Could not save the workspace settings.");
  return readWorkspaceSettings(tenantId);
}

/** The user's role at their business, shown to Cece. Empty when not set or unreadable. */
export async function readUserRole(userId: string): Promise<string> {
  const client = createAdminClient();
  if (!client) return "";
  const { data } = await client.from("profiles").select("job_title").eq("id", userId).maybeSingle();
  return typeof data?.job_title === "string" ? data.job_title : "";
}

export async function saveUserRole(userId: string, role: string): Promise<void> {
  const client = createAdminClient();
  if (!client) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed to save a profile.");
  const clean = role.trim().slice(0, WORKSPACE_PROFILE_LIMITS.userRole);
  const { error } = await client.from("profiles").update({ job_title: clean }).eq("id", userId);
  if (error) throw new Error("Could not save the profile.");
}
