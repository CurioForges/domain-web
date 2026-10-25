import React,{useEffect,useRef} from 'react';
import {Button} from '../ui';

export const formatTimelineTime=value=>{
  if(!Number.isFinite(value)||value<0)return '—';
  const milliseconds=Math.round(value*1000),seconds=Math.floor(milliseconds/1000),fraction=milliseconds%1000;
  return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}${fraction?`.${String(fraction).padStart(3,'0')}`:''}`;
};

/** Shared point/range timeline: full-row seeking, bounded scrolling, playback following. */
export function TimedTextList({items=[],time=0,endTime=Infinity,mode='point',label='时间列表',actionLabel='跳转到',onSeek}){
  const list=useRef(null);
  let active=-1;
  items.forEach((item,index)=>{
    const end=mode==='range'?item.end:(items[index+1]?.start??endTime);
    if(Number.isFinite(item.start)&&item.start>=0&&time>=item.start&&time<end)active=index;
  });
  useEffect(()=>{
    const container=list.current,row=container?.querySelector('[aria-current="true"]');
    if(!row)return;
    const top=row.offsetTop,bottom=top+row.offsetHeight;
    if(top<container.scrollTop)container.scrollTo({top,behavior:'smooth'});
    else if(bottom>container.scrollTop+container.clientHeight)container.scrollTo({top:bottom-container.clientHeight,behavior:'smooth'});
  },[active,mode,label]);
  return <ol ref={list} className={`timed-text-list ${mode==='range'?'is-range':'is-point'}`} aria-label={label} tabIndex={0}>
    {items.map((item,index)=>{
      const stamp=mode==='range'?`${formatTimelineTime(item.start)}–${formatTimelineTime(item.end)}`:formatTimelineTime(item.start);
      return <li key={`${item.start}-${index}`} aria-current={active===index?'true':undefined}><Button variant="ghost" size="small" disabled={!onSeek||!Number.isFinite(item.start)||item.start<0} onClick={()=>onSeek?.(item.start)} aria-label={`${actionLabel} ${stamp} ${item.text}`}><time>{stamp}</time><span>{item.text}</span></Button></li>;
    })}
  </ol>;
}
