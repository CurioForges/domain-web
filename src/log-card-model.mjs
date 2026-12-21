import {phaseInfo} from './log-model.mjs';
const extensions='wav|mp3|flac|ogg|m4a|aac|opus|mp4|webm|mov|mkv|png|jpg|jpeg|webp|gif|svg|json|txt|srt|vtt|pdf';
/** Read-only extraction: quoted paths may contain spaces; never rewrites the message. */
export function extractLogFiles(message=''){
  const pattern=new RegExp(`(["'])([^"'\\n]+?\\.(?:${extensions})(?:\\?[^"'\\n]*)?)\\1|((?:https?:\\/\\/|[A-Za-z]:[\\\\/]|\\/|\\.\\.?\\/)[^\\s"'<>，。；（）()]+?\\.(?:${extensions})(?:\\?[^\\s"'<>，。；（）()]*)?)(?=$|[\\s"'<>，。；（）(),;:])`,'gi');
  const found=[];for(const match of message.matchAll(pattern)){const path=match[2]||match[3];if(!found.some(file=>file.path===path)){const ext=path.split('?')[0].split('.').pop().toLowerCase();const type=/^(wav|mp3|flac|ogg|m4a|aac|opus)$/.test(ext)?'audio':/^(mp4|webm|mov|mkv)$/.test(ext)?'video':/^(png|jpg|jpeg|webp|gif|svg)$/.test(ext)?'image':'file';found.push({path,type,name:path.split(/[\\/]/).pop()});}}return found;
}
export function logCardMode(record){return record.ephemeral||record.key||typeof record.frac==='number'?'progress':phaseInfo(record.phase)?'lifecycle':'record';}
/** 展开日志的可见高度 = 展开区顶部到滚动视口底边的剩余空间，最多占满一屏；不再用固定 360px。 */
export function expandedLogChildrenHeight(viewportHeight,viewportBottom,sectionTop){
  if(![viewportHeight,viewportBottom,sectionTop].every(Number.isFinite))return 0;
  return Math.max(0,Math.floor(Math.min(viewportHeight,viewportBottom-sectionTop)));
}
export function elapsedLabel(seconds){
  if(!Number.isFinite(seconds))return '耗时未知';
  const ticks=Math.round(Math.max(0,seconds)*100);
  const hours=Math.floor(ticks/360000),minutes=Math.floor(ticks/6000)%60;
  const remainder=((ticks%6000)/100).toFixed(2);
  if(hours)return `${hours}:${String(minutes).padStart(2,'0')}:${remainder.padStart(5,'0')}`;
  if(minutes)return `${minutes}:${remainder.padStart(5,'0')}`;
  return `${remainder} 秒`;
}
