import React,{useState} from 'react';
import {Badge,Button,DetailList,EmptyState,FilterBar,Icon,Modal,Panel,Select} from '../ui';

/** Presentation models are supplied by the page; API records and file authorization belong to it. */
function AssetImage({src,alt,children}){
  return src?<img className="asset-media-image" src={src} alt={alt} loading="lazy"/>:<div className="asset-media-empty"><Icon name="image" size={30}/>{children||'暂无预览'}</div>;
}

export function AssetCard({asset,onOpen,onSelect,selected=false}){
  return <article className={`asset-card ${selected?'selected':''}`}><Button variant="plain" className="asset-image" aria-label={`预览${asset.name}`} onClick={()=>onOpen?.(asset)}><AssetImage src={asset.thumbnail} alt={asset.name}/><span className="art-corner">{asset.id}</span></Button><div className="asset-info"><div className="asset-meta"><span>{asset.type}</span><span>{asset.version}</span></div><h3>{asset.name}</h3><p>{asset.description}</p><div className="asset-bottom">{asset.status&&<Badge>{asset.status}</Badge>}{onSelect&&<Button variant="plain" className="asset-select" aria-label={`选择${asset.name}`} aria-pressed={selected} onClick={()=>onSelect(asset)}><Icon name={selected?'check':'plus'} size={17}/></Button>}</div></div></article>;
}

export function AssetPreviewer({asset,onClose}){
  const src=asset?.preview||asset?.thumbnail;
  return <Modal open={!!asset} onClose={onClose} title={asset?.name||'资产预览'}>{asset&&<>{asset.previewType==='audio'&&src?<audio controls src={src} aria-label={asset.name}/>:asset.previewType==='video'&&src?<video controls src={src} aria-label={asset.name} style={{width:'100%'}}/>:<AssetImage src={src} alt={asset.name}/>} {asset.description&&<p>{asset.description}</p>}</>}</Modal>;
}

export function CharacterPanel({asset,details=[]}){
  return <Panel className="character-panel"><div className="character-mini"><AssetImage src={asset.thumbnail} alt={asset.name}/></div><div><div className="eyebrow">CHARACTER PROFILE</div><h3>{asset.name}</h3><p>{asset.description}</p><DetailList items={details}/></div></Panel>;
}

export function ScenePropPanel({asset,details=[]}){
  return <Panel className="scene-panel"><div className="scene-art"><AssetImage src={asset.thumbnail} alt={asset.name}/></div><div className="panel-padding"><Badge>{asset.type}</Badge><h3>{asset.name}</h3><DetailList items={details}/></div></Panel>;
}

export function ReferenceGallery({items=[],onSelect}){
  const [selected,setSelected]=useState(null);
  const active=items.find(item=>item.id===selected)||items[0];
  if(!active)return <EmptyState title="暂无参考图">添加参考素材后会显示在这里。</EmptyState>;
  return <div><div className="reference-main"><AssetImage src={active.src} alt={active.label}/><Badge>{active.label}</Badge></div><div className="reference-thumbs">{items.map(item=><Button variant="plain" key={item.id} aria-pressed={item.id===active.id} className={item.id===active.id?'active':''} onClick={()=>{setSelected(item.id);onSelect?.(item);}}><AssetImage src={item.src} alt={item.label}/><span>{item.label}</span></Button>)}</div></div>;
}

export function VoiceCard({name,description,src,status}){
  return <Panel className="voice-card"><div className="row"><span className="icon-box"><Icon name="user"/></span><div><h3>{name}</h3><p>{description}</p></div>{status&&<Badge>{status}</Badge>}</div>{src?<audio controls preload="none" src={src} aria-label={`${name}试听`}/>:<p className="muted">暂无试听音频</p>}</Panel>;
}

export function AssetPicker({items=[],selected=[],onChange}){
  const [type,setType]=useState('全部');const types=['全部',...new Set(items.map(a=>a.type))];
  const currentType=types.includes(type)?type:'全部';
  const visible=items.filter(a=>currentType==='全部'||a.type===currentType);
  return <div><FilterBar items={types} value={type} onChange={setType}/><div className="picker-list">{visible.map(a=><Button variant="plain" key={a.id} aria-pressed={selected.includes(a.id)} className={selected.includes(a.id)?'selected':''} onClick={()=>onChange(selected.includes(a.id)?selected.filter(id=>id!==a.id):[...selected,a.id])}><span className="picker-thumb"><AssetImage src={a.thumbnail} alt={a.name}/></span><span><b>{a.name}</b><small>{a.id} · {a.type}</small></span><span className="select-box">{selected.includes(a.id)&&<Icon name="check" size={14}/>}</span></Button>)}</div>{!visible.length&&<p className="muted">暂无可选资产</p>}<small className="muted">已选 {selected.length} 项</small></div>;
}

export function VersionCompare({versions=[],currentId,onAdopt}){
  const [leftId,setLeftId]=useState(null);
  const current=versions.find(v=>v.id===currentId);const left=versions.find(v=>v.id===leftId)||versions.find(v=>v.id!==currentId)||current;
  if(!current||!left)return <EmptyState title="暂无可对比版本">选择当前版本后进行比较。</EmptyState>;
  return <div className="version-compare"><div className="compare-grid">{[left,current].map((version,i)=><div key={i}><div className="compare-art"><AssetImage src={version.src} alt={version.label}/><span>{version.label}</span></div><div className="row"><b>{i?'当前版本':'比较版本'}</b></div></div>)}</div><div className="row wrap"><label>比较版本 <Select className="inline" value={left.id} onChange={e=>setLeftId(e.target.value)} options={versions.map(v=>({value:v.id,label:v.label}))}/></label><Button disabled={!onAdopt||left.id===currentId} icon="check" onClick={()=>onAdopt(left.id)}>采用 {left.label}</Button></div></div>;
}
