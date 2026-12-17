import {useState} from "react";

type Entry = {at:string; label:string; detail:string; credits:number};
export function creditAmount(n:number){
  return n > 0 && n < .01 ? "<₱0.01" : `₱${n.toFixed(2)}`;
}
function day(at:string){
  const d=new Date(at);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
export function CreditHistory({rows}:{rows:Entry[]}){
  const [type,setType]=useState("");
  const [from,setFrom]=useState("");
  const [to,setTo]=useState("");
  const [limit,setLimit]=useState(20);
  const filtered=rows.filter(r=>(!type||r.label===type)&&(!from||day(r.at)>=from)&&(!to||day(r.at)<=to));
  const invalid=from && to && from>to;
  const control={color:"inherit",background:"transparent",border:"1px solid #8887",borderRadius:10,padding:8,minHeight:42,width:"100%",minWidth:0,boxSizing:"border-box" as const};
  return <section className="drawer-group">
    <span className="drawer-label">Usage history</span>
    <p className="memory-drawer-note">Local dates · Estimated at current credit rates. Totals use unrounded amounts.</p>
    <div style={{display:"grid",gap:8,gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,145px),1fr))",fontSize:13}}>
      <label>Activity type<select style={control} value={type} onChange={e=>{setType(e.target.value);setLimit(20)}}>
        <option value="">All activity</option>{Array.from(new Set(rows.map(r=>r.label))).map(label=><option key={label}>{label}</option>)}
      </select></label>
      <label>From date<input type="date" style={control} value={from} onChange={e=>{setFrom(e.target.value);setLimit(20)}}/></label>
      <label>To date<input type="date" style={control} value={to} onChange={e=>{setTo(e.target.value);setLimit(20)}}/></label>
    </div>
    <button type="button" style={control} onClick={()=>{setType("");setFrom("");setTo("");setLimit(20)}}>Reset filters</button>
    <p role="status" className="memory-drawer-note">{invalid?"From date must not be after To date.":filtered.length?`${filtered.length} activities · ${creditAmount(filtered.reduce((s,r)=>s+r.credits,0))} used`:"No matching activity."}</p>
    <ul className="usage-list usage-recent">{filtered.slice(0,limit).map((r,i)=><li key={i}><span>{r.label}<small>{new Date(r.at).toLocaleString("en-PH")} · {r.detail}</small></span><b>{creditAmount(r.credits)}</b></li>)}</ul>
    {filtered.length>limit && <button type="button" style={control} onClick={()=>setLimit(limit+20)}>Show more activity</button>}
  </section>;
}
