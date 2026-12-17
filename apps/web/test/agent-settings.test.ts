import { expect, it, vi } from "vitest";
import { saveAutoActions } from "../src/lib/autoActions";
const db = vi.hoisted(() => {
  const row = vi.fn();
  const query = { update: vi.fn(() => query), eq: vi.fn(() => query), select: vi.fn(() => query), single: row };
  return { row, query };
});
vi.mock("../src/lib/supabase/server", () => ({ createAdminClient: () => ({ from: () => db.query }) }));
it("requires a matching saved profile, not just a successful HTTP update", async () => {
  const brave = { sendEmail: false, addEvent: true, saveDraft: true };
  db.row.mockResolvedValueOnce({ data: null, error: null });
  await expect(saveAutoActions("me", brave)).rejects.toThrow();
  db.row.mockResolvedValueOnce({ data: { auto_actions: brave }, error: null });
  expect(await saveAutoActions("me", brave)).toEqual(brave);
  expect(db.query.eq).toHaveBeenCalledWith("id", "me");
});
