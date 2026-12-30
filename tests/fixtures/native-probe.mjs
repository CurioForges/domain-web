import {AtelierDomain} from '../../native-client.mjs';
const name='atelier_web_migration_probe';const domain=new AtelierDomain(name);
const contract=(purpose,data)=>({purpose,version:1,messages:[{message_type:'Ephemeral',params_schema:{const:{}},data_schema:{const:{}},result_schema:{const:data},example:{params:{},data:{},result:data}}]});
domain.handler('ping',()=>({ready:true}),contract('Native test endpoint',{ready:true}));
domain.handler('exercise',async()=>{domain.logger.info('Web preview probe progress',{ephemeral:true,key:'web-preview-probe',frac:.4});await domain.facility('telemetry','web_preview_probe_metric',{}, {value:12.5});await domain.facility('notify','WebPreviewProbe',{severity:'warning'},{message:'Web preview probe'});return {ok:true};},contract('Native test progress and events',{ok:true}));
domain.handler('finish',()=>{domain.logger.info('Web preview probe done',{ephemeral:true,key:'web-preview-probe',frac:1,done:true,state:'failed'});return {ok:true};},contract('Native test progress terminal',{ok:true}));
await domain.runAsync();
