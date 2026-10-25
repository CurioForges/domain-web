import React,{useMemo,useState} from 'react';
import {Panel,Select} from '../ui';

const DAY=86400000;
const epoch=value=>{const n=Number(value);return Number.isFinite(n)?(n>1e12?n:n*1000):NaN;};

/** The legacy Studio calendar measures monitored source uploads, not Atelier's outbound posts. */
export function PublishActivityCalendar({accounts=[],channels=[],bindings=[],videos=[],selectedChannel='',onSelectChannel}){
  const [localChannel,setLocalChannel]=useState('');
  const filter=selectedChannel||localChannel;
  const {days,accountRows}=useMemo(()=>{
    const today=new Date();today.setHours(0,0,0,0);
    const dates=Array.from({length:30},(_,index)=>new Date(today.getTime()-(29-index)*DAY));
    const channelDays={};
    for(const video of videos){const ts=epoch(video.published_at);if(!Number.isFinite(ts))continue;const index=Math.floor((ts-today.getTime())/DAY)+29;if(index<0||index>=30)continue;const key=video.channel_id;if(!channelDays[key])channelDays[key]=Array(30).fill(0);channelDays[key][index]++;}
    const boundByAccount={};
    for(const row of bindings){const channelId=row.data?.channel_id||row.channel_id;for(const edge of row.data?.targets||row.targets||[]){const key=edge.connection_id;if(!key)continue;(boundByAccount[key]||=new Set()).add(channelId);}}
    const mapped=accounts.map(account=>{const bound=[...(boundByAccount[account.key]||[])];const totals=Array(30).fill(0);for(const channelId of bound){const values=channelDays[channelId]||[];values.forEach((count,index)=>totals[index]+=count);}return {account,bound,totals,active:totals.filter(count=>count>0).length};});
    return {days:dates,accountRows:mapped};
  },[accounts,bindings,videos]);
  const label=date=>date.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'});
  const channelOptions=[{value:'',label:'全部绑定频道'},...channels.map(channel=>({value:channel.channel_id,label:channel.channel_name||channel.channel_id}))];
  return <Panel className="batch-panel publish-activity-calendar">
    <header><strong>绑定频道上传活跃度 · 近 30 天</strong><Select aria-label="筛选监控频道" value={filter} options={channelOptions} onChange={event=>{const value=event.target.value;setLocalChannel(value);onSelectChannel?.(value);}}/></header>
    <p className="muted">统计 daemons.videos.published_at（频道源视频发布时间）；颜色表示该账号绑定的频道当天有新视频，不代表 Atelier 发布记录。</p>
    {!accountRows.length?<p className="muted">暂无已登记发布账号。</p>:<div className="activity-account-list">{accountRows.map(({account,bound,totals,active})=>{
      const selectedBound=filter&&bound.includes(filter);const selectedDays=selectedBound?videos.reduce((counts,video)=>{if(video.channel_id!==filter)return counts;const ts=epoch(video.published_at);const index=Math.floor((ts-days[0].getTime())/DAY);if(Number.isFinite(ts)&&index>=0&&index<30)counts[index]++;return counts;},Array(30).fill(0)):[];
      return <article className="activity-account-row" key={account.key} style={{opacity:filter&&!selectedBound?0.4:1}}><div className="activity-account-heading"><strong>{account.name||account.account_id}</strong><span>{account.platform} · {bound.length} 个绑定频道 · {active} 天有更新</span></div><div className="activity-days" role="list" aria-label={`${account.name||account.key}近30天频道上传活跃度`}>{totals.map((count,index)=>{const highlight=selectedDays[index]>0;return <span role="listitem" key={index} title={`${label(days[index])} · ${count} 条${highlight?` · 所选频道 ${selectedDays[index]} 条`:''}`} className={highlight?'selected-day':count>0?'active-day':'empty-day'}/>})}</div></article>;
    })}</div>}
  </Panel>;
}
