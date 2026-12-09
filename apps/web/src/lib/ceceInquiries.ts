import type { BuyerId } from "./ceceActions";

/** One customer message Cece has prepared a reply to, waiting for the user's decision. */
export interface CeceInquiry {
  id: BuyerId;
  buyerName: string;
  property: string;
  shortTag: string;
  primaryActionLabel: string;
  spokenBrief: string;
  spokenConfirm: string;
  /** The reply she has drafted for this customer, shown before it is sent. */
  draftSubject: string;
  draftReply: string;
  status: "calling" | "waiting" | "approved" | "held";
}
