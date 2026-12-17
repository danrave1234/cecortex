import { TURN_LIMITS } from "@cecortex/domain";
import type { CeceChatTurnResponse } from "./ceceActions";

export class ChatSizeError extends Error {
  constructor() {
    super(
      "Please shorten your message. The limit is " +
        TURN_LIMITS.messageChars.toLocaleString("en-US") +
        " characters per message.",
    );
  }
}

/** A cancelled turn must not reload the app, speak or run actions, even if its response was queued. */
export async function requestChatTurn(body: string, signal: AbortSignal): Promise<CeceChatTurnResponse | null> {
  const response = await fetch("/api/cece/chat", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body,
  });
  if (signal.aborted) return null;
  if (response.status === 402) {
    // The trial is used up. Reloading shows the paywall in place of the app.
    window.location.reload();
    return null;
  }
  if (response.status === 413) throw new ChatSizeError();
  if (!response.ok) throw new Error(`Chat HTTP ${response.status}`);
  const turn = (await response.json()) as CeceChatTurnResponse;
  return signal.aborted ? null : turn;
}
