import { expect, it, vi, beforeEach } from "vitest";
import { POST, GET } from "../src/app/api/connections/settings/route";
const { read, save } = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(async (_user: string, next: unknown) => next) }));
vi.mock("../src/lib/autoActions", () => ({ readAutoActions: read, saveAutoActions: save }));
vi.mock("../src/lib/connections/routes", () => ({
  callerAndWorkspace: async () => ({ ok: true, access: { user: { userId: "me" } } }),
  jsonBody: async (req: Request) => req.json(),
}));
const request = (autoActions: unknown) =>
  new Request("https://example.test/?tenantId=studio", {
    method: "POST",
    body: JSON.stringify({ tenantId: "studio", autoActions }),
  });
const brave = { sendEmail: false, addEvent: true, saveDraft: true };
beforeEach(() => {
  vi.clearAllMocks();
  read.mockResolvedValue(brave);
});
it("saves a full preset with one profile write and no pre-read", async () => {
  expect((await POST(request(brave))).status).toBe(200);
  expect(read).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledExactlyOnceWith("me", brave);
});
it("preserves other settings on an individual change", async () => {
  expect((await POST(request({ sendEmail: true }))).status).toBe(200);
  expect(save).toHaveBeenCalledWith("me", { ...brave, sendEmail: true });
});
it.each([{}, [], { sendEmail: "true" }, { sendEmail: true, unknown: true }])(
  "rejects malformed settings as one batch",
  async (patch) => {
    expect((await POST(request(patch))).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  },
);
it("does not display or save guessed preferences when the profile read fails", async () => {
  read.mockRejectedValue(new Error("fixture"));
  expect((await GET(request(null))).status).toBe(503);
  expect((await POST(request({ saveDraft: true }))).status).toBe(503);
  expect(save).not.toHaveBeenCalled();
});
