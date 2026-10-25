import React,{useLayoutEffect,useMemo,useRef,useState} from 'react';
export function virtualRange(items,heights,scroll,height,estimate=160,overscan=3){
  const offsets=[0];for(const item of items)offsets.push(offsets.at(-1)+(heights.get(item.key)??estimate));
  let first=0;while(first<items.length&&offsets[first+1]<scroll)first++;
  let last=first;while(last<items.length&&offsets[last]<scroll+height)last++;
  return {first:Math.max(0,first-overscan),last:Math.min(items.length,last+overscan),offsets,total:offsets.at(-1)};
}
/** Variable-height windowing: retained data and expansion state stay with the caller. */
export function VirtualLogList({items,viewportRef,renderItem,estimate=160}){
  const root=useRef(null),heights=useRef(new Map()),[revision,setRevision]=useState(0),[view,setView]=useState({scroll:0,height:700});
  useLayoutEffect(()=>{
    const element=viewportRef?.current??root.current?.closest('[data-log-scroll]')??root.current?.parentElement;if(!element)return;
    let frame;
    const update=()=>{frame=null;const rect=root.current?.getBoundingClientRect();if(!rect)return;const next={scroll:Math.max(0,element.getBoundingClientRect().top-rect.top),height:element.clientHeight};setView(old=>old.scroll===next.scroll&&old.height===next.height?old:next);};
    const schedule=()=>{if(frame==null)frame=requestAnimationFrame(update);};
    element.addEventListener('scroll',schedule,{passive:true});const observer=new ResizeObserver(schedule);observer.observe(element);update();
    return()=>{element.removeEventListener('scroll',schedule);observer.disconnect();cancelAnimationFrame(frame);};
  },[viewportRef]);
  const range=useMemo(()=>virtualRange(items,heights.current,view.scroll,view.height,estimate),[items,view,revision,estimate]);
  useLayoutEffect(()=>{
    const live=new Set(items.map(item=>item.key));for(const key of heights.current.keys())if(!live.has(key))heights.current.delete(key);
    let frame;const observer=new ResizeObserver(entries=>{let changed=false;for(const entry of entries){const key=entry.target.dataset.logKey,height=Math.ceil(entry.borderBoxSize?.[0]?.blockSize??entry.target.getBoundingClientRect().height);if(height>0&&heights.current.get(key)!==height){heights.current.set(key,height);changed=true;}}if(changed&&frame==null)frame=requestAnimationFrame(()=>{frame=null;setRevision(value=>value+1);});});
    for(const element of root.current.children)observer.observe(element);
    return()=>{observer.disconnect();cancelAnimationFrame(frame);};
  },[items,range.first,range.last]);
  return <div ref={root} className="log-virtual-list" style={{height:range.total}} data-total={items.length}>{items.slice(range.first,range.last).map((item,index)=><div key={item.key} data-log-key={item.key} className="log-virtual-row" style={{transform:`translateY(${range.offsets[range.first+index]}px)`}}>{renderItem(item)}</div>)}</div>;
}
