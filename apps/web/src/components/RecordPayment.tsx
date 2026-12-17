"use client";

import { useState } from "react";
import { balanceCents, recordPayment, type Lead, type SavedLead } from "../lib/leadDesk";

/**
 * "Record payment" on a sale with a balance. The owner enters what they received after checking
 * it themselves; nothing is marked paid on a customer's word or screenshot.
 */
export function RecordPayment({
  lead,
  busy,
  onSave,
}: {
  lead: SavedLead;
  busy: boolean;
  /** Saves the updated sale; resolves once the desk has reloaded. */
  onSave: (item: Lead, note: string) => Promise<void>;
}) {
  const due = balanceCents(lead);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  if (due === 0 || !lead.currency) return null;

  if (!open) {
    return (
      <div className="ld-actions">
        <button
          disabled={busy}
          onClick={() => {
            setAmount((due / 100).toFixed(2));
            setError("");
            setOpen(true);
          }}
        >
          Record payment
        </button>
      </div>
    );
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const result = recordPayment(lead, amount);
        if ("error" in result) {
          setError(result.error);
          return;
        }
        const over =
          result.overpaidCents > 0 ? ` ${(result.overpaidCents / 100).toFixed(2)} more than owed was not counted.` : "";
        void onSave(result.lead, `Payment recorded.${over}`).then(() => setOpen(false));
      }}
    >
      <label>
        Amount received ({lead.currency}) · Owed {(due / 100).toFixed(2)}
        <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} autoFocus />
      </label>
      <small>Record only what you have checked arrived in your account or hand.</small>
      {error && <small role="alert">{error}</small>}
      <div className="ld-actions">
        <button type="submit" disabled={busy}>
          Save payment
        </button>
        <button type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
