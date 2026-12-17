import { timingSafeEqual } from "node:crypto";
import { sweepTasks } from "../../../../lib/reviewStore";

export async function POST(req: Request) {
  const key = process.env.CECORTEX_REVIEW_SECRET?.trim();
  const auth = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + key);
  if (!key || key.length < 32 || auth.length !== expected.length || !timingSafeEqual(auth, expected))
    return new Response(null, { status: 403 });
  try {
    return Response.json({ processed: await sweepTasks(Date.now()) });
  } catch {
    return new Response(null, { status: 503 });
  }
}
