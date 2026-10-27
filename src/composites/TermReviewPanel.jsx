import React,{useMemo,useState} from 'react';
import {Panel,Input,Select,Button,Badge} from '../ui';

const rowValue=row=>{
  const data=row?.data&&typeof row.data==='object'?row.data:row||{};
  return {...data,id:row?.id||row?.record_id||data.id};
};

/** Reusable glossary list for reviewing discovered candidates and managing curated terms. */
export function TermReviewPanel({terms=[],loading=false,busy=false,error='',readOnlyReason='',title='术语审核',defaultStatus='pending',onSetStatus,onEdit,onRemove,onClearCandidates}){
  const [query,setQuery]=useState('');
  const [status,setStatus]=useState(defaultStatus);
  const [domain,setDomain]=useState('');
  const normalized=useMemo(()=>terms.map(rowValue),[terms]);
  const domains=useMemo(()=>[...new Set(normalized.flatMap(row=>Array.isArray(row.domains)?row.domains:[]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN')),[normalized]);
  const rows=useMemo(()=>normalized.filter(row=>{
    const matchesStatus=!status||row.status===status;
    const rowDomains=Array.isArray(row.domains)?row.domains:[];
    const matchesDomain=!domain||(domain==='__general__'?!rowDomains.length:rowDomains.includes(domain));
    const searchable=[row.term,row.translation,row.gloss,row.context,...(row.aliases||[]),...rowDomains].join(' ').toLowerCase();
    return matchesStatus&&matchesDomain&&(!query||searchable.includes(query.toLowerCase()));
  }),[normalized,status,domain,query]);
  const pending=normalized.filter(row=>row.status==='pending').length;
  const active=normalized.filter(row=>row.status==='active').length;

  return <Panel className="batch-panel term-review-panel">
    <header className="term-review-heading">
      <strong>{title}</strong>
      <div className="row wrap term-review-summary">
        <Badge tone="neutral">{normalized.length} 条词条</Badge>
        <Badge tone="success">{active} 条生效</Badge>
        <Badge tone={pending?'warning':'neutral'}>{pending} 条候选</Badge>
        {onClearCandidates&&pending>0&&<Button size="small" variant="ghost" disabled={loading||busy} onClick={onClearCandidates}>清理候选词</Button>}
      </div>
    </header>
    <div className="term-review-filters">
      <Input aria-label="搜索术语" placeholder="搜索源词、译名、别名或说明" value={query} onChange={event=>setQuery(event.target.value)}/>
      <Select aria-label="按领域筛选术语" value={domain} options={[{value:'',label:'全部领域'},{value:'__general__',label:'通用词'},...domains.map(value=>({value,label:value}))]} onChange={event=>setDomain(event.target.value)}/>
      <Select aria-label="术语状态" value={status} options={[{value:'',label:'全部状态'},{value:'active',label:'已生效'},{value:'pending',label:'候选词'}]} onChange={event=>setStatus(event.target.value)}/>
    </div>
    {error&&<p role="status" className="muted">术语数据读取失败：{error}</p>}
    {readOnlyReason&&<p className="compound-note">{readOnlyReason}</p>}
    {loading?<p className="muted" role="status">正在读取术语表…</p>:rows.length?<div className="term-review-list">{rows.map(row=><article className="term-review-row" key={row.id||`${row.term}-${row.translation}`}>
      <header>
        <div className="term-review-pair"><strong>{row.term}</strong><span className="term-arrow" aria-hidden="true">→</span><strong>{row.translation}</strong></div>
        <Badge tone={row.status==='active'?'success':'warning'}>{row.status==='active'?'已生效':'候选词'}</Badge>
      </header>
      {row.gloss&&<p className="term-row-gloss">{row.gloss}</p>}
      <div className="term-metadata">
        {(row.aliases||[]).map(alias=><span className="term-chip" key={`alias-${alias}`}>别名 · {alias}</span>)}
        {row.domains?.length>0?row.domains.map(value=><span className="term-chip" key={`domain-${value}`}>领域 · {value}</span>):<span className="term-chip">通用词</span>}
      </div>
      {(row.context||row.origin)&&<details><summary>发现来源</summary>{row.context&&<p>{row.context}</p>}{row.origin&&<dl>{Object.entries(row.origin).filter(([,value])=>value!==''&&value!=null).map(([key,value])=><React.Fragment key={key}><dt>{key}</dt><dd>{String(value)}</dd></React.Fragment>)}</dl>}</details>}
      <footer className="term-actions">
        {row.source&&<span>{row.source==='discovered'?'管线发现':'人工维护'}</span>}
        {onEdit&&<Button size="small" disabled={loading||busy} onClick={()=>onEdit(row)}>编辑</Button>}
        {row.status==='pending'&&onSetStatus&&<Button size="small" disabled={loading||busy} onClick={()=>onSetStatus(row,'active')}>设为生效</Button>}
        {row.status==='active'&&onSetStatus&&<Button size="small" disabled={loading||busy} onClick={()=>onSetStatus(row,'pending')}>移为候选</Button>}
        {onRemove&&<Button size="small" variant="ghost" disabled={loading||busy} onClick={()=>onRemove(row)}>删除</Button>}
      </footer>
    </article>)}</div>:<p className="muted">{error?'当前无法显示术语。':status==='pending'?'暂无符合条件的候选词。':'没有符合筛选条件的词条。'}</p>}
  </Panel>;
}
