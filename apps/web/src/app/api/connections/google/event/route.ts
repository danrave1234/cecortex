import { googleAction } from "../../../../../lib/connections/googleApprovals";

export const runtime = "nodejs";

export function POST(request: Request) {
  return googleAction(request, "event");
}
