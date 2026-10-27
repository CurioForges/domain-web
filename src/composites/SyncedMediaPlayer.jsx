import React,{useEffect,useImperativeHandle,useRef,useState} from 'react';
import {Select,Button} from '../ui';
import {AudioTimeline} from './AudioTimeline';
import {SubtitleTimeline} from './SubtitleTimeline';

function parseVttTime(value){
  const parts=value.trim().replace(',','.').split(':');
  if(parts.length<2||parts.length>3)return NaN;
  const seconds=Number(parts.pop());
  const minutes=Number(parts.pop());
  const hours=parts.length?Number(parts.pop()):0;
  return Number.isFinite(hours)&&Number.isFinite(minutes)&&Number.isFinite(seconds)?hours*3600+minutes*60+seconds:NaN;
}

function parseVtt(source){
  return source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split(/\n{2,}/).flatMap(block=>{
    const lines=block.split('\n');
    if(!lines.length||/^(WEBVTT|NOTE|STYLE|REGION)(\s|$)/.test(lines[0]))return [];
    const timeIndex=lines.findIndex(line=>line.includes('-->'));
    if(timeIndex<0)return [];
    const [startText,endText]=lines[timeIndex].split('-->');
    const start=parseVttTime(startText),end=parseVttTime(endText.trim().split(/\s+/)[0]);
    const text=lines.slice(timeIndex+1).join('\n').trim();
    return Number.isFinite(start)&&Number.isFinite(end)&&text?[{start,end,text}]:[];
  });
}

/** One clock (video when present) drives selected external audio. Caller supplies authorized URLs. */
export function SyncedMediaPlayer({video,audioTracks=[],subtitles=[],controllerRef,renderDetails,subtitleMode='current',subtitleSrc,mediaPreview,onSeek,waveformTracks}){
  const videoRef=useRef(null),audioRef=useRef(null),[trackId,setTrackId]=useState(''),[error,setError]=useState('');
  const [captions,setCaptions]=useState([]);
  const [subtitleData,setSubtitleData]=useState({}),[time,setTime]=useState(0),[mediaDuration,setMediaDuration]=useState(0);
  const audio=audioTracks.find(track=>track.id===trackId)||audioTracks[0];
  const external=!!video?.src&&!!audio?.src;
  const sync=()=>{const v=videoRef.current,a=audioRef.current;if(!v||!a)return;if(Math.abs(a.currentTime-v.currentTime)>.15)a.currentTime=v.currentTime;a.playbackRate=v.playbackRate;};
  const play=async()=>{sync();try{await audioRef.current?.play();sync();}catch(e){setError(`音轨无法播放：${e.message}`);videoRef.current?.pause();}};
  const update=()=>{sync();const current=(videoRef.current||audioRef.current)?.currentTime||0;setTime(current);if(subtitleMode==='current')setCaptions(Array.from(videoRef.current?.textTracks||[],track=>Array.from(track.cues||[]).filter(cue=>cue.startTime<=current&&current<cue.endTime).map(cue=>cue.text).join('\n')));};
  const seekTo=(seconds,{play=false}={})=>{const v=videoRef.current||audioRef.current;if(v&&Number.isFinite(seconds)&&seconds>=0){v.currentTime=Number.isFinite(v.duration)?Math.min(seconds,v.duration):seconds;update();if(play)v.play().catch(error=>setError(`无法开始播放：${error.message}`));}};
  useImperativeHandle(controllerRef,()=>({seekTo,pause(){videoRef.current?.pause();audioRef.current?.pause();}}));
  const selectedSubtitle=subtitleMode==='list'?(subtitles.find(track=>track.src===subtitleSrc)||subtitles[0]):null;
  const subtitleKey=selectedSubtitle?JSON.stringify([video?.src||'',selectedSubtitle.src]):'';
  const selectedSubtitleData=subtitleKey?subtitleData[subtitleKey]:undefined;
  useEffect(()=>{
    setCaptions([]);setTime(0);setMediaDuration(0);
    Array.from(videoRef.current?.textTracks||[]).forEach((track,index)=>{if(index>0)track.mode='hidden';});
  },[video?.src,subtitles.map(track=>track.src).join('|')]);
  useEffect(()=>{setError('');if(videoRef.current){sync();if(!videoRef.current.paused)play();}},[audio?.src,video?.src]);
  useEffect(()=>()=>{videoRef.current?.pause();audioRef.current?.pause();},[]);
  useEffect(()=>{if(subtitleMode!=='list')return;const selected=Math.max(0,subtitles.findIndex(track=>track.src===subtitleSrc));Array.from(videoRef.current?.textTracks||[]).forEach((track,index)=>{track.mode=index===selected?'showing':'hidden';});},[subtitleSrc,subtitleMode,video?.src,subtitles.map(track=>track.src).join('|')]);
  useEffect(()=>{
    if(!selectedSubtitle||!subtitleKey||selectedSubtitleData?.loaded&&!selectedSubtitleData.error)return;
    const controller=new AbortController();
    setSubtitleData(value=>({...value,[subtitleKey]:{loading:true}}));
    fetch(selectedSubtitle.src,{signal:controller.signal})
      .then(response=>{if(!response.ok)throw new Error(`HTTP ${response.status}`);return response.text();})
      .then(source=>{if(!controller.signal.aborted)setSubtitleData(value=>({...value,[subtitleKey]:{loaded:true,cues:parseVtt(source)}}));})
      .catch(reason=>{if(!controller.signal.aborted)setSubtitleData(value=>({...value,[subtitleKey]:{loaded:true,error:true,message:reason.message}}));});
    return ()=>controller.abort();
  },[selectedSubtitle?.src,subtitleKey]);
  const subtitleContent=subtitleMode==='list'?<SubtitleTimeline track={selectedSubtitle?{...selectedSubtitle,...selectedSubtitleData}:undefined} time={time} onSeek={onSeek||seekTo}/>:<div className="synced-subtitles" aria-label="当前字幕">{subtitles.map((track,index)=><div key={track.src}><span>{track.label||track.lang||`字幕 ${index+1}`}</span><p>{captions[index]||'当前无字幕'}</p></div>)}</div>;
  if(!video?.src&&!audio?.src)return <div className="compound-empty">暂无可播放媒体。产物需提供可访问的视频或音频地址。</div>;
  return <div className="synced-media-player">{video?.src&&<video hidden={!!mediaPreview} key={video.src} src={video.src} ref={videoRef} controls muted={external} preload="metadata" poster={video.poster} onPlay={external?play:undefined} onPause={()=>audioRef.current?.pause()} onLoadedMetadata={event=>setMediaDuration(event.currentTarget.duration)} onTimeUpdate={update} onSeeking={sync} onRateChange={sync} onEnded={()=>audioRef.current?.pause()} onError={()=>{audioRef.current?.pause();setError('视频无法加载或格式不受支持。');}}>{subtitles.map((track,index)=><track key={track.src} kind="subtitles" src={track.src} srcLang={track.lang} label={track.label} default={index===0}/>)}</video>}{mediaPreview}{audio?.src&&<><audio key={audio.src} ref={audioRef} controls={!external} onTimeUpdate={!video?.src?update:undefined} onLoadedMetadata={!video?.src?event=>setMediaDuration(event.currentTarget.duration):undefined} preload="metadata" src={audio.src} aria-label={audio.label||'音轨'} onError={()=>{videoRef.current?.pause();setError('音轨无法加载或格式不受支持。');}}/></>}{audioTracks.length>1&&<Select aria-label="同步播放器音轨" value={audio?.id} options={audioTracks.map(track=>({value:track.id,label:track.label||track.id}))} onChange={event=>setTrackId(event.target.value)}/>}<AudioTimeline tracks={waveformTracks|| (audioTracks.length?audioTracks:video?.src?[{src:video.src,label:'成片音频'}]:[])} time={time} duration={mediaDuration} onSeek={onSeek||seekTo}/>{renderDetails?renderDetails(subtitleContent,{time}):subtitleContent}<p className="muted">{external?'视频为主时钟，音轨随播放、暂停和跳转同步。':video?.src?'播放视频原声。':'音频预览。'}{subtitles.length>0&&' 字幕可在视频控件中切换。'}</p>{error&&<p role="alert" className="error-text">{error}</p>}</div>;
}
