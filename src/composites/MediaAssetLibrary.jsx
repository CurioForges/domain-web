import React,{useMemo,useState} from 'react';
import {Badge,Button,Checkbox,EmptyState,FilterBar,Input,Panel} from '../ui';

const plain=value=>Array.isArray(value)?value.map(plain).join('、'):value&&typeof value==='object'?JSON.stringify(value):String(value??'');
const fileSize=value=>{const bytes=Number(value)||0;if(bytes<1024)return `${bytes} B`;if(bytes<1024**2)return `${(bytes/1024).toFixed(1)} KB`;if(bytes<1024**3)return `${(bytes/1024**2).toFixed(1)} MB`;return `${(bytes/1024**3).toFixed(1)} GB`;};
const shortId=value=>value&&value.length>24?`${value.slice(0,10)}…${value.slice(-8)}`:value||'—';

/** Read-only view over media.kinds and media.list output. File URLs and mutations belong to the Web/domain contract. */
export function MediaAssetLibrary({kinds=[],assets=[],loading=false,error='',onRefresh,onSelect}){
  const [kind,setKind]=useState('all'),[query,setQuery]=useState(''),[showArchived,setShowArchived]=useState(false),[selectedId,setSelectedId]=useState('');
  const kindMap=useMemo(()=>Object.fromEntries(kinds.map(item=>[item.kind,item])),[kinds]);
  const visible=useMemo(()=>{const q=query.trim().toLocaleLowerCase();return assets.filter(hit=>{const asset=hit.asset||hit;const descriptor=kindMap[hit.kind||asset.kind];if(kind!=='all'&&(hit.kind||asset.kind)!==kind)return false;if(!showArchived&&asset.status==='archived')return false;if(!q)return true;return [asset.name,asset.description,asset.asset_id,...(asset.tags||[]),...Object.keys(descriptor?.fields||{}).map(key=>asset[key])].some(value=>plain(value).toLocaleLowerCase().includes(q));});},[assets,kind,kindMap,query,showArchived]);
  const selected=visible.find(hit=>(hit.asset||hit).asset_id===selectedId)||visible[0];
  const selectedAsset=selected?.asset||selected;
  const kindOptions=[{value:'all',label:<>全部 <small>{assets.length}</small></>},...kinds.map(item=>({value:item.kind,label:<>{item.label} <small>{assets.filter(hit=>(hit.kind||(hit.asset||hit).kind)===item.kind).length}</small></>}))];
  const choose=hit=>{const asset=hit.asset||hit;setSelectedId(asset.asset_id);onSelect?.(asset);};
  return <Panel className="batch-panel media-asset-library">
    <header><div><strong>媒体资产库</strong><span className="muted">media.kinds / media.list · 只读浏览</span></div><Button size="small" disabled={loading} onClick={onRefresh}>{loading?'读取中…':'刷新资产'}</Button></header>
    {error&&<p role="alert" className="error-text">资产目录读取失败：{error}</p>}
    <div className="media-library-toolbar"><FilterBar className="media-kind-tabs" role="group" aria-label="资产类型" items={kindOptions} value={kind} onChange={setKind}/><Input aria-label="搜索资产" placeholder="名称、描述、标签或类型字段" value={query} onChange={event=>setQuery(event.target.value)}/><div className="media-archived-toggle"><Checkbox label="显示已归档" checked={showArchived} onChange={event=>setShowArchived(event.target.checked)}/></div></div>
    <div className="media-library-layout"><div className="media-asset-grid" aria-label="媒体资产列表">{visible.map(hit=>{const asset=hit.asset||hit,kindSpec=kindMap[hit.kind||asset.kind],files=asset.files||[];return <Button variant="plain" type="button" key={asset.asset_id} className={`media-asset-tile ${selectedAsset?.asset_id===asset.asset_id?'selected':''}`} onClick={()=>choose(hit)}><span className="media-asset-tile-top"><span>{kindSpec?.label||asset.kind}</span><Badge tone={asset.status==='archived'?'warning':'success'}>{asset.status==='archived'?'已归档':'使用中'}</Badge></span><strong>{asset.name}</strong><span className="media-asset-description">{asset.description||'暂无描述'}</span><span className="media-asset-tile-bottom">{asset.tags?.length?asset.tags.slice(0,3).join(' · '):'无标签'}<span>{files.length} 个文件</span></span></Button>;})}{!visible.length&&<div className="media-library-empty"><EmptyState title={assets.length?'没有符合条件的资产':'媒体资产库为空'}>{assets.length?'调整类型、关键词或归档筛选。':'media 域尚未登记资产；类型声明仍来自实际插件目录。'}</EmptyState></div>}</div>
      {selectedAsset&&<MediaAssetDetail asset={selectedAsset} kind={kindMap[selected?.kind||selectedAsset.kind]} />}
    </div>
    <p className="muted media-library-note">资产类型、字段、文件角色和关联均取自 media 域声明。文件目前只展示域返回的元信息；此 Web 域尚未提供库内文件的浏览器预览与上传入口。</p>
  </Panel>;
}

export function MediaAssetDetail({asset,kind}){
  const fields=kind?.fields||{},roles=kind?.file_roles||{},linkRoles=kind?.links||{};
  return <aside className="media-asset-detail" aria-label={`${asset.name}资产详情`}><div className="media-detail-heading"><div><small>{kind?.label||asset.kind} · 资产详情</small><h4>{asset.name}</h4></div><code title={asset.asset_id}>{shortId(asset.asset_id)}</code></div>{asset.description&&<p className="media-detail-description">{asset.description}</p>}
    {Object.keys(fields).length>0&&<section><strong>类型字段</strong><dl>{Object.entries(fields).map(([key,spec])=>[key,spec?.label||key]).filter(([key])=>plain(asset[key]).trim()).map(([key,label])=><React.Fragment key={key}><dt>{label}</dt><dd>{plain(asset[key])}</dd></React.Fragment>)}</dl></section>}
    <section><strong>资产文件（{asset.files?.length||0}）</strong>{asset.files?.length?<div className="media-file-list">{asset.files.map((file,index)=><article key={`${file.sha256}-${index}`}><div><b>{roles[file.role]?.label||file.role}</b><Badge>{file.media}{file.format?` · ${file.format}`:''}</Badge></div><span>{file.width&&file.height?`${file.width} × ${file.height}`:''}{file.duration?` · ${Number(file.duration).toFixed(1)} 秒`:''}{` · ${fileSize(file.size)}`}</span><code title={file.sha256}>SHA-256 {shortId(file.sha256)}</code></article>)}</div>:<p className="muted">此资产没有关联文件。</p>}</section>
    <section><strong>资产关联（{asset.links?.length||0}）</strong>{asset.links?.length?<div className="media-link-list">{asset.links.map((link,index)=><div key={`${link.rel}-${link.asset_id}-${index}`}><span>{linkRoles[link.rel]?.label||link.rel}</span><code>{shortId(link.asset_id)}</code><small>{linkRoles[link.rel]?.target||'目标类型由类型声明决定'}</small></div>)}</div>:<p className="muted">此资产没有关联其他资产。</p>}</section>
    <footer><span>标签</span><div>{asset.tags?.length?asset.tags.map(tag=><Badge key={tag}>{tag}</Badge>):<small className="muted">无</small>}</div><span>来源</span><small>{asset.source?.origin==='job'?'任务提取':'人工登记'}{asset.source?.job_id?` · ${shortId(asset.source.job_id)}`:''}</small></footer>
  </aside>;
}
