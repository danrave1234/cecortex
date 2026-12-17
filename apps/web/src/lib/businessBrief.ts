import { isValidCalendarTime } from "./connections/calendarTime";

export type BriefNote = {id: string; title: string; body: string};
export const priority = { overdue: 0, today: 1, incomplete: 2, upcoming: 3 };
export type Kind = keyof typeof priority;
export type Review = { id: string; goal: string; day: string; metric: string; owner: string; advice: string; kind: Kind };

export function localDay(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
}

export type Weights = Partial<Record<Kind, number>>;

function suggest(get: (label: string) => string) {
  if (!get('Success metric')) return 'Choose one measurable outcome before approving this proposal.';
  const [start = NaN, target = NaN, latest = NaN] = ['Baseline', 'Target', 'Latest'].map(key => {
    const text = get(key);
    return /^-?\d{1,12}(?:\.\d{1,6})?$/.test(text) ? Number(text) : NaN;
  });
  if (![start, target, latest].every(Number.isFinite)) return 'Record baseline, target and latest values in the same units to compare results.';
  if (start === target) return 'Set a target different from the baseline to show the intended direction.';
  const direction = Math.sign(target - start);
  if ((latest - target) * direction >= 0) return 'Target reached. Check whether the gain holds before expanding the plan.';
  const delta = Number(Math.abs(latest - start).toFixed(6));
  const gap = Number(Math.abs(target - latest).toFixed(6));
  if ((latest - start) * direction < 0) return `Moving away from target (${latest} vs ${target}). Check what changed before increasing spend.`;
  if (delta === 0) return `No change from baseline. Check the measurement period and test one change. Gap: ${gap}.`;
  return `${delta} ${direction > 0 ? 'above' : 'below'} baseline. Gap to target: ${gap}. Compare the next period before scaling.`;
}

export function brief(notes: BriefNote[], today: string, weights: Weights = {}) {
  const result: Review[] = [];
  for (const note of notes) {
    if (!note.title.startsWith('Strategy: ') || !note.body.startsWith('Status: Proposed — not approved for execution.\n')) continue;
    const lines = note.body.split(/\r?\n/);
    const get = (label: string) => lines.find(line => line.startsWith(label + ':'))?.slice(label.length + 1).trim() ?? '';
    const goal = get('Goal');
    if (!goal) continue;
    const raw = get('Review date');
    const day = raw.length === 10 && isValidCalendarTime(raw) && raw !== '9999-12-31' ? raw : '';
    const kind = !day ? 'incomplete' : day < today ? 'overdue' : day === today ? 'today' : 'upcoming';
    result.push({id: note.id, goal, day, metric: get('Success metric'), owner: get('Owner'), advice: suggest(get), kind});
  }
  const rank = (k: Kind) => {
    if (k === 'today' || k === 'overdue') return priority[k];
    const score = weights[k] ?? 0;
    return 6 + priority[k] - (Number.isFinite(score) ? Math.max(-3, Math.min(3, score)) : 0);
  };
  return result.sort((a,b) => rank(a.kind) - rank(b.kind) || a.day.localeCompare(b.day));
}
