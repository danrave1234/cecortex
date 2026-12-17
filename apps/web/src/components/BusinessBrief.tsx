import { useEffect, useState } from 'react';
import { brief, localDay, type BriefNote, type Review, type Weights } from '../lib/businessBrief';
import { reviewCalendar } from '../lib/reviewCalendar';

const labels = { overdue: 'Overdue', today: 'Due today', incomplete: 'Set a review date', upcoming: 'Upcoming' };

export function useLocalDay() {
  const [day, setDay] = useState(() => localDay());
  useEffect(() => {
    const refresh = () => setDay(localDay());
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return day;
}

function download(item: Review) {
  const calendar = reviewCalendar(item.goal, item.day, item.id, new Date());
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([calendar], {type:'text/calendar;charset=utf-8'}));
  link.download = `review-${item.day}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function BusinessBrief({ notes, workspace, review, showEmpty }: {
  notes: BriefNote[]; workspace: string; review: (id: string) => void;
  showEmpty?: boolean;
}) {
  const day = useLocalDay();
  const key = `cecortex:review-order:v1:${workspace}`;
  const [weights, setWeights] = useState<Weights>({});
  const [message, setMessage] = useState('');
  const [limit, setLimit] = useState(3);
  useEffect(() => {
    try {
      const data = JSON.parse(localStorage.getItem(key) ?? '{}');
      setWeights(data && typeof data === 'object' ? data : {});
    } catch { setWeights({}); }
  }, [key]);
  const [filter, setFilter] = useState<'all' | 'due' | 'incomplete'>('all');
  const [query, setQuery] = useState('');
  const items = brief(notes, day, weights);
  const due = items.filter(item => item.kind === 'overdue' || item.kind === 'today');
  const groups = { all: items, due, incomplete: items.filter(item => item.kind === 'incomplete') };
  const term = query.trim().toLowerCase();
  const matches = groups[filter].filter(item =>
    [item.goal, item.owner, item.metric].some(value => value.toLowerCase().includes(term)));
  const filters = [['all', 'All'], ['due', 'Due now'], ['incomplete', 'No date']] as const;
  if (!items.length) return showEmpty ? (
    <section className="drawer-group business-brief" aria-label="Business briefing">
      <strong>No strategy reviews in your recent notes.</strong>
      <small>Open Business strategy below to save your first proposal and choose a review date.</small>
    </section>
  ) : null;
  function prefer(kind?: 'upcoming' | 'incomplete') {
    const next = kind ? {upcoming: kind === 'upcoming' ? 2 : 0, incomplete: kind === 'incomplete' ? 2 : 0} : {};
    setWeights(next);
    const notice = kind ? `${labels[kind]} prioritized after urgent reviews.` : 'Default order restored.';
    try {
      if (kind) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setMessage(notice);
    } catch { setMessage(`${notice} Storage unavailable; this view only.`); }
  }
  return <section className="drawer-group business-brief" aria-label="Business briefing">
    <strong>Strategy reviews · {items.length}</strong>
    <small>{due.length ? `${due.length} overdue or due today` : 'Nothing due today or overdue'} · {day} local time<br />From your latest {notes.length} notes. Proposals only.</small>
    {items.length > 1 && <>
      <div className="brief-filters" role="group" aria-label="Review status">
        {filters.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key}
          onClick={() => { setFilter(key); setLimit(3); }}>{label} ({groups[key].length})</button>)}
      </div>
      <input className="drawer-input" type="search" aria-label="Search goals, owners or metrics"
        placeholder="Find a goal, owner or metric" value={query} onChange={e => { setQuery(e.target.value); setLimit(3); }} />
    </>}
    {(filter !== 'all' || term) && <div className="brief-clear">
      <span role="status">{matches.length ? `${matches.length} of ${items.length} reviews` : 'No matching reviews.'}</span>
      <button type="button" onClick={() => { setQuery(''); setFilter('all'); setLimit(3); }}>Clear filters</button>
    </div>}
    {matches.slice(0,limit).map(item => <article className="brief-item" key={item.id}>
      <small>{labels[item.kind]} {item.day} {item.owner && `· ${item.owner}`}</small>
      <strong>{item.goal}</strong>
      <p>{item.metric && `${item.metric} — `}{item.advice}</p>
      <div>
        <button type="button" onClick={() => review(item.id)}>Review note</button>
        {item.day && item.kind !== 'overdue' && <button type="button" onClick={() => download(item)}>Calendar file</button>}
        {(item.kind === 'upcoming' || item.kind === 'incomplete') && <button type="button" onClick={() => prefer(item.kind === 'upcoming' ? 'upcoming' : 'incomplete')}>More like this</button>}
      </div>
    </article>)}
    {limit < matches.length && <button type="button" onClick={() => setLimit(limit+5)}>Show more reviews</button>}
    <small>Calendar files require manual import. More like this prioritizes similar reviews on this device for this workspace. Urgent items stay first.</small>
    <span role="status">{message}</span>
    <button type="button" onClick={() => prefer()}>Reset priorities</button>
  </section>;
}
