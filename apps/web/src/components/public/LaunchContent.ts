import { starterCredits, type LaunchSlug } from "../../lib/publicSite";

type Lesson = {
  title: [string, string];
  intro: string;
  prompt?: string;
  steps: [string, string][];
  related: LaunchSlug[];
};

// Each page starts with a real decision an owner has to make.
export const lessons: Record<LaunchSlug, Lesson> = {
  "ai-business-assistant": {
    title: ["Meet Cece.", "Your AI business assistant."],
    intro: "Give Cece a rule you use every day. Ask about it by voice or text, then review a reply in your own words.",
    steps: [
      [
        "Start with one rule",
        "Create a workspace for your business. In Notes, write the days you accept rush orders and when the cutoff falls. New workspaces start without example customers or policies.",
      ],
      [
        "Ask a question with a deadline",
        "Try “A buyer asked at three on Thursday. Does that meet our rush cutoff?” Check the answer against your saved note. If the order also depends on stock, check stock separately.",
      ],
      [
        "Read the reply before it leaves",
        "Ask for a two-sentence draft. Check the deadline and recipient. You can copy the text yourself. Sending through a connected account is a separate action.",
      ],
    ],
    related: ["customer-memory", "voice-assistant", "guides"],
  },
  "ai-assistant-philippines": {
    title: ["Run a business", "in the Philippines?"],
    intro:
      "Try Cece with a customer pickup question in English or Taglish. Type it first so you can check the amount and the cutoff time.",
    prompt: "May pickup fee ba sa Saturday? Check our pickup note and draft a reply in English.",
    steps: [
      [
        "Write down the pickup rule",
        "For this example, save “Saturday pickup is free before noon. Delivery within our area costs ₱80.” Replace those terms with your actual policy.",
      ],
      [
        "Check what the buyer means",
        "A pickup and a delivery have different terms. If the buyer wants Saturday afternoon, ask for the exact time before offering free pickup.",
      ],
      [
        "Try it aloud",
        "Where speech recognition is available, try the same question with the Filipino or mixed-language setting. Check names, dates and peso amounts in the transcript. You can always correct them by typing.",
      ],
      [
        "Budget in pesos",
        "Each new workspace starts with " +
          starterCredits +
          " free credits. One credit covers ₱1 of usage. If you need more, request a prepaid top-up by email.",
      ],
    ],
    related: ["for-online-sellers", "voice-assistant", "pricing"],
  },
  "for-online-sellers": {
    title: ["A buyer asks", "about a return."],
    intro:
      "Turn your shop’s return policy into a reply you can check before you send it. Start by separating what the policy covers from what you still need to ask.",
    steps: [
      [
        "Save the exact terms",
        "Write one note for regular orders and another for sale items. Include the return window, when it starts and whether you offer store credit, a replacement or a refund.",
      ],
      [
        "Check the missing date",
        "Ask “Does our sale policy count from purchase or delivery?” If the note doesn’t say, check the original policy before calculating a deadline.",
      ],
      [
        "Take the draft back to the buyer",
        "Ask for a reply requesting just the missing detail. Check the order record, then send your own message in the shop inbox. The example below never contacts a buyer.",
      ],
    ],
    related: ["customer-memory", "ai-assistant-philippines", "guides"],
  },
  "for-freelancers": {
    title: ["One more revision.", "Is it in scope?"],
    intro:
      "Keep the agreed work, the client’s latest request and your proposed price separate. Use Cece to prepare the next conversation.",
    prompt: "Compare the new request with the approved scope. Draft a reply asking whether to quote the extra work.",
    steps: [
      [
        "Keep the signed scope intact",
        "For example, save “Homepage copy, two revision rounds, no product pages.” Record the approval date and the project name so a later note is easy to identify.",
      ],
      [
        "Record what changed",
        "Keep the new request for three product pages in a separate note marked pending. Ask Cece to list what was agreed, what changed and what remains open.",
      ],
      [
        "Set a boundary in the draft",
        "Try “The homepage revisions are included. Would you like a separate quote for the three product pages?” Review the fee and timeline yourself before committing to either.",
      ],
    ],
    related: ["customer-memory", "guides", "pricing"],
  },
  "for-salons": {
    title: ["A regular returns.", "What time suits them?"],
    intro:
      "Use a saved preference to start the conversation. Check the appointment book before offering a specific slot.",
    steps: [
      [
        "Keep the preference specific",
        "With permission, record a practical detail such as “Mia Santos prefers Saturday mornings with Jo.” Leave sensitive details out.",
      ],
      [
        "Check the right client",
        "Ask about Mia using her full name. If two records could match, check a second detail with the client before using either preference.",
      ],
      [
        "Offer a time, then confirm",
        "Check Jo’s availability first. Ask the client whether the time works, then record the appointment once they agree. A suggested time alone leaves the calendar unchanged.",
      ],
    ],
    related: ["customer-memory", "voice-assistant", "guides"],
  },
  "for-catering": {
    title: ["A quote for 60.", "What’s missing?"],
    intro: "Before pricing a catering job, separate the host’s request from the quantities and terms you can confirm.",
    prompt:
      "We need 60 servings and have 43 confirmed. List the missing details and draft a question for the supplier.",
    steps: [
      [
        "Count portions first",
        "With one portion per guest, 60 guests minus 43 confirmed portions leaves 17 to source. If the host changes the count to 55, the shortfall drops to 12. Replace the old quantity before asking for a price.",
      ],
      [
        "Check the event details",
        "Ask Cece to turn the inquiry into a checklist. Check the date, venue, serving time, dietary requirements, delivery and setup. Confirm any allergy requirements directly with the host and kitchen.",
      ],
      [
        "Keep estimates separate",
        "Mark a proposed discount as pending. A supplier draft could read “Can you confirm availability and the delivered price for 17 more portions?” Wait for the supplier’s answer before finalizing the quote.",
      ],
    ],
    related: ["ai-business-assistant", "guides", "pricing"],
  },
  "voice-assistant": {
    title: ["Speak to Cece.", "Or type instead."],
    intro:
      "Try a short question on your phone or computer. You can control how Cece hears you and whether she reads the answer aloud.",
    prompt: "Cece, what did I note about Friday pickups?",
    steps: [
      [
        "Choose how to listen",
        "Tap the microphone and grant permission only when you want to speak. Browser recognition depends on your device and may send audio to the browser provider. Cloud transcription sends audio to a speech service and uses credits.",
      ],
      [
        "Check the words",
        "If the room is noisy, switch to typing for names, phone numbers and amounts. Stop the microphone when you’re finished. If your browser doesn’t support listening, the text box still works.",
      ],
      [
        "Choose how to hear the answer",
        "Mute spoken replies to read on screen. Edge can speak without a voice charge but sends reply text to a speech service. Premium speech uses credits. Generating an AI reply can cost credits in either case.",
      ],
    ],
    related: ["pricing", "ai-assistant-philippines", "customer-memory"],
  },
  "customer-memory": {
    title: ["What did they", "ask for last time?"],
    intro:
      "Save a customer preference when you have permission to keep it. Give Cece a name and one clear detail you’ll need next time.",
    prompt: "Remember that Dana Cruz prefers pickup after four on weekdays.",
    steps: [
      [
        "Check the saved detail",
        "Wait for confirmation and open Memory to check what was saved. Ask “What do you remember about Dana Cruz?” Use the correct workspace for that customer.",
      ],
      [
        "Resolve an ambiguous name",
        "If another Dana has a similar name, verify the right record before writing a reply. Avoid putting someone else’s details into a message.",
      ],
      [
        "Replace a stale preference",
        "If Dana switches to morning pickup, remove the old detail in Memory, save the new one and ask again. A correction in a new chat can leave an old saved entry in place.",
      ],
      [
        "Keep less",
        "Skip passwords, payment details and unrelated personal information. If the preference is no longer needed, remove it and check that it’s gone.",
      ],
    ],
    related: ["for-salons", "for-online-sellers", "guides"],
  },
  pricing: {
    title: ["Pay as you", "go."],
    intro:
      "Start with " +
      starterCredits +
      " free credits in a new workspace. Each credit covers ₱1 of usage. Request more by email only when you need them.",
    steps: [
      [
        "Listening",
        "Typing skips transcription. Browser listening uses no CeCortex transcription credits where supported. Cloud listening uses credits to turn speech into text.",
      ],
      [
        "AI replies",
        "Generating an answer can use credits even when you type or mute the voice. The model, conversation length and reply length affect usage. Simple local commands can skip AI generation.",
      ],
      [
        "Spoken replies",
        "Edge voice has no CeCortex voice charge. Premium voice uses credits based on the text spoken. Credit saver favors browser listening and free voice output, while AI replies can still cost credits.",
      ],
      [
        "Check your balance",
        "Open Usage in your workspace. When credits run out, Cece pauses until you add more. There’s no fixed number of questions per top-up.",
      ],
    ],
    related: ["voice-assistant", "guides", "ai-business-assistant"],
  },
  guides: {
    title: ["Try asking", "Cece."],
    intro:
      "Start in a new workspace with a made-up example. Try each prompt in the text box and check the result before using real business information.",
    steps: [
      [
        "Check a policy against a deadline",
        "Open Notes and save “Pickup orders close at 4 pm on Fridays.” Ask “Can we take a Friday pickup order at 4:30 pm?” Check the answer against the cutoff. Now ask about Saturday. If Saturday isn’t covered, leave it open until you confirm the rule.",
      ],
      [
        "Correct a preference",
        "Type “Remember that Alex Tan prefers morning pickup.” Check Memory and ask what Alex prefers. Remove the morning entry, save “Alex Tan now prefers pickup after 3 pm” and ask again. Verify that only the current preference remains.",
      ],
      [
        "Prepare a reply for review",
        "Type “Draft a short reply asking Alex which weekday works after 3 pm.” Read the draft. Check that it asks a question and makes no booking promise. Leave it unsent or copy the text after review. You can do this exercise without connecting an inbox.",
      ],
    ],
    related: ["for-online-sellers", "for-freelancers", "for-salons", "for-catering"],
  },
};
