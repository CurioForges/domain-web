import React,{useEffect,useMemo,useState} from 'react';
import {Panel,Button,Checkbox} from '../ui';

export function readChannelPublishTargets(rows,channelId){const row=rows.find(item=>(item.data?.data?.channel_id||item.data?.channel_id||item.channel_id)===channelId);return row?.data?.data?.targets||row?.data?.targets||row?.targets||[];}
const normalize=items=>items.map(item=>({connection_id:String(item.connection_id||''),visibility:item.visibility||'private',declaration:item.declaration??'ai_generated'})).filter(item=>item.connection_id);

/** Channel-to-publisher bindings with per-edge options preserved on edits. */
export function ChannelPublishBindingMatrix({channels=[],accounts=[],bindings=[],onSave,busy=false,selectedChannel='',onSelectChannel}){
  const [drafts,setDrafts]=useState({});
  useEffect(()=>setDrafts({}),[bindings]);
  const rows=useMemo(()=>channels.map(channel=>({channel,stored:normalize(readChannelPublishTargets(bindings,channel.channel_id)),draft:normalize(drafts[channel.channel_id]||readChannelPublishTargets(bindings,channel.channel_id))})),[channels,bindings,drafts]);
  return <Panel className="batch-panel binding-matrix-panel">
    <header><strong>频道 × 发布账号绑定</strong><span className="muted">scheduler_channel_targets</span></header>
    {!channels.length||!accounts.length?<p className="muted">{!channels.length?'暂无登记频道。':'暂无发布账号，无法建立绑定。'}</p>:<div className="binding-matrix-scroll"><table className="binding-matrix"><thead><tr><th>监控频道</th>{accounts.map(account=><th key={account.key}>{account.name||account.account_id}<small>{account.platform}</small></th>)}<th>操作</th></tr></thead><tbody>{rows.map(({channel,stored,draft})=>{
      const changed=JSON.stringify(stored)!==JSON.stringify(draft);
      return <tr key={channel.channel_id} className={selectedChannel===channel.channel_id?'is-selected':''}>
        <th><Button variant="plain" className="binding-channel-select" onClick={()=>onSelectChannel?.(channel.channel_id)}>{channel.channel_name||channel.channel_id}</Button><small>{channel.channel_id}</small></th>
        {accounts.map(account=>{const edge=draft.find(item=>item.connection_id===account.key);return <td key={account.key}><Checkbox aria-label={`${channel.channel_name||channel.channel_id} 绑定 ${account.name||account.key}`} checked={!!edge} disabled={!onSave||busy} onChange={event=>{const next=event.target.checked?[...draft,{connection_id:account.key,visibility:'private',declaration:'ai_generated'}]:draft.filter(item=>item.connection_id!==account.key);setDrafts(value=>({...value,[channel.channel_id]:next}));}}/></td>;})}
        <td><Button size="small" disabled={!onSave||busy||!changed} onClick={()=>onSave(channel.channel_id,draft)}>保存</Button></td>
      </tr>;
    })}</tbody></table></div>}
    <p className="muted binding-matrix-note">新绑定按域规则使用私密可见与 AI 生成声明；已有绑定的逐账号设置会随编辑保留。保存由 scheduler 域校验并持久化。</p>
  </Panel>;
}
