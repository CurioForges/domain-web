import React from 'react';
import {Badge,Button} from '../ui';
const date=ts=>ts?new Date(ts*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'从未';
/** Channel rows or digest source rows; caller distinguishes kind without rewriting source data. */
export function CollectionSourceCard({source,kind='channel',onToggle,onCollect,busy=false,error=''}){
  const name=source.channel_name||source.name||source.channel_id||source.value;
  return <article className="collection-source-card"><header><strong>{name}</strong><Badge tone={source.enabled?'success':'neutral'}>{source.enabled?'已启用':'已停用'}</Badge></header><p className="muted">{kind==='channel'?(source.platform||'频道'):source.kind} · {source.channel_id||source.value}</p><div className="compound-facts"><span>周期 {source.poll_interval??'—'} 秒</span><span>上次采集 {date(source.last_polled||source.last_collected_at)}</span>{kind==='channel'&&<span>自动建任务 {source.auto_job?'开启':'关闭'}</span>}</div>{error&&<p role="alert" className="error-text">{error}</p>}<footer>{onToggle&&<Button size="small" disabled={busy} onClick={()=>onToggle(source,!source.enabled)}>{source.enabled?'停用':'启用'}</Button>}{onCollect&&<Button size="small" disabled={busy} onClick={()=>onCollect(source)}>立即采集</Button>}</footer></article>;
}
