import {logKey,filterLogs} from './log-model.mjs';
export {phaseInfo} from './log-model.mjs';

// Real logs only. Progress is a separate kernel facility, not causal evidence.
export const isOrdinaryLog=row=>!row.ephemeral&&(!row.causal?.event||row.causal.event==='log');
const newest=(a,b)=>b.ts-a.ts||(b.id??0)-(a.id??0);
const entryOrder=(a,b)=>newest(a.record,b.record);
const own=(row)=>({key:'record:'+logKey(row),record:row,displayMode:'record'});

// A group is the kernel-assigned output group, not the message or period ID.
// One period may legitimately have several group IDs as the visible ancestor changes.
// No relation is inferred from text, timestamps, source message or domain.
export function buildLogCards(rows,{progress=[],filters={}}={}) {
  const groups=new Map(),plain=[],seen=new Set();
  for(const row of [...rows].sort(newest)){
    if(!isOrdinaryLog(row))continue;
    const identity=row.causal?.event_id||logKey(row);
    if(seen.has(identity))continue;
    seen.add(identity);
    const groupId=row.causal?.group_id;
    if(!groupId){plain.push({...own(row),records:[row],mode:'record'});continue;}
    let group=groups.get(groupId);
    if(!group){
      group={key:'group:'+groupId,groupId,parentGroupId:row.causal.parent_group_id??null,
        record:row,records:[],mode:'record',displayMode:'record',entries:[],children:[]};
      groups.set(groupId,group);
    }
    group.records.push(row);
  }
  const roots=[];
  for(const group of groups.values()){
    const parent=groups.get(group.parentGroupId);
    if(parent&&parent!==group)parent.children.push(group);
    else roots.push(group);
  }
  // Preserve complete groups when a descendant matches the user's filter.
  // A missing ancestor stays visible as its own root until normal pagination loads it.
  const project=group=>{
    group.children.sort(entryOrder);
    const match=filterLogs(group.records,filters).length>0;
    const descendant=group.children.map(project).some(Boolean);
    group.entries=[...group.records.map(own),...group.children].sort(entryOrder);
    delete group.children;
    return match||descendant;
  };
  const visible=roots.filter(project);
  for(const row of progress)plain.push({key:'progress:'+JSON.stringify([row.source_domain,row.key]),record:row,records:[row],mode:'progress',displayMode:'progress'});
  return [...visible,...plain.filter(card=>filterLogs(card.records,filters).length)].sort(entryOrder);
}
