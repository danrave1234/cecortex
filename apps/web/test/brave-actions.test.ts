import { expect, it } from "vitest";
import { decideAutoActions } from "../src/lib/chat/turnOutcome";
import type { CeceClientAction } from "../src/lib/ceceActions";
const event: CeceClientAction = {
  type: "propose_event",
  title: "Focus",
  start: "2027-02-01",
  end: "2027-02-02",
  timeZone: "UTC",
};
const draft: CeceClientAction = { type: "show_draft", kind: "email", subject: "Next steps", body: "Hi" };
const send: CeceClientAction = { type: "send_email", to: "sam@example.org", subject: "Next steps", body: "Hi" };
const decide = (message: string, action: CeceClientAction, review = false, sendEmail = false) =>
  decideAutoActions([action], {
    googleOn: true,
    review,
    message,
    choice: { addEvent: true, saveDraft: true, sendEmail },
  })[0];

it("automates a direct draft and guest-free event, never an email send by default", () => {
  expect(decide("Draft a reply", draft)).toMatchObject({ autoSave: true });
  expect(decide("Schedule a focus hour", event)).toMatchObject({ auto: true });
  expect(decide("Send sam@example.org the details", send)).toMatchObject({ auto: false });
  expect(decide("Draft a reply", draft, true)).toMatchObject({ autoSave: false });
  expect(decide("Schedule a meeting", { ...event, attendees: ["sam@example.org"] })).toMatchObject({ auto: false });
});
it("understands direct Taglish requests for drafts and calendar holds", () => {
  expect(decide("Paki-draft ang email para kay Sam", draft)).toMatchObject({ autoSave: true });
  expect(decide("I-schedule ang focus time bukas", event)).toMatchObject({ auto: true });
});
it.each([
  "Schedule a call only after I approve",
  "Book focus time but ask me first",
  "Add a meeting kapag pumayag ako",
  "Schedule this pending confirmation",
])("respects conditions: %s", (message) => {
  expect(decide(message, event)).toMatchObject({ auto: false });
});
it("a draft-only request cannot turn into an automatic send even with send separately enabled", () => {
  expect(decide("Email draft for sam@example.org, preview only", send, false, true)).toMatchObject({ auto: false });
});
