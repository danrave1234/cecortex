"use client";
import {useEffect,useState} from "react";
import {deadline,type Item} from "../lib/boards";
import {report,campaignKey,methodComparison,priorityFollowUps,collectionBrief,campaignReviews,type SpendIndex,active,due,followUpOrder,opportunity,saleReview,stageLabel,type SavedLead} from "../lib/leadDesk";

type Destination="settings"|"voice"|"boards"|"leads"|"tasks"|"reports"|"brief";
type Data={boards?:Item[];leads?:SavedLead[];spend?:SpendIndex|null};
async function load<T>(kind:string,slug:string,signal:AbortSignal):Promise<{items:T[];spend?:SpendIndex|null}|undefined>{
  try {
    const response=await fetch(`/api/cece/${kind}?tenantId=${encodeURIComponent(slug)}${kind==="leads"?"&spend=1":""}`,{cache:"no-store",signal});
    if(!response.ok)return;
    const {items,spend}=await response.json();
    if(Array.isArray(items))return {items,spend};
  }catch{/* Show a separate unavailable state for each source. */}
}
export function OwnerToday({slug,name,today,profile,open}:{slug:string;name:string;today:string;profile?:string;open:(target:Destination,leadId?:string,saleVersion?:string,campaign?:string,compareMethods?:boolean)=>void}){
  const [data,setData]=useState<Data>();
  const [campaignLimit,setCampaignLimit]=useState(3);
  const [followLimit,setFollowLimit]=useState(5);
  const [saleLimit,setSaleLimit]=useState(3);
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setData(undefined);
    void Promise.all([load<Item>("boards",slug,controller.signal),load<SavedLead>("leads",slug,controller.signal)])
      .then(([boards,leads])=>{if(!controller.signal.aborted)setData({boards:boards?.items,leads:leads?.items,spend:leads?.spend})});
    return ()=>controller.abort();
  },[slug,revision,today]);
  const collections=data?.leads&&collectionBrief(data.leads,today);
  const comparisons=report(data?.leads??[]).flatMap(row=>{
    const pair=methodComparison(row);
    return pair?[{...pair,key:campaignKey(row),source:row.source,campaign:row.campaign}]:[];
  });
  const campaigns=data?.leads&&data.spend?campaignReviews(data.leads,data.spend):[];
  const reviews=(data?.leads??[]).map(row=>saleReview(row,today)).filter(r=>r!==undefined)
    .sort((a,b)=>a.priority-b.priority||(a.paymentDue||'z').localeCompare(b.paymentDue||'z')||a.id.localeCompare(b.id));
  const priority=priorityFollowUps(data?.leads??[],today);
  const offers=priority.filter(x=>x.stage==="Offer").length;
  const pick=data?.leads&&opportunity(data.leads,today);
  const leads=data?.leads?.filter(active).sort(followUpOrder(today)).map(l=>({id:l.id,name:l.name,date:l.next,detail:[l.source,l.campaign].filter(Boolean).join(" · "),attention:due(l,today)}));
  const tasks=data?.boards?.filter(t=>t.status!=="Done").map(t=>({name:t.title,date:t.due,detail:[t.owner||t.board,t.reminder].filter(Boolean).join(" · "),kind:deadline(t)}));
  function section(dest:"boards"|"leads",title:string,rows?:Array<{id?:string;name:string;date:string;detail:string;kind?:string;attention?:boolean}>){
    const list=rows?.map(r=>({...r,when:r.kind||(!r.date?"Unscheduled":r.date<today?"Overdue":r.date===today?"Today":"Upcoming")}))
      .sort((a,b)=>dest==="leads"?0:(a.date||"z").localeCompare(b.date||"z"));
    const count=list?.filter(r=>r.attention??(r.when==="Overdue"||r.when==="Today")).length;
    return <section id={`today-${dest}`} tabIndex={-1} className="drawer-group today-section">
      <strong>{title}{list?` · ${count} ${dest==="leads"?(count===1?"needs attention":"need attention"):"due"} · ${list.length} open`:""}</strong>
      {!data?<p role="status">Checking…</p>:!list?<p role="alert">{title} unavailable</p>:!list.length?<p className="memory-drawer-note">{dest==="leads"?"Add a customer inquiry and choose a follow-up date.":"Add a commitment, assign an owner and set a deadline."}</p>:
        list.slice(0,4).map((r,i)=><div key={i} className="today-row">
          <strong>{r.name}</strong><p className="memory-drawer-note">{r.when} {r.date}{r.detail?` · ${r.detail}`:""}</p>
          {dest==="leads"&&r.id&&<button className="drawer-test-btn" aria-label={`Review ${r.name} · ${r.detail}`} onClick={()=>open("leads",r.id)}>{r.date?"Review inquiry":"Set a follow-up"}</button>}
        </div>)}
      <button className="drawer-test-btn" onClick={()=>open(dest)}>{dest==="leads"?"Open leads":"Open boards"}</button>
    </section>;
  }
  const overdueLeads=leads?leads.filter(l=>l.date&&l.date<today).length:null;
  const todayLeads=leads?leads.filter(l=>l.date===today).length:null;
  const overdueTasks=tasks?tasks.filter(t=>t.kind==="Overdue").length:null;
  const todayTasks=tasks?tasks.filter(t=>t.kind==="Today").length:null;
  const dueGroups=collections?.groups.length??0;
  return <div className="owner-today">
    <div className="today-meta-bar">
      <div>
        <strong>{name}</strong>
        <p className="memory-drawer-note">{today} · Live workspace overview (0 credits)</p>
      </div>
      <div className="today-meta-actions">
        {profile!==undefined&&!profile.trim()&&<button className="drawer-test-btn" onClick={()=>open("voice")}>Describe your business</button>}
        <button disabled={!data} className="drawer-test-btn" onClick={()=>refresh(n=>n+1)}>Refresh</button>
      </div>
    </div>
    {data&&<div className="today-kpi-strip" aria-label="At a glance">
      <button type="button" className="today-kpi-tile" onClick={()=>document.getElementById('today-leads')?.focus()}>
        <span>Follow-ups</span>
        <strong>{overdueLeads!==null?overdueLeads+(todayLeads??0):"—"}</strong>
        <small>{overdueLeads!==null?`${overdueLeads} overdue · ${todayLeads} today`:"Unavailable"}</small>
      </button>
      <button type="button" className="today-kpi-tile" onClick={()=>document.getElementById('today-boards')?.focus()}>
        <span>Deadlines</span>
        <strong>{overdueTasks!==null?overdueTasks+(todayTasks??0):"—"}</strong>
        <small>{overdueTasks!==null?`${overdueTasks} overdue · ${todayTasks} today`:"Unavailable"}</small>
      </button>
      <div className="today-kpi-tile">
        <span>Collections</span>
        <strong>{collections?dueGroups:"—"}</strong>
        <small>{collections?(dueGroups?`${dueGroups} active ${dueGroups===1?"window":"windows"}`:"Clear through "+collections.end):"Unavailable"}</small>
      </div>
    </div>}
    {data&&<div className="owner-daily drawer-group today-card">
      <strong>Daily briefing</strong>
      {leads?<button className="drawer-test-btn" onClick={()=>document.getElementById('today-leads')?.focus()}>
        Follow-ups: {leads.filter(l=>l.date&&l.date<today).length} overdue · {leads.filter(l=>l.date===today).length} today · {leads.filter(l=>!l.date).length} without a date
      </button>:<small>Follow-up counts unavailable</small>}
      {tasks?<button className="drawer-test-btn" onClick={()=>document.getElementById('today-boards')?.focus()}>
        Deadlines: {tasks.filter(t=>t.kind==='Overdue').length} overdue · {tasks.filter(t=>t.kind==='Today').length} today
      </button>:<small>Deadline counts unavailable</small>}
      {!collections?<small>Collections unavailable</small>:<>
        <strong>Payment schedule</strong>
        {!collections.groups.length&&<small>No confirmed balances overdue or due through {collections.end}.</small>}
        {collections.groups.map(g=>{
          const label={overdue:'Overdue',today:'Due today',upcoming:'Next 7 days'}[g.when];
          const format=(cents:number)=>`${g.currency} ${(cents/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
          return <details key={g.when+g.currency}>
            <summary style={{cursor:'pointer',paddingBlock:8}}>{label} · {format(g.cents)} · {g.rows.length} {g.rows.length===1?'sale':'sales'}</summary>
            {g.rows.map(r=><div key={r.id} style={{paddingBlock:6}}>
              <strong>{r.name} · {r.source}</strong>
              <p className="memory-drawer-note">{r.day} · {format(r.cents)}</p>
              <button className="drawer-test-btn" onClick={()=>open('leads',r.id,r.version)}>Review payment →</button>
            </div>)}
          </details>
        })}
        {collections.verify>0&&<small>Verify receipts: {collections.verify} · Missing collection totals excluded.</small>}
        {collections.missingUpcoming>0&&<small>Upcoming sales missing collection totals: {collections.missingUpcoming} · Excluded.</small>}
        {collections.undated>0&&<small>Balances without a due date: {collections.undated} · Not in scheduled totals.</small>}
        {!!collections.groups.length&&<small>Recorded balances, not guaranteed receipts. Next 7 days starts tomorrow and ends {collections.end}.</small>}
      </>}
    </div>}
    {priority.length>0&&<details className="owner-overdue" style={{overflowWrap:"anywhere"}}>
      <summary style={{cursor:"pointer",paddingBlock:10}}>Overdue follow-ups · {stageLabel("Offer",profile)}: {offers} · Qualified: {priority.length-offers}</summary>
      <p className="memory-drawer-note">Already counted above. Check for recent replies and confirm the offer is still valid before following up.</p>
      {priority.slice(0,followLimit).map(r=><div key={r.id} style={{paddingBlock:8}}>
        <strong>{r.name} · {stageLabel(r.stage,profile)}</strong>
        <p className="memory-drawer-note">Due {r.next} · {r.source}{r.campaign?` · ${r.campaign}`:""}</p>
        <button className="drawer-test-btn" onClick={()=>open("leads",r.id)}>Review follow-up →</button>
      </div>)}
      {priority.length>followLimit&&<button className="drawer-test-btn" onClick={()=>setFollowLimit(n=>n+10)}>Show more ({priority.length-followLimit} remaining)</button>}
    </details>}
    {pick&&<aside className="owner-priority drawer-group" aria-label="Suggested next step" style={{overflowWrap:"anywhere",borderLeft:"3px solid currentColor",paddingLeft:12}}>
      <strong>Review first · {pick.name}</strong>
      <span>{stageLabel(pick.stage,profile)} · {pick.reason==="unscheduled"?"No follow-up date":pick.reason==="today"?"Follow-up due today":`Follow-up overdue since ${pick.next}`}</span>
      <p className="memory-drawer-note">{pick.source}{pick.campaign?` · ${pick.campaign}`:" · No campaign"}{pick.overdue>0?` — Overdue follow-ups: ${pick.overdue} of ${pick.open} open ${pick.open===1?"lead":"leads"}.`:""}</p>
      <p>{pick.reason==="unscheduled"?"Check whether this inquiry is still open. Set a follow-up date or update its status.":pick.stage==="Offer"?"Check whether the offer is still valid and whether the customer already replied.":pick.stage==="Qualified"?"Check the latest reply and confirm availability before proposing a next step.":"Check the latest conversation before deciding whether to follow up."}</p>
      <button className="drawer-test-btn" onClick={()=>open("leads",pick.id)}>Check this inquiry →</button>
    </aside>}
    {comparisons.length>0&&<section className="method-insight drawer-group" style={{overflowWrap:"anywhere"}}>
      <strong>Follow-up methods worth comparing</strong>
      <small>Two most recorded active methods per campaign, at least 10 closed leads each, all outcomes tagged. A gap of 20 percentage points or more is a reason to investigate, not proof of cause.</small>
      {comparisons.map(c=><div key={c.key}>
        <strong>{c.campaign} · {c.source}</strong>
        <p>{c.higher.label}: {c.higher.won} of {c.higher.closed} won. {c.lower.label}: {c.lower.won} of {c.lower.closed} won.</p>
        <p>Observed gap: {c.gap} percentage points. Check whether the customers had similar needs and budgets before changing your approach.</p>
        <button className="drawer-test-btn" onClick={()=>open('leads',undefined,undefined,c.key,true)}>Compare methods →</button>
      </div>)}
    </section>}
    {data?.leads&&!data.spend&&<p role="alert">Campaign spend unavailable</p>}
    {campaigns.length>0&&<section className="owner-campaigns drawer-group" style={{overflowWrap:"anywhere"}}>
      <strong>Campaigns to review · {campaigns.length}</strong>
      {campaigns.slice(0,campaignLimit).map(c=>{
        const gap=c.gap===null?'':`${c.currency} ${(c.gap/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
        return <div key={c.key} style={{borderLeft:"2px solid var(--line)",paddingLeft:12}}>
          <strong>{c.campaign} · {c.source}</strong>
          <p>{c.reason==='changed'?'Check saved spend against current campaign records before using it.':c.reason==='shortfall'?`Recorded sales fall ${gap} short of direct costs and ads. Check prices, costs and which sales belong to this campaign.`:`Sales cover direct costs and ads, but recorded collections fall ${gap} short. Check receipts and payment terms.`}</p>
          <button className="drawer-test-btn" onClick={()=>open('leads',undefined,undefined,c.key)}>Review campaign →</button>
        </div>
      })}
      <small>Owner entries only. Excludes overhead. Not net profit.</small>
      {campaigns.length>campaignLimit&&<button className="drawer-test-btn" onClick={()=>setCampaignLimit(n=>n+6)}>Show more campaigns</button>}
    </section>}
    {reviews.length>0&&<section className="owner-finance drawer-group" style={{overflowWrap:"anywhere"}}>
      <strong>Sales to review · {reviews.length}</strong>
      {reviews.slice(0,saleLimit).map(r=>{
        const format=(cents:number)=>`${r.currency} ${(cents/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
        return <div key={r.id} style={{borderLeft:"2px solid var(--line)",paddingLeft:12}}>
          <strong>{r.name} · {[r.source,r.campaign].filter(Boolean).join(" · ")}</strong>
          {r.excess>0&&<p>Direct costs exceed the sale by {format(r.excess)}. Check the price and cost entries.</p>}
          {r.payment==='verify'&&<p>Verify receipts · Payment date {r.paymentDue}. No collection total recorded.</p>}
          {r.balance>0&&<p>{r.payment==='overdue'?`Payment overdue · due ${r.paymentDue}`:r.payment==='today'?'Payment due today':r.payment==='upcoming'?`Payment due ${r.paymentDue}`:'No payment date set'} · Recorded balance: {format(r.balance)}. Check receipts and payment terms first.</p>}
          <button className="drawer-test-btn" onClick={()=>open("leads",r.id,r.version)}>Review sale →</button>
        </div>
      })}
      {reviews.length>saleLimit&&<button className="drawer-test-btn" onClick={()=>setSaleLimit(n=>n+6)}>Show more sales</button>}
    </section>}
    {section("leads","Follow-ups",leads)}{section("boards","Deadlines",tasks)}
    <div className="drawer-group"><strong>Review your business</strong>
      <button className="drawer-test-btn" onClick={()=>open("reports")}>Find overdue invoices in a report →</button>
      <button className="drawer-test-btn" onClick={()=>open("tasks")}>Manage scheduled reviews →</button>
      <button className="drawer-test-btn" onClick={()=>open("brief")}>Check strategy results →</button>
    </div>
  </div>;
}
