import React,{useMemo,useState} from 'react';
import {Panel,Input,Select,Button,Badge} from '../ui';

const rowValue=row=>({id:row.id||row.record_id,...(row.data||row)});

/** Shows the video pipeline glossary's real pending/active terms and their provenance. */
export function TermReviewPanel({terms=[],loading=false,busy=false,error='',readOnlyReason='',onSetStatus,onRemove,onClearCandidates}){
  const [query,setQuery]=useState(''),[status,setStatus]=useState('pending');
  const rows=useMemo(()=>terms.map(rowValue).filter(row=>(!status||row.status===status)&&(!query||[row.term,row.translation,row.gloss,row.context,...(row.aliases||[]),...(row.domains||[])].join(' ').toLowerCase().includes(query.toLowerCase()))),[terms,status,query]);
  const pending=terms.filter(row=>(row.data||row).status==='pending').length;
  return <Panel className="batch-panel term-review-panel">
    <header><strong>术语审核</strong><div className="row"><Badge tone={pending?'warning':'neutral'}>{pending} 条候选</Badge>{onClearCandidates&&pending>0&&<Button size="small" disabled={loading||busy} onClick={()=>onClearCandidates()}>清除候选</Button>}</div></header>
    <div className="term-review-filters"><Input aria-label="搜索术语" placeholder="搜索词条、别名或来源" value={query} onChange={event=>setQuery(event.target.value)}/><Select aria-label="术语状态" value={status} options={[{value:'pending',label:'待审核'},{value:'active',label:'已生效'},{value:'',label:'全部状态'}]} onChange={event=>setStatus(event.target.value)}/></div>
    {error&&<p role="status" className="muted">术语数据读取失败：{error}</p>}
    {readOnlyReason&&<p className="compound-note">{readOnlyReason}</p>}
    {loading?<p className="muted">正在读取术语表…</p>:rows.length?<div className="term-review-list">{rows.map(row=><article className="term-review-row" key={row.id||`${row.term}-${row.translation}`}>
      <header><div><strong>{row.term}</strong><span className="term-arrow">→</span><strong>{row.translation}</strong></div><Badge tone={row.status==='active'?'success':'warning'}>{row.status==='active'?'已生效':'待审核'}</Badge></header>
      {row.gloss&&<p>{row.gloss}</p>}{row.aliases?.length>0&&<p className="muted">别名：{row.aliases.join('、')}</p>}{row.domains?.length>0&&<p className="muted">领域：{row.domains.join('、')}</p>}{(!row.domains||row.domains.length===0)&&<p className="muted">通用术语</p>}
      {(row.context||row.origin)&&<details><summary>发现来源</summary>{row.context&&<p>{row.context}</p>}{row.origin&&<dl>{Object.entries(row.origin).filter(([,value])=>value!==''&&value!=null).map(([key,value])=><React.Fragment key={key}><dt>{key}</dt><dd>{String(value)}</dd></React.Fragment>)}</dl>}</details>}
      <footer>{row.source&&<span>{row.source==='discovered'?'管线发现':'人工维护'}</span>}{row.status==='pending'&&onSetStatus&&<Button size="small" disabled={loading||busy} onClick={()=>onSetStatus(row,'active')}>确认生效</Button>}{row.status==='active'&&onSetStatus&&<Button size="small" disabled={loading||busy} onClick={()=>onSetStatus(row,'pending')}>退回候选</Button>}{onRemove&&<Button size="small" variant="ghost" disabled={loading||busy} onClick={()=>onRemove(row)}>删除</Button>}</footer>
    </article>)}</div>:<p className="muted">{error?'当前无法显示术语。':status==='pending'?'暂无待审核候选词。':'没有符合筛选条件的术语。'}</p>}
  </Panel>;
}
