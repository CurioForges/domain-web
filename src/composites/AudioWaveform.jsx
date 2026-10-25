import React,{useEffect,useState} from 'react';

/** Actual decoded audio peaks; visualization never starts playback. */
export function AudioWaveform({src}){
  const [peaks,setPeaks]=useState(null);
  useEffect(()=>{
    const abort=new AbortController();let context;
    setPeaks(null);
    (async()=>{
      try{
        const response=await fetch(src,{signal:abort.signal});if(!response.ok)throw new Error('audio unavailable');
        const bytes=await response.arrayBuffer();if(abort.signal.aborted)return;
        context=new OfflineAudioContext(1,1,44100);
        const buffer=await context.decodeAudioData(bytes);if(abort.signal.aborted)return;
        const channel=buffer.getChannelData(0),count=64;
        const values=Array.from({length:count},(_,i)=>{
          const begin=Math.floor(i*channel.length/count),end=Math.floor((i+1)*channel.length/count);let peak=0;
          const stride=Math.max(1,Math.floor((end-begin)/512));
          for(let j=begin;j<end;j+=stride)peak=Math.max(peak,Math.abs(channel[j]));return peak;
        });
        const max=Math.max(...values,.001);setPeaks(values.map(value=>value/max));
      }catch{if(!abort.signal.aborted)setPeaks(null);}
    })();
    return()=>abort.abort();
  },[src]);
  return <div className="log-audio-wave" aria-label={peaks?'音频波形':'音频波形暂不可用'}>{peaks?<svg viewBox="0 0 320 40" preserveAspectRatio="none" role="img" aria-label="实际音频波形">{peaks.map((value,i)=>{const height=Math.max(2,value*34);return <line key={i} x1={i*5+2} x2={i*5+2} y1={(40-height)/2} y2={(40+height)/2}/>;})}</svg>:<span className="log-audio-baseline"/>}</div>;
}
