import React,{useEffect,useState} from 'react';

export function audioPeaks(buffer,count=360){
  return Array.from({length:count},(_,i)=>{
    const start=Math.floor(i*buffer.length/count),end=Math.floor((i+1)*buffer.length/count);let peak=0;
    for(let c=0;c<buffer.numberOfChannels;c++){const data=buffer.getChannelData(c);const stride=Math.max(1,Math.floor((end-start)/256));for(let j=start;j<end;j+=stride)peak=Math.max(peak,Math.abs(data[j]));}
    return peak;
  });
}
const clock=value=>{const n=Math.max(0,Math.floor(value||0));return `${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;};
/** Read-only waveform decoding; seeking is delegated to the existing player clock. */
export function AudioTimeline({tracks=[],time=0,duration=0,onSeek}){
  const [waves,setWaves]=useState([]);
  const signature=JSON.stringify(tracks.map(({src,label,peaks,duration})=>({src,label,peaks,duration})));
  useEffect(()=>{
    const abort=new AbortController();setWaves([]);
    const sources=JSON.parse(signature);
    sources.forEach(async(track,index)=>{try{
      if(Array.isArray(track.peaks)){
        const peaks=Array.from({length:360},(_,i)=>{
          const start=Math.floor(i*track.peaks.length/360),end=Math.max(start+1,Math.floor((i+1)*track.peaks.length/360));
          return Math.max(0,...track.peaks.slice(start,end));
        });
        setWaves(current=>{const next=[...current];next[index]={peaks,duration:track.duration};return next;});return;
      }
      const response=await fetch(track.src,{signal:abort.signal});if(!response.ok)throw new Error(`HTTP ${response.status}`);
      const bytes=await response.arrayBuffer();if(abort.signal.aborted)return;
      const buffer=await new OfflineAudioContext(1,1,44100).decodeAudioData(bytes);
      if(!abort.signal.aborted)setWaves(current=>{const next=[...current];next[index]={peaks:audioPeaks(buffer),duration:buffer.duration};return next;});
    }catch{if(!abort.signal.aborted)setWaves(current=>{const next=[...current];next[index]={error:true};return next;});}});
    return()=>abort.abort();
  },[signature]);
  if(!tracks.length)return null;
  const total=duration>0?duration:Math.max(0,...waves.map(w=>w?.duration||0));
  const position=total?Math.min(1,Math.max(0,time/total)):0;
  const seek=event=>{if(!total||!onSeek)return;const rect=event.currentTarget.getBoundingClientRect();onSeek(Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width))*total);};
  return <section className="audio-timeline" aria-label="音频时间轴">
    <header><div>{tracks.map((track,index)=><span className={`audio-timeline-label tone-${index%2}`} key={`${track.src}-${index}`}>{track.label||'音频'}{waves[index]?.error?' · 波形不可用':!waves[index]?' · 解析中':''}</span>)}</div><time>{clock(time)} / {clock(total)}</time></header>
    <div className="audio-timeline-track" role="slider" tabIndex={0} aria-label="音频播放位置" aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(total,time)} aria-valuetext={`${clock(time)} / ${clock(total)}`} aria-disabled={!total||!onSeek}
      onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);seek(event);}}
      onPointerMove={event=>{if(event.buttons===1)seek(event);}}
      onKeyDown={event=>{const value=event.key==='Home'?0:event.key==='End'?total:event.key==='ArrowRight'?Math.min(total,time+5):event.key==='ArrowLeft'?Math.max(0,time-5):null;if(value!==null){event.preventDefault();onSeek?.(value);}}}>
      <svg viewBox="0 0 360 48" preserveAspectRatio="none" aria-hidden="true">{tracks.map((track,index)=>{const wave=waves[index];return wave?.peaks&&<path className={`tone-${index%2}`} key={`${track.src}-${index}`} d={`M0 47 ${wave.peaks.map((peak,i)=>`L${i} ${47-peak*44}`).join(' ')} L359 47 Z`}/>;})}</svg>
      <div className="audio-timeline-playhead" style={{left:`${position*100}%`}}/>
    </div>
  </section>;
}
