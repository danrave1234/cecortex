"use client";

import { useRef, useState } from "react";

export interface LabCandidate {
  provider: "elevenlabs" | "edge" | "voicebox";
  voice: string;
  name: string;
  engine: string;
  note?: string;
}

interface LabRow extends LabCandidate {
  status: "waiting" | "running" | "done" | "failed";
  ms?: number;
  roundTripMs?: number;
  kb?: number;
  audioUrl?: string;
}

/** List price per 1,000 characters, for the table. Free engines cost nothing per request. */
const COST_PER_1K: Record<LabCandidate["provider"], string> = {
  elevenlabs: "$0.05",
  edge: "Free",
  voicebox: "Free (local)",
};

const DEFAULT_LINE = "Good morning. One message is waiting for you. Shall I read it?";

export function VoiceLab({ candidates }: { candidates: LabCandidate[] }) {
  const [line, setLine] = useState(DEFAULT_LINE);
  const [rows, setRows] = useState<LabRow[]>(candidates.map((c) => ({ ...c, status: "waiting" })));
  const [running, setRunning] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  async function runAll() {
    setRunning(true);
    setRows(candidates.map((c) => ({ ...c, status: "waiting" })));
    // One at a time, so engines do not slow each other down and the times are comparable.
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i]!;
      setRows((prev) => prev.map((r, j) => (j === i ? { ...r, status: "running" } : r)));
      const started = performance.now();
      try {
        const res = await fetch("/api/admin/voice-test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: c.provider, voice: c.voice, text: line }),
        });
        const data = (await res.json()) as { ok?: boolean; ms?: number; bytes?: number; audioBase64?: string | null; contentType?: string | null };
        const roundTripMs = Math.round(performance.now() - started);
        const audioUrl =
          data.ok && data.audioBase64 ? `data:${data.contentType ?? "audio/mpeg"};base64,${data.audioBase64}` : undefined;
        setRows((prev) =>
          prev.map((r, j) =>
            j === i
              ? { ...r, status: data.ok ? "done" : "failed", ms: data.ms, roundTripMs, kb: Math.round((data.bytes ?? 0) / 1024), audioUrl }
              : r,
          ),
        );
      } catch {
        setRows((prev) => prev.map((r, j) => (j === i ? { ...r, status: "failed" } : r)));
      }
    }
    setRunning(false);
  }

  function play(url?: string) {
    if (!url || !audioRef.current) return;
    audioRef.current.src = url;
    void audioRef.current.play();
  }

  const finished = rows.filter((r) => r.status === "done" && r.ms !== undefined);
  const fastest = finished.length ? Math.min(...finished.map((r) => r.ms!)) : null;

  return (
    <section className="adm-section">
      <div className="adm-lab-controls">
        <label>
          Line to speak
          <input value={line} maxLength={300} onChange={(e) => setLine(e.target.value)} />
        </label>
        <button type="button" className="adm-pill adm-primary" onClick={() => void runAll()} disabled={running || !line.trim()}>
          {running ? "Testing voices" : "Test every voice"}
        </button>
      </div>
      <audio ref={audioRef} hidden />
      <div className="adm-table-wrap" data-directory="voices">
        <table className="adm-table">
          <thead>
            <tr>
              <th>Voice</th>
              <th>Engine</th>
              <th>Time to audio</th>
              <th>In the browser</th>
              <th>Clip</th>
              <th>Cost / 1k chars</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="adm-empty">No voice engines are set up.</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={`${r.provider}:${r.voice}`}>
                  <td data-label="Voice">
                    <strong>{r.name}</strong>
                    {r.note ? <small>{r.note}</small> : null}
                  </td>
                  <td data-label="Engine">{r.engine}</td>
                  <td data-label="Time to audio" className="adm-num">
                    {r.status === "done" ? (
                      <span data-fastest={r.ms === fastest ? "true" : undefined} className="adm-time">{r.ms} ms</span>
                    ) : r.status === "running" ? (
                      "…"
                    ) : r.status === "failed" ? (
                      <span className="adm-msg-error">Failed</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td data-label="In the browser" className="adm-num">{r.roundTripMs !== undefined ? `${r.roundTripMs} ms` : "—"}</td>
                  <td data-label="Clip" className="adm-num">{r.kb !== undefined && r.status === "done" ? `${r.kb} KB` : "—"}</td>
                  <td data-label="Cost / 1k chars">{COST_PER_1K[r.provider]}</td>
                  <td data-label="Listen">
                    <button type="button" className="adm-pill" disabled={!r.audioUrl} onClick={() => play(r.audioUrl)}>
                      Play
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
