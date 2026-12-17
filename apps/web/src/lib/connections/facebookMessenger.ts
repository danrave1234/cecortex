import { createHmac, timingSafeEqual } from "node:crypto";
import { withPage } from "./facebook";
import { boundedLimit, FacebookError, graphList } from "./facebookGraph";

interface Sender {
  id?: string;
  name?: string;
}

interface Message {
  id: string;
  from?: Sender;
  message?: string;
  created_time?: string;
}

interface Conversation {
  id: string;
  updated_time?: string;
  participants?: { data?: Sender[] };
  messages?: { data?: Message[] };
}

const MESSAGE_FIELDS = "id,created_time,from{id,name},message";
const THREAD_ID = /^[a-zA-Z0-9_:-][a-zA-Z0-9_.:-]{0,199}$/;

// The global /{conversation}/messages endpoint takes an arbitrary object id.
// Only accept a reference from this user's own Page listing and connection.
function threadRef(key: string, userId: string, tenantId: string, pageId: string, id: string) {
  const tag = createHmac("sha256", key)
    .update(JSON.stringify(["cece-messenger-v1", userId, tenantId, pageId, id]))
    .digest("hex").slice(0, 32);
  return `${id}~${tag}`;
}

function summarize(message: Message, pageId: string, maxChars: number) {
  const text = message.message?.trim() ?? "";
  return {
    direction: !message.from?.id ? "unknown" : message.from.id === pageId ? "page" : "customer",
    from: message.from?.name?.slice(0, 120) || null,
    when: message.created_time ?? null,
    text: text.slice(0, maxChars) || null,
    truncated: text.length > maxChars,
  };
}

/** Search only the bounded recent inbox sample. Never query personal or Instagram chats. */
export function messengerConversations(
  userId: string,
  tenantId: string,
  opts: { pageId?: string; limit?: number; query?: string },
) {
  return withPage(userId, tenantId, opts.pageId, async ({ cfg, page, token, messengerAvailable }) => {
    if (!messengerAvailable) throw new FacebookError("messenger_missing");
    const limit = boundedLimit(opts.limit, 8, 15);
    const query = opts.query?.trim().toLowerCase();
    const { rows, hasMore } = await graphList<Conversation>(
      cfg, `/${page.id}/conversations`, token, {
        platform: "messenger",
        fields: `id,updated_time,participants{id,name},messages.limit(1){${MESSAGE_FIELDS}}`,
      },
      query ? 75 : limit, (c) => c.id,
    );
    const matches = rows.flatMap((conversation) => {
      if (!THREAD_ID.test(conversation.id)) throw new FacebookError("invalid_thread");
      const names = (conversation.participants?.data ?? [])
        .filter((p) => p.id !== page.id && p.name)
        .map((p) => p.name!.slice(0, 120));
      const message = conversation.messages?.data?.[0];
      if (query && ![...names, message?.message].some((s) => s?.toLowerCase().includes(query))) return [];
      return [{
        id: threadRef(token, userId, tenantId, page.id, conversation.id),
        participants: names,
        updated: conversation.updated_time ?? null,
        latest: message ? summarize(message, page.id, 240) : null,
      }];
    });
    return {
      page: page.name, pageId: page.id, scanned: rows.length,
      conversations: matches.slice(0, limit), hasMore: hasMore || matches.length > limit,
    };
  });
}

/** Recent messages in chronological order. Never return attachment URLs, emails or sender IDs. */
export function messengerThread(
  userId: string,
  tenantId: string,
  opts: { pageId?: string; id: string; limit?: number },
) {
  return withPage(userId, tenantId, opts.pageId, async ({ cfg, page, token, messengerAvailable }) => {
    if (!messengerAvailable) throw new FacebookError("messenger_missing");
    const id = opts.id.split("~")[0] ?? "";
    if (!THREAD_ID.test(id)) throw new FacebookError("invalid_thread");
    const expected = Buffer.from(threadRef(token, userId, tenantId, page.id, id));
    const received = Buffer.from(opts.id);
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      throw new FacebookError("invalid_thread");
    }
    const { rows, hasMore } = await graphList<Message>(
      cfg, `/${id}/messages`, token, { fields: MESSAGE_FIELDS }, boundedLimit(opts.limit, 12, 20), (m) => m.id,
    );
    // Graph normally pages newest first. Keep that order reversed for ties or absent timestamps.
    const messages = rows.reverse().map((m) => summarize(m, page.id, 600));
    if (messages.every((m) => m.when && Number.isFinite(Date.parse(m.when)))) {
      messages.sort((a, b) => Date.parse(a.when!) - Date.parse(b.when!));
    }
    return { page: page.name, messages, hasMore };
  });
}
