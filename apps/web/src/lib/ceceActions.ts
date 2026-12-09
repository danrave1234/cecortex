import type { LookId } from "./ceceLooks";

export type CeceClientAction =
  | { type: "switch_theme"; theme: "daylight" | "evening" }
  | { type: "set_look"; look: LookId }
  | {
      type: "set_palette";
      palette: "Green and gold" | "Navy and teal" | "Ink and bronze" | "Wine and amber";
    }
  | { type: "set_drawer"; drawer: "settings" | "voice" | "memory" | "notes" | "connections" | "none" }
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
      ttsProvider?: "elevenlabs" | "edge";
    }
  | {
      /** A draft shown to the user in a card beside her. She never sends or posts it. */
      type: "show_draft";
      kind: DraftKind;
      to?: string;
      subject: string;
      body: string;
      /** Set by the server: save it to Gmail drafts right away, as the person chose. */
      autoSave?: boolean;
    }
  | {
      /** An email to send from the person's Gmail: on their press, or after a countdown when they chose that. */
      type: "send_email";
      to: string;
      subject: string;
      body: string;
      /** Set by the server: sends after a ten-second countdown with Undo, without a press. */
      auto?: boolean;
    }
  | {
      /** Stops every countdown on the cards, so nothing runs on its own. */
      type: "cancel_pending";
    }
  | {
      /** A written answer too long to say aloud, shown in a card beside her. */
      type: "show_answer";
      title: string;
      body: string;
    }
  | {
      /** A note saved to the user's Notes. The server saves it and fills in `noteId`, or `failed`. */
      type: "save_note";
      title: string;
      body: string;
      noteId?: string;
      failed?: boolean;
    }
  | {
      /** An event she suggests; it is added to Google Calendar only when the person presses Add. */
      type: "propose_event";
      title: string;
      start: string;
      end: string;
      timeZone: string;
      location?: string;
      attendees?: string[];
      description?: string;
      /** Set by the server: added after a ten-second countdown with Undo, without a press. */
      auto?: boolean;
    }
  | {
      /** Made by the server: a tool she used during the turn, such as reading the calendar. */
      type: "used_tool";
      tool: "calendar" | "gmail" | "facebook" | "other";
      label: string;
      detail?: string;
      failed?: boolean;
    }
  | {
      /** Closes cards beside her: everything, what she made (right), or what she did (left). */
      type: "close_cards";
      which: "all" | "made" | "did";
    }
  | {
      /** Made by the server, never the model: a page the user linked, read or not. */
      type: "read_page";
      url: string;
      ok: boolean;
      title?: string;
      reason?: string;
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

export type DraftKind = "email" | "message" | "post" | "document";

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
