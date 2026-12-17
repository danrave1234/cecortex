import { expect, it, vi, afterEach } from "vitest";
import clock from "../review-clock/index";
afterEach(() => {
  vi.unstubAllGlobals();
});
it("only calls the production review endpoint, without redirects or response logging", async () => {
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", send);
  await expect(clock.scheduled({}, {})).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  const token = "fixture".repeat(6);
  await clock.scheduled({}, { CECORTEX_REVIEW_SECRET: token });
  expect(send).toHaveBeenCalledExactlyOnceWith(
    "https://cecortex.vercel.app/api/internal/reviews",
    expect.objectContaining({ redirect: "manual", method: "POST", headers: { authorization: "Bearer " + token } }),
  );
  send.mockResolvedValue(new Response(null, { status: 302 }));
  await expect(clock.scheduled({}, { CECORTEX_REVIEW_SECRET: token })).rejects.toThrow();
  send.mockResolvedValue(new Response(null, { status: 503 }));
  await expect(clock.scheduled({}, { CECORTEX_REVIEW_SECRET: token })).rejects.toThrow();
});
