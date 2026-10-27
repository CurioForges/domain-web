import React from 'react';
import {TimedTextList} from './TimedTextList';

/** One full subtitle track, rendered from VTT cues loaded for the selected media variant. */
export function SubtitleTimeline({track,time=0,onSeek}){
  const cues=track?.cues||[];
  return <div className="subtitle-timeline" aria-label="完整字幕">
    {track?.error?<p role="status" className="muted">字幕无法加载：{track.message||'请检查文件地址和格式。'}</p>:!track?.loaded?<p className="muted">正在加载完整字幕…</p>:!cues.length?<p className="muted">此字幕文件没有可显示的内容。</p>:<TimedTextList key={track.src} items={cues} time={time} mode="range" label="字幕时间轴" actionLabel="定位字幕" onSeek={onSeek}/>}
  </div>;
}
