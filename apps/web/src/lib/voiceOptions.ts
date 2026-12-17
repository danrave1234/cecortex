/**
 * Microsoft Edge's neural voices Cece can speak with. They are free and have no allowance, so
 * they are also where she falls back when a plan's ElevenLabs voice time is used up.
 */
export const EDGE_VOICES = [
  { id: "en-US-AvaMultilingualNeural", name: "Ava" },
  { id: "en-US-AndrewMultilingualNeural", name: "Andrew" },
  { id: "en-US-EmmaMultilingualNeural", name: "Emma" },
  { id: "en-US-BrianMultilingualNeural", name: "Brian" },
  { id: "en-US-AriaNeural", name: "Aria" },
  { id: "en-US-JennyNeural", name: "Jenny" },
  // Filipino voices, for workspaces that speak Taglish.
  { id: "fil-PH-BlessicaNeural", name: "Blessica" },
  { id: "fil-PH-AngeloNeural", name: "Angelo" },
] as const;

/** Ava: warm and clear, and the voice used whenever no Edge voice was named. */
export const EDGE_DEFAULT_VOICE = EDGE_VOICES[0].id;
