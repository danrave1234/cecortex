import type { Metadata } from "next";
import Link from "next/link";
import "../../../components/admin/admin.css";
import { VoiceLab, type LabCandidate } from "../../../components/admin/VoiceLab";
import { requireAdmin } from "../../../lib/admin/access";
import { getCeceServerConfig, listElevenLabsVoices, probeVoicebox } from "../../../lib/ceceServerConfig";

export const metadata: Metadata = { title: "Voice lab | CeCortex", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const OPENAI_VOICES = ["marin", "cedar", "coral", "sage", "nova"];
const EDGE_VOICES = [
  { id: "en-US-AvaMultilingualNeural", name: "Ava" },
  { id: "en-US-AndrewMultilingualNeural", name: "Andrew" },
  { id: "en-US-EmmaMultilingualNeural", name: "Emma" },
  { id: "en-US-AriaNeural", name: "Aria" },
];

export default async function VoiceLabPage() {
  await requireAdmin();
  const cfg = getCeceServerConfig();
  const [eleven, voicebox] = await Promise.all([listElevenLabsVoices(cfg.elevenLabsApiKey), probeVoicebox(cfg.voiceboxUrl)]);

  const candidates: LabCandidate[] = [
    ...(cfg.openAiApiKey
      ? OPENAI_VOICES.map((v) => ({ provider: "openai" as const, voice: v, name: v[0]!.toUpperCase() + v.slice(1), engine: "OpenAI gpt-4o-mini-tts" }))
      : []),
    ...eleven.slice(0, 6).map((v) => ({ provider: "elevenlabs" as const, voice: v.id, name: v.name, engine: "ElevenLabs Flash v2.5", note: v.description })),
    ...EDGE_VOICES.map((v) => ({ provider: "edge" as const, voice: v.id, name: v.name, engine: "Microsoft Edge neural" })),
    // Saved profiles first, then a few of the built-in voices.
    ...[...voicebox.profiles.filter((p) => p.kind === "profile"), ...voicebox.profiles.filter((p) => p.kind === "preset")]
      .slice(0, 6)
      .map((p) => ({
        provider: "voicebox" as const,
        voice: p.id,
        name: p.name,
        engine: `Voicebox ${p.engine || ""} (this machine)`.replace("  ", " "),
        note: p.kind === "profile" ? "Your saved profile" : p.id,
      })),
  ];

  const missing = [
    cfg.openAiApiKey ? null : "OpenAI (no OPENAI_API_KEY)",
    cfg.elevenLabsApiKey ? (eleven.length ? null : "ElevenLabs (key set, but its voices could not be listed)") : "ElevenLabs (no ELEVENLABS_API_KEY)",
    // Voicebox only exists on a developer's machine; a deployed server never has it.
    voicebox.reachable || process.env.NODE_ENV === "production" ? null : "Voicebox (the app is not running on this machine)",
  ].filter((m): m is string => m !== null);

  return (
    <div className="adm-page">
      <header className="adm-nav">
        <Link className="adm-logo" href="/">
          <img src="/brand/cecortex-logo.svg" alt="" width={28} height={28} />
          <span><b>CE</b>CORTEX</span>
        </Link>
        <nav>
          <Link href="/admin">Overview</Link>
          <Link href="/admin/voices">Voice lab</Link>
          <Link href="/app" className="adm-switch">Switch to the app</Link>
        </nav>
      </header>
      <main className="adm-main">
        <p className="adm-tag">Admin</p>
        <h1 className="adm-title">
          <span className="adm-serif">Voice lab.</span> Every voice, one line.
        </h1>
        <p className="adm-lede">
          Each voice speaks the same line, one after another. Time is from sending the request to having the whole clip,
          measured on this server. Costs are list prices per 1,000 characters.
        </p>
        {missing.length ? <p className="adm-msg">Not included: {missing.join("; ")}.</p> : null}
        <VoiceLab candidates={candidates} />
      </main>
    </div>
  );
}
