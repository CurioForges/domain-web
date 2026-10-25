import React,{useEffect,useRef,useState} from 'react';
import {Panel,Button,Badge,FilterBar,DetailList} from '../ui';
import {SyncedMediaPlayer} from './SyncedMediaPlayer';
import {OutputFields} from './TaskDetailsDrawer';
import {TimedTextList} from './TimedTextList';

const duration=value=>{const seconds=Math.max(0,Math.round(Number(value)||0));return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;};
function CopyField({label,value}){
  const [state,setState]=useState('');
  useEffect(()=>setState(''),[value]);
  return <section className="result-copy-field"><header><span>{label}</span>{value&&<Button size="small" variant="ghost" onClick={async()=>{try{await navigator.clipboard.writeText(String(value));setState('已复制');}catch{setState('复制失败，请选择文本复制');}}}>{state||'复制'}</Button>}</header><p>{value||'—'}</p></section>;
}

/** Read-only layout over the unchanged pipeline_summary.outputs + media contract. */
export function TaskResultPanel({job,output=job?.output,media={},onOpenFile}){
  const [preview,setPreview]=useState('video'),[variant,setVariant]=useState('translated');
  const [detail,setDetail]=useState(null);
  const player=useRef(null);
  useEffect(()=>{setPreview('video');setVariant('translated');setDetail(null);},[job?.job_id]);
  const translated=media.translatedVideo,original=media.originalVideo;
  const selected=variant==='original'?(original||translated):(translated||original);
  const isOriginal=selected===original&&!!original;
  const subtitles=isOriginal?media.originalSubtitles||[]:media.translatedSubtitles||[];
  const covers=media.covers||[],files=media.files||[],chapters=output?.generated_chapters||[];
  const detailOptions=[...(chapters.length?[{value:'chapters',label:`章节 · ${chapters.length}`}]:[]),...subtitles.map(track=>({value:track.src,label:track.label||track.lang||'字幕'}))];
  const detailMode=detailOptions.some(item=>item.value===detail)?detail:detailOptions[0]?.value;
  const options=[...(selected?[{value:'video',label:'成片'}]:[]),...covers.map((item,index)=>({value:`cover-${index}`,label:item.label||item.ratio||`封面 ${index+1}`}))];
  const active=options.some(item=>item.value===preview)?preview:options[0]?.value;
  useEffect(()=>{if(active!=="video")player.current?.pause();},[active]);
  const cover=active?.startsWith('cover-')?covers[Number(active.slice(6))]:null;
  const seek=seconds=>{const play=active!=='video';setPreview('video');player.current?.seekTo(seconds,{play});};
  const renderDetails=(subtitleContent,{time=0}={})=><section className="result-chapter-section"><header><FilterBar aria-label="播放详情" items={detailOptions} value={detailMode} onChange={setDetail}/></header>{detailMode==='chapters'?<TimedTextList items={chapters.map(chapter=>({start:Number(chapter.start_second),text:chapter.content||"未命名章节"}))} time={time} endTime={Number(output?.video_duration_sec)||Infinity} label="章节列表" onSeek={selected?seek:undefined}/>:<div className="result-caption-panel">{subtitles.length?subtitleContent:<p className="muted">暂无可用字幕。</p>}</div>}</section>;
  const metadata=[['时长',output?.video_duration_sec!=null?duration(output.video_duration_sec):'—'],['语言',output?.source_lang&&output?.target_lang?`${output.source_lang} → ${output.target_lang}`:output?.target_lang||'—'],['字幕轨',`${subtitles.length} 条${original?' · 含原版':''}`],...(output?.series?[['系列',output.series]]:[])];
  return <Panel className="batch-panel task-result-panel">
    <header><strong>任务产出</strong><div className="row"><code>{job?.job_id?.slice(0,8)||'尚未选择任务'}</code>{job?.status==='succeeded'&&<Badge tone="success">已完成</Badge>}</div></header>
    {output?.fake&&<p className="compound-note">替身引擎测试结果，无真实成片。</p>}
    {output?.error&&<p role="alert" className="error-text">{output.error}</p>}
    <div className="result-workspace">
      <div className="result-media-column">
        <div className="result-preview-toolbar"><FilterBar aria-label="产物预览" items={options} value={active} onChange={setPreview}/>{translated&&original&&active==='video'&&<FilterBar aria-label="视频版本" items={[{value:'translated',label:'译制版'},{value:'original',label:'原版'}]} value={variant} onChange={setVariant}/>}</div>
        <div className="result-preview-stage">
          {selected&&<SyncedMediaPlayer controllerRef={player} waveformTracks={isOriginal?undefined:media.waveformTracks} video={selected} subtitles={subtitles} subtitleMode="list" subtitleSrc={detailMode} renderDetails={renderDetails} onSeek={seek} mediaPreview={cover&&<img className="result-cover-preview" src={cover.src} alt={cover.label||cover.ratio||'任务封面'}/>}/ >}
          {!selected&&cover&&<img className="result-cover-preview" src={cover.src} alt={cover.label||cover.ratio||'任务封面'}/>}
          {!options.length&&<p className="compound-empty">当前没有可访问的视频产物；完成真实管线迁移并生成任务产物后会显示在这里。</p>}
        </div>
        {!selected&&renderDetails(null)}
      </div>
      <div className="result-copy-column">
        <CopyField label="长标题" value={output?.generated_title}/>
        <CopyField label="短标题" value={output?.generated_short_title}/>
        <CopyField label="简介" value={output?.generated_description}/>
        <section className="result-tags"><header><span>标签</span><span>{output?.generated_tags?.length||0} 个</span></header><div>{output?.generated_tags?.length?output.generated_tags.map((tag,index)=><Badge key={`${tag}-${index}`}>{tag}</Badge>):<span className="muted">暂无标签。</span>}</div></section>
        <section className="result-metadata"><DetailList items={metadata}/><div className="result-source"><span>来源</span><p>{output?.youtube_channel||'—'}</p>{output?.youtube_title&&<p>{output.youtube_title}</p>}</div></section>
      </div>
    </div>
    {files.length>0&&<section className="result-file-section"><header><strong>产物文件</strong><span>{files.length} 个</span></header><div className="result-files">{files.map(file=>onOpenFile?<Button key={file.field||file.path} size="small" onClick={()=>onOpenFile(file)}>{file.label||file.name||file.field}</Button>:<a key={file.field||file.path} href={file.src} target="_blank" rel="noreferrer">{file.label||file.name||file.field}</a>)}</div></section>}
    {output&&<details className="result-raw"><summary>原始产出数据</summary><OutputFields value={output}/></details>}
  </Panel>;
}
