"use client";

import { TURN_LIMITS } from "@cecortex/domain";
import { useEffect, useState } from "react";
import type { CeceMemoryItem } from "../lib/ceceActions";

interface MemoryPage {
  facts: CeceMemoryItem[];
  nextOffset: number | null;
  canManage: boolean;
}

async function requestMemory<T>(body: Record<string, unknown>, method = "POST", signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/cece/memory", {
    method, signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "Client memory is unavailable. Try again.");
  return data;
}

export function ClientMemoryPanel({ tenantSlug, workspaceName, revision }: {
  tenantSlug: string;
  workspaceName: string;
  revision: number;
}) {
  const [search, setSearch] = useState("");
  const [offsets, setOffsets] = useState([0]);
  const [page, setPage] = useState<MemoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [clientName, setClientName] = useState("");
  const [fact, setFact] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const offset = offsets.at(-1) ?? 0;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError("");
    setConfirmId(null);
    const timer = setTimeout(async () => {
      try {
        const result = await requestMemory<MemoryPage>({
          tenantId: tenantSlug, action: "search", subject: search.trim(), offset,
        }, "POST", signal);
        if (signal.aborted) return;
        if (offset && !result.facts.length) {
          setOffsets((pages) => pages.slice(0, -1));
          return;
        }
        setPage(result);
      } catch (err) {
        if (signal.aborted) return;
        setPage(null);
        setError(err instanceof Error ? err.message : "Couldn’t load client memory.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, search ? 260 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [tenantSlug, search, offset, revision, refresh]);

  async function change(id?: string) {
    if (saving || !page?.canManage) return;
    setSaving(true);
    setNotice("");
    try {
      if (id) {
        const result = await requestMemory<{ removed: number }>({ tenantId: tenantSlug, id }, "DELETE");
        setNotice(result.removed ? "Memory removed." : "That memory is already gone.");
        setConfirmId(null);
      } else {
        await requestMemory({ tenantId: tenantSlug, clientName: clientName.trim(), fact: fact.trim() });
        setClientName("");
        setFact("");
        setSearch("");
        setOffsets([0]);
        setNotice("Memory saved.");
      }
      setRefresh((v) => v + 1);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Couldn’t confirm the change.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <p className="memory-drawer-note">
        Members of {workspaceName} with memory access can read these details.
      </p>
      {page?.canManage ? (
        <form className="drawer-group memory-editor" onSubmit={(event) => { event.preventDefault(); void change(); }}>
          <label className="drawer-label" htmlFor="memory-client">Client name</label>
          <input id="memory-client" className="drawer-input" value={clientName} autoComplete="off"
            placeholder="Leave blank for a business detail" disabled={saving}
            maxLength={TURN_LIMITS.nameChars} onChange={(e) => setClientName(e.target.value)} />
          <label className="drawer-label" htmlFor="memory-detail">What should Cece remember?</label>
          <textarea id="memory-detail" className="drawer-input drawer-textarea" rows={3} required value={fact}
            placeholder="Prefers calls after 2 pm" disabled={saving}
            maxLength={TURN_LIMITS.factChars} onChange={(e) => setFact(e.target.value)} />
          <button className="drawer-primary-btn" type="submit" disabled={saving || !fact.trim()}>
            {saving && !confirmId ? "Saving…" : "Save memory"}
          </button>
        </form>
      ) : page ? <p className="memory-drawer-note">You have read-only access.</p> : null}
      <div className="drawer-group">
        {notice && <p className="memory-drawer-note" role="status">{notice}</p>}
        <label className="drawer-label" htmlFor="memory-search">Find a client</label>
        <input type="search" id="memory-search" className="drawer-input" autoComplete="off"
          placeholder="Search by name" maxLength={TURN_LIMITS.nameChars} value={search}
          onChange={(event) => { setSearch(event.target.value); setOffsets([0]); setNotice(""); }} />
        {loading ? <p className="memory-drawer-note" role="status">Looking up memories…</p> : error ? (
          <>
            <p className="drawer-error" role="alert">{error}</p>
            <button className="drawer-test-btn" onClick={() => setRefresh((v) => v + 1)}>Try again</button>
          </>
        ) : !page?.facts.length ? (
          <p className="memory-drawer-note" role="status">{search.trim() ? "No matching clients." : "No saved memories yet."}</p>
        ) : (
          <>
            <div className="memory-controls">
              {offset > 0 && <button className="drawer-test-btn" disabled={saving}
                onClick={() => setOffsets((pages) => pages.slice(0, -1))}>Previous</button>}
              <span className="memory-drawer-note" role="status">{offset + 1}–{offset + page.facts.length}</span>
              {page.nextOffset !== null && <button className="drawer-test-btn" disabled={saving}
                onClick={() => setOffsets([...offsets, page.nextOffset!])}>Next</button>}
            </div>
            <div className="memory-list">
              {page.facts.map((item) => (
                <div key={item.id} className="memory-row">
                  <div className="memory-row-head">
                    <strong>{item.clientName}</strong>
                    <span className="memory-cat-tag">{item.category}</span>
                  </div>
                  <p className="memory-row-fact">{item.fact}</p>
                  {page.canManage && (confirmId === item.id ? (
                    <>
                      <p className="memory-drawer-note">Remove this detail and its earlier versions?</p>
                      <div className="memory-controls">
                        <button className="drawer-test-btn" disabled={saving} onClick={() => setConfirmId(null)}>Cancel</button>
                        <button className="drawer-test-btn" disabled={saving} onClick={() => void change(item.id)}>
                          {saving ? "Removing…" : "Yes, remove"}
                        </button>
                      </div>
                    </>
                  ) : (
                    <button className="memory-remove-btn" disabled={saving}
                      aria-label={`Remove memory for ${item.clientName}`} onClick={() => setConfirmId(item.id)}>Remove</button>
                  ))}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
