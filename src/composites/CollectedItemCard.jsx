import React,{useEffect,useState} from 'react';
import {Badge,Button,Icon} from '../ui';
/** Render a daemons.videos row with its original URL and linked job. */
export function CollectedItemCard({item,onCreateTask,onOpenTask,busy=false}){
  const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[item.thumbnail]);
  return <article className="collected-item-card"><div className="collected-thumbnail">{item.thumbnail&&!failed?<img src={item.thumbnail} alt={item.title||'采集内容'} loading="lazy" onError={()=>setFailed(true)}/>:<Icon name="play" size={24}/>}</div><div><header><strong>{item.title||item.url||'无标题'}</strong>{item.job_id&&<Badge>已关联任务</Badge>}</header><p className="muted">{item.channel_id||'未知来源'}{item.duration>0&&` · ${Math.round(item.duration)} 秒`}</p><footer>{/^https?:\/\//i.test(item.url||'')&&<a href={item.url} target="_blank" rel="noreferrer">查看原文 ↗</a>}{item.job_id&&onOpenTask?<Button size="small" onClick={()=>onOpenTask(item.job_id)}>查看任务</Button>:onCreateTask&&<Button size="small" disabled={busy} onClick={()=>onCreateTask(item)}>创建任务</Button>}</footer></div></article>;
}
