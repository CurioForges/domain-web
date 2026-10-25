import React,{useEffect,useId,useRef,useState} from 'react';


export function Tabs({items,value,onChange}) { const ref=useRef(); return <div ref={ref} className="tabs" role="tablist" aria-label="内容分组">{items.map((item,index)=><button key={item} role="tab" tabIndex={value===item?0:-1} aria-selected={value===item} className={value===item?'active':''} onClick={()=>onChange(item)} onKeyDown={e=>{let next;if(e.key==='ArrowRight')next=(index+1)%items.length;else if(e.key==='ArrowLeft')next=(index-1+items.length)%items.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=items.length-1;else return;e.preventDefault();onChange(items[next]);ref.current.querySelectorAll('button')[next].focus();}}>{item}</button>)}</div>; }

export const FilterBar = ({items,value,onChange,className='',...props}) => <div className={`filters ${className}`} {...props}>{items.map(item=>{const key=typeof item==='string'?item:item.value;const label=typeof item==='string'?item:item.label;return <button type="button" key={key} aria-pressed={value===key} className={value===key?'active':''} onClick={()=>onChange(key)}>{label}</button>;})}</div>;

export const Accordion = ({title,children}) => <details className="accordion"><summary>{title}<span>＋</span></summary><div>{children}</div></details>;
