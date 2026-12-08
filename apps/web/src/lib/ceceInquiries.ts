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

/** The demo workspace's open inquiries, signed with the user's first name. */
export function createDemoInquiries(firstName: string): CeceInquiry[] {
  return [
    {
      id: "carlo",
      buyerName: "Carlo Mendoza",
      property: "Oakwood 3BR",
      shortTag: "Tomorrow 2 PM · Cash",
      primaryActionLabel: "Lock 2 PM",
      spokenBrief: `${firstName}, Carlo would like to view the Oakwood three-bedroom tomorrow at two. Cash buyer. Shall I confirm it?`,
      spokenConfirm: "Done. Carlo is confirmed for two tomorrow.",
      draftSubject: "Your viewing at Oakwood, tomorrow 2 PM",
      draftReply: `Hi Carlo,\n\nThe Oakwood three-bedroom is still available, and you are confirmed for a viewing tomorrow at 2 PM. I will meet you at the lobby.\n\n${firstName}`,
      status: "waiting",
    },
    {
      id: "hannah",
      buyerName: "Hannah Lim",
      property: "Garnetville PH",
      shortTag: "Friday 10 AM · 2-car bay",
      primaryActionLabel: "Confirm 2 bays",
      spokenBrief:
        "Hannah asks whether the Garnetville penthouse has tandem parking, ahead of Friday. Shall I confirm two bays?",
      spokenConfirm: "Done. Hannah has her answer.",
      draftSubject: "Parking at the Garnetville penthouse",
      draftReply: `Hi Hannah,\n\nYes, the penthouse comes with tandem parking for two cars. I will show you both bays on Friday at 10 AM.\n\n${firstName}`,
      status: "waiting",
    },
    {
      id: "marco",
      buyerName: "Marco Reyes",
      property: "Seaside Villa",
      shortTag: "₱48M · Signed LOI",
      primaryActionLabel: "Book review",
      spokenBrief:
        "Marco sent a signed letter of intent for Seaside Villa, at forty-eight million. Shall I book the closing review?",
      spokenConfirm: "Done. The closing review is booked.",
      draftSubject: "Closing review for Seaside Villa",
      draftReply: `Hi Marco,\n\nThank you for the signed letter of intent. I have booked the closing review, and you will receive the invitation shortly.\n\n${firstName}`,
      status: "waiting",
    },
  ];
}
