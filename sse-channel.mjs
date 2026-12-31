import {wireJson} from './json-wire.mjs';
// Best-effort Web streams own no pending event queue. RPC results stay on their request path.
const MAX_FRAME_BYTES=256*1024;
const HEADERS={'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache',Connection:'keep-alive','X-Accel-Buffering':'no'};
export function eventTopics(params){
  if([...params.keys()].some(key=>key!=='topics'))throw Object.assign(new Error('事件流仅支持 topics 参数'),{httpStatus:400});
  const topics=new Set((params.get('topics')||'').split(',').filter(Boolean));
  if([...topics].some(topic=>!['receipt','business','runtime','env'].includes(topic)))throw Object.assign(new Error('不支持的事件订阅'),{httpStatus:400});
  return topics;
}
export class SseChannel {
  constructor(greeting='connected'){this.greeting=greeting;this.clients=new Map();this.heartbeat=null;}
  connect(req,res,topics=null){
    const cleanup=()=>{this.clients.delete(res);res.off('close',cleanup);res.off('error',cleanup);if(!this.clients.size){clearInterval(this.heartbeat);this.heartbeat=null;}};
    this.clients.set(res,{topics,cleanup});res.on('close',cleanup);res.on('error',cleanup);
    res.writeHead(200,HEADERS);
    if(!this.write(res,`: ${this.greeting}\n\n`))return false;
    if(!this.heartbeat){this.heartbeat=setInterval(()=>{for(const client of this.clients.keys())this.write(client,': heartbeat\n\n');},15000);this.heartbeat.unref();}
    return true;
  }
  disconnect(res){const client=this.clients.get(res);client?.cleanup();res.destroy();}
  write(res,frame){
    if(!this.clients.has(res))return false;
    if(res.destroyed||res.writableEnded||(res.writableLength||0)+Buffer.byteLength(frame)>MAX_FRAME_BYTES){this.disconnect(res);return false;}
    // false means the frame was accepted into Node's writable buffer. The
    // byte budget above bounds that buffer; backpressure alone is not failure.
    try{res.write(frame);return true;}catch{}
    this.disconnect(res);return false;
  }
  send(res,type,data){return this.write(res,`${type?`event: ${type}\n`:''}data: ${wireJson(data)}\n\n`);}
  publish(type,data){
    const recipients=[...this.clients].filter(([,client])=>client.topics===null||client.topics.has(type)).map(([res])=>res);
    if(!recipients.length)return 0;
    const frame=`${type?`event: ${type}\n`:''}data: ${wireJson(data)}\n\n`;
    let delivered=0;for(const res of recipients)if(this.write(res,frame))delivered++;
    return delivered;
  }
  close(){for(const [res,client] of [...this.clients]){client.cleanup();res.end();}clearInterval(this.heartbeat);this.heartbeat=null;}
}
