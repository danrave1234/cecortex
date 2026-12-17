import { isSpeechLanguage, WORKSPACE_PROFILE_LIMITS, type SpeechLanguage } from "@cecortex/domain";
import { CHAT_MODELS, type ChatModel } from "./chat/modelRegistry";
import type { TtsProviderPreference } from "./ceceServerConfig";
import { createAdminClient } from "./supabase/server";

/**
 * A workspace's own voice and chat model, kept in `tenant_assistant_settings`.
 *
 * Both start unset: the voice then follows the plan (the trial's ElevenLabs voice) and the
 * model follows the server default. Members choose the voice; only a CeCortex admin may set
 * the model, because it decides what each reply costs.
 */

export { CHAT_MODELS, type ChatModel };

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
  /** The language people speak to Cece in: English, or Filipino mixed with English. */
  speechLanguage: SpeechLanguage;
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
  speechLanguage: "en",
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

const SETTINGS_COLUMNS = "voice_provider, voice_id, chat_model, business_profile, assistant_purpose, listening_engine, credit_saver";
/** Postgres's code for a column that does not exist. */
const UNDEFINED_COLUMN = "42703";

/** A workspace's settings; the defaults when none are stored or they cannot be read. */
export async function readWorkspaceSettings(tenantId: string): Promise<WorkspaceSettings> {
  const client = createAdminClient();
  if (!client) return DEFAULT_WORKSPACE_SETTINGS;
  const read = (columns: string) =>
    client.from("tenant_assistant_settings").select(columns).eq("tenant_id", tenantId).maybeSingle();
  let { data, error } = await read(`${SETTINGS_COLUMNS}, speech_language`);
  // A web release can reach a database whose speech-language migration has not run yet. Reading
  // the rest keeps every other setting, and credit saver, as the workspace chose them.
  if (error?.code === UNDEFINED_COLUMN) ({ data, error } = await read(SETTINGS_COLUMNS));
  if (error) {
    // A reply still goes out with the defaults; the cause is logged for the operator.
    console.error("[settings] could not read workspace settings", { tenantId, error: error.message });
    // Fail safe: without the stored settings nothing paid beyond replies runs.
    return { ...DEFAULT_WORKSPACE_SETTINGS, creditSaver: true };
  }
  if (!data) return DEFAULT_WORKSPACE_SETTINGS;
  const row = data as unknown as Record<string, unknown>;
  return {
    voiceEngine: isWorkspaceVoiceEngine(row.voice_provider) ? row.voice_provider : null,
    voiceId: isVoiceId(row.voice_id) ? row.voice_id.trim() : null,
    chatModel: isChatModel(row.chat_model) ? row.chat_model : null,
    businessProfile: typeof row.business_profile === "string" ? row.business_profile : "",
    assistantPurpose: typeof row.assistant_purpose === "string" ? row.assistant_purpose : "",
    listeningEngine: isListeningEngine(row.listening_engine) ? row.listening_engine : "standard",
    creditSaver: row.credit_saver === true,
    speechLanguage: isSpeechLanguage(row.speech_language) ? row.speech_language : "en",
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
    speechLanguage?: SpeechLanguage;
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
  if (patch.speechLanguage !== undefined) row.speech_language = patch.speechLanguage;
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
