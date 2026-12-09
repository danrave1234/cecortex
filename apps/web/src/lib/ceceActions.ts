import type { LookId } from "./ceceLooks";

export type CeceClientAction =
  | { type: "switch_theme"; theme: "daylight" | "evening" }
  | { type: "set_look"; look: LookId }
  | {
      type: "set_palette";
      palette: "Green and gold" | "Navy and teal" | "Ink and bronze" | "Wine and amber";
    }
  | { type: "set_drawer"; drawer: "settings" | "voice" | "memory" | "none" }
  | {
      type: "memory_action";
      operation: "remember" | "forget" | "open_drawer";
      clientName?: string;
      fact?: string;
      category?: "preference" | "budget" | "product" | "timeline" | "note";
    }
  | {
      type: "update_pref";
      proactiveCalls?: boolean;
      quietHours?: boolean;
      urgency?: "urgent" | "important";
      muted?: boolean;
      voice?: string;
      ttsProvider?: "openai" | "elevenlabs";
    }
  | {
      /** A draft email or message shown to the user in a side panel. She never sends it. */
      type: "show_draft";
      to?: string;
      subject: string;
      body: string;
    }
  | {
      type: "browser_action";
      operation:
        | "open_url"
        | "web_search"
        | "google_maps"
        | "copy_clipboard"
        | "fullscreen"
        | "exit_fullscreen"
        | "reload";
      target?: string;
    };

export interface CeceMemoryItem {
  id: string;
  clientName: string;
  fact: string;
  category: string;
  updatedAt: string;
}

export interface CeceChatTurnResponse {
  spokenReply: string;
  followUpListen: boolean;
  endConversation: boolean;
  actions: CeceClientAction[];
  provider: "openai" | "local-fallback";
  model: string;
  audioBase64?: string;
  audioMime?: string;
  voiceProvider?: string;
  memories?: CeceMemoryItem[];
  /** Model replies the workspace has left in its trial or today; null when unlimited. */
  repliesLeft?: number | null;
}

export interface CeceAppContextPayload {
  tenantId?: string;
  firstName: string;
  assistantName: string;
  workspaceName: string;
  surface: "daylight" | "evening";
  /** Always "focus": the app has one responsive layout. Kept for the prompt's app-state line. */
  viewMode: "focus";
  orbState: string;
  /** Always empty until a channel delivers real inquiries; the prompt's inquiries block then says "none". */
  activeLeadId: string;
  leads: Array<{
    id: string;
    buyerName: string;
    property: string;
    shortTag: string;
    status: string;
  }>;
  preferences: {
    proactiveCallsEnabled: boolean;
    quietHoursEnabled: boolean;
    quietHoursStart: string;
    quietHoursEnd: string;
    callMinUrgency: string;
  };
}
