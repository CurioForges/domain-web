import {AtelierShell,RuntimeNavigation} from '../../shell/AtelierShell';
import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Icon,Button,Badge,Panel,Input,Select,Checkbox,DetailList} from '../../library';
import '../../handlers.css';
import HandlerCaller from '../../HandlerCaller';

export default function HandlersPage(){
  const [theme,setTheme]=useState(()=>localStorage.getItem('atelier-theme')||'light');
  const [rows,setRows]=useState([]),[query,setQuery]=useState(''),[domain,setDomain]=useState(''),[selected,setSelected]=useState('');
  const [inactive,setInactive]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[updated,setUpdated]=useState(null);
  const request=useRef({controller:null,revision:0});
  useEffect(()=>{document.title='Atelier — 已注册处理器';document.documentElement.dataset.theme=theme;localStorage.setItem('atelier-theme',theme);},[theme]);
  const refresh=useCallback(async()=>{
    request.current.controller?.abort();
    const controller=new AbortController(),revision=++request.current.revision;
    request.current.controller=controller;setLoading(true);
    try{
      const response=await fetch(`/api/handlers?include_inactive=${inactive}`,{signal:controller.signal});
      const data=await response.json();if(!response.ok)throw new Error(data.error||`HTTP ${response.status}`);
      if(revision!==request.current.revision)return;
      setRows(data.handlers);setUpdated(data.queried_at);setError('');
    }catch(e){if(e.name!=='AbortError'&&revision===request.current.revision)setError(e.message);}
    finally{if(revision===request.current.revision)setLoading(false);}
  },[inactive]);
  useEffect(()=>{refresh();const timer=setInterval(refresh,5000);return()=>{clearInterval(timer);request.current.controller?.abort();};},[refresh]);
  const domains=useMemo(()=>[...new Set(rows.map(r=>r.domain))].sort(),[rows]);
  const filtered=useMemo(()=>rows.filter(r=>(!domain||r.domain===domain)&&[r.target,r.domain,r.handler,r.description,r.status].join(' ').toLowerCase().includes(query.toLowerCase())).sort((a,b)=>a.target.localeCompare(b.target)),[rows,query,domain]);
  const detail=rows.find(r=>r.target===selected)||(selected?null:filtered[0]);
  return <AtelierShell workspace="运行观察" navigation={<RuntimeNavigation active="handlers"/>} header={<div className="topbar"><div className="breadcrumb">运行观察 <Icon name="chevron" size={13}/><strong>处理器注册表</strong></div><div className="top-actions"><Badge tone={error?'danger':'success'}>{error?'更新失败':'内核注册表'}</Badge><Button size="icon" aria-label="切换处理器页主题" onClick={()=>setTheme(theme==='light'?'dark':'light')}><Icon name={theme==='light'?'moon':'sun'}/></Button></div></div>}>
    <header className="logs-title"><div><div className="eyebrow">OBSERVABILITY / REGISTRY</div><h1>已注册处理器</h1><p>查看各域暴露的消息入口与内核传回的处理器介绍。</p></div><Button onClick={refresh} disabled={loading}>{loading?'正在更新…':'刷新列表'}</Button></header>
    <div className="handler-summary"><span><strong>{rows.length}</strong> 个处理器</span><span><strong>{domains.length}</strong> 个来源域（含内核内置域）</span><span><strong>{rows.filter(r=>r.description?.trim()).length}</strong> 项有介绍</span><span>每 5 秒刷新 · {updated?new Date(updated).toLocaleTimeString('zh-CN',{hour12:false}):'等待首次读取'}</span></div>
    {error&&<div role="alert" className="log-errors">注册表读取失败：{error}。{updated?'下方保留上次成功读取的快照。':'尚未取得注册数据。'}</div>}
    <Panel className="handler-filters"><label>搜索处理器<Input aria-label="搜索处理器" placeholder="路由、名称或介绍…" value={query} onChange={e=>setQuery(e.target.value)}/></label><label>来源域<Select aria-label="来源域" value={domain} onChange={e=>setDomain(e.target.value)} options={[{value:'',label:'全部来源域'},...domains.map(d=>({value:d,label:d}))]}/></label><Checkbox checked={inactive} onChange={e=>setInactive(e.target.checked)} label="包括离线域的注册记录"/></Panel>
    <div className="handler-workspace"><Panel className="handler-list"><div className="handler-list-title">处理器列表 <span>{filtered.length} / {rows.length}</span></div><div className="handler-rows" aria-label="处理器列表">{filtered.map(row=><button className={`handler-row ${detail?.target===row.target?'selected':''}`} key={row.target} onClick={()=>setSelected(row.target)} aria-pressed={detail?.target===row.target}><div className="row"><Badge>{row.domain}</Badge><Badge tone={row.status==='active'?'success':'warning'}>{row.status==='active'?'在线':row.status}</Badge></div><strong>{row.target}</strong><p>{row.description?.trim()||'未提供处理器介绍'}</p></button>)}{!filtered.length&&<div className="handler-empty">{loading?'正在读取内核注册表…':rows.length?'没有匹配的处理器，请调整搜索或来源域。':'当前没有已注册处理器。'}</div>}</div></Panel>
    <Panel className="handler-detail" aria-label="处理器详情">{detail?<><div className="eyebrow">HANDLER DETAILS</div><h2>{detail.handler}</h2><code className="handler-target">{detail.target}</code><DetailList items={[["来源域",detail.domain],["状态",detail.status],["数据来源","kernel.registry / QueryHandlers"]]}/><h3>处理器介绍</h3><pre className="handler-description">{detail.description?.trim()?detail.description:'该处理器未随注册信息提供介绍。'}</pre><details><summary>查看注册原始数据</summary><pre className="handler-raw">{JSON.stringify(detail,null,2)}</pre></details><HandlerCaller target={detail.target}/></>:<div className="handler-empty">{selected?'该处理器已不在当前注册表中，请选择其他处理器。':'选择处理器查看详细信息。'}</div>}</Panel></div>
  </AtelierShell>;
}
