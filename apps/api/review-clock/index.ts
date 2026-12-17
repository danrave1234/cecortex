// Separate schedule-only entrypoint. Never deploy the event queue just to run reviews.
export default {
  async scheduled(_event: unknown, env: { CECORTEX_REVIEW_SECRET?: string }) {
    const key = env.CECORTEX_REVIEW_SECRET?.trim();
    if (!key || key.length < 32) throw Error("Review clock is not configured");
    const result = await fetch("https://cecortex.vercel.app/api/internal/reviews", {
      method: "POST",
      redirect: "manual",
      headers: { authorization: "Bearer " + key },
      signal: AbortSignal.timeout(25000),
    });
    if (!result.ok) throw Error("Review clock failed: " + result.status);
    await result.body?.cancel();
  },
};
