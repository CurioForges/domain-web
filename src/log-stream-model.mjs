import {logKey,filterLogs} from './log-model.mjs';
export {phaseInfo} from './log-model.mjs';

// Only the kernel's message identity groups records. A text phase/key/time is not a causal edge.
export function buildLogCards(rows,{progress=[],filters={}}={}) {
  const groups=new Map(),plain=[],seen=new Set();
  for(const row of rows){
    const identity=row.causal?.event_id||logKey(row);
    if(seen.has(identity))continue;
    seen.add(identity);
    const id=row.causal?.message_id;
    if(!id){plain.push({key:logKey(row),record:row,records:[row],mode:'record'});continue;}
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(row);
  }
  const cards=[...groups].map(([id,records])=>{
    const ordered=[...records].sort((a,b)=>b.ts-a.ts||(b.id??0)-(a.id??0));
    return {key:'message:'+id,messageId:id,record:ordered[0],records:ordered,mode:'record'};
  });
  for(const row of progress)plain.push({key:'progress:'+JSON.stringify([row.source_domain,row.key]),record:row,records:[row],mode:'progress'});
  return [...cards,...plain].filter(card=>filterLogs(card.records,filters).length).sort((a,b)=>b.record.ts-a.record.ts);
}

// Project supplied structural edges only. A parent outside the page stays explicit and unplaced.
// No sorting/guessing by time, route, component, or phase is used to attach nodes.
export function flattenRelations(nodes){
  const byId=new Map(nodes.map(node=>[node.message_id,node])),children=new Map(),roots=[];
  for(const node of byId.values()){
    const parent=node.source_message_id;
    if(node.attribution==='verified'&&parent&&byId.has(parent)){
      if(!children.has(parent))children.set(parent,[]);
      children.get(parent).push(node);
    }else roots.push(node);
  }
  const seen=new Set(),result=[];
  const visit=(root)=>{
    const stack=[{node:root,depth:0}];
    while(stack.length){
      const entry=stack.pop(),{node,depth}=entry;
      if(seen.has(node.message_id))continue;
      seen.add(node.message_id);
      result.push(entry);
      for(const child of [...(children.get(node.message_id)||[])].reverse())stack.push({node:child,depth:depth+1});
    }
  };
  roots.forEach(visit);
  for(const node of byId.values())if(!seen.has(node.message_id))visit(node);
  return result;
}
