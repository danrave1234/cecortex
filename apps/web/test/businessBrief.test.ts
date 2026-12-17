import { expect, it } from 'vitest';
import { brief } from '../src/lib/businessBrief';
const proposal = (id:string, fields:string) => ({id, title:`Strategy: ${id}`,body:`Status: Proposed — not approved for execution.\nGoal: ${id}\n${fields}`});
const today = '2026-12-13';
it('prioritizes overdue and due reviews, ignores unrelated and completed notes',()=>{
 const notes=[proposal('today',`Review date: ${today}`),proposal('late','Review date: 2026-11-30'),proposal('next','Review date: 2027-01-01'),{id:'other',title:'Email',body:'Review date: 2026-01-01'}, {...proposal('finished',''),body:'Status: Closed\nReview date: 2026-01-01'}];
 expect(brief(notes,today).map(x=>[x.id,x.kind])).toEqual([['late','overdue'],['today','today'],['next','upcoming']]);
});
it('learns from feedback without moving overdue items behind optional items',()=>{
 const items=[proposal('late','Review date: 2026-12-12'),proposal('missing','Review date: 2026-02-30'),proposal('later','Review date: 2027-02-28')];
 expect(brief(items,today,{upcoming:3, incomplete:-3,overdue:-3}).map(x=>x.id)).toEqual(['late','later','missing']);
 expect(brief(items,today)[1]?.day).toBe('');
});
it('adapts review advice to measured results, including lower-is-better goals',()=>{
 const score=(values:string)=>brief([proposal('sales',`Success metric: Cost per lead\n${values}`)],today)[0]?.advice;
 expect(score('Baseline: 100\nTarget: 80\nLatest: 90')).toContain('10 below');
 expect(score('Baseline: 100\nTarget: 80\nLatest: 112')).toContain('away from');
 expect(score('Baseline: 100\nTarget: 80\nLatest: 0')).toContain('Target reached');
 expect(score('Baseline: 20\nTarget: 40\nLatest: 30')).toContain('10 above');
 expect(score('Baseline: 20\nTarget: 40\nLatest: ')).toContain('Record');
 expect(score('Baseline: 20\nTarget: 40\nLatest: 2,200')).not.toContain('Target reached');
});
