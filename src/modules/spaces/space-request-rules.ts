import type { spaceRequests } from "@/db/schema";

export type SpaceRequestRow = typeof spaceRequests.$inferSelect;
export type SpaceRequestStatus = SpaceRequestRow["status"];
export type RequestStep = "approve" | "accept" | "carry-out" | "decline" | "cancel";

/**
 * Where a step takes a request, or null if it can't be taken now (D16, D21). A move waits for the
 * target SBU, then for an organization admin. A copy waits for the target SBU only.
 */
export function nextStatus(
  request: Pick<SpaceRequestRow, "kind" | "status">,
  step: RequestStep,
): SpaceRequestStatus | null {
  const { kind, status } = request;
  if (status !== "waiting-target" && status !== "waiting-organization") return null;
  if (step === "decline") return "declined";
  if (step === "cancel") return "cancelled";
  if (kind === "move") {
    if (step === "approve" && status === "waiting-target") return "waiting-organization";
    if (step === "carry-out" && status === "waiting-organization") return "done";
    return null;
  }
  return step === "accept" ? "done" : null;
}
