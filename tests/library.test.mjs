import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';

test('public library renders supplied asset data without showcase fixtures',async()=>{
  const result=await build({entryPoints:[fileURLToPath(new URL('../src/library.js',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom'],loader:{'.css':'empty'}});
  const module={exports:{}};
  new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
  const UI=module.exports;
  const render=(Component,props)=>renderToStaticMarkup(React.createElement(Component,props));
  const primitives=UI.componentCatalog.flatMap(([, ,names])=>names);
  assert.equal(primitives.length,36);assert.equal(new Set(primitives).size,36);
  assert.equal(UI.assetCatalog.length,8);
  for(const name of [...primitives,...UI.assetCatalog,'Icon','AtelierShell','AtelierSidebar','AtelierBrand','WebConnectionStatus','RuntimeNavigation','MaintenanceObservations','MediaAssetLibrary','MediaAssetDetail'])assert.equal(typeof UI[name],'function',name);
  const noop=()=>{};
  const props={
    AppShell:{children:'正文'},SidebarNav:{items:[{id:'home',label:'工作台'}],active:'home',onChange:noop},PageHeader:{title:'业务页'},Panel:{children:'内容'},Toolbar:{children:'操作'},SplitPane:{children:'内容'},
    Button:{children:'业务操作',className:'custom'},Input:{value:'真实输入',readOnly:true},Textarea:{value:'文本',readOnly:true},NumberInput:{value:4,readOnly:true},Select:{options:['中文']},ComboBox:{options:['模型']},Switch:{checked:true,label:'启用',onChange:noop},Checkbox:{label:'选择'},Radio:{label:'单选'},DropdownMenu:{children:'操作',items:[{value:'refresh',label:'刷新'}]},Field:{label:'名称',children:React.createElement(UI.Input)},FileUpload:{label:'选择业务文件',help:'自定义文件说明'},
    DataTable:{columns:[{key:'name',label:'名称'}],rows:[{id:'row',name:'业务数据'}]},ListCard:{title:'列表项'},Badge:{children:'正常'},Metric:{label:'任务数',value:7},Progress:{value:42},Pagination:{page:1,total:2,onChange:noop},DetailList:{items:[['字段','数值']]},Thumbnail:{label:'缩略图'},
    Modal:{open:false,onClose:noop,title:'业务弹窗'},Drawer:{open:false,onClose:noop,title:'业务抽屉'},ConfirmDialog:{open:false,onClose:noop,onConfirm:noop,title:'确认业务操作'},Toast:{message:'操作结果',onClose:noop},Tooltip:{text:'说明',children:'内容'},EmptyState:{title:'空态'},LoadingState:{},
    Tabs:{items:['一','二'],value:'一',onChange:noop},FilterBar:{items:['全部'],value:'全部',onChange:noop},Accordion:{title:'展开说明',children:'正文'},
  };
  for(const name of primitives)assert.ok(render(UI[name],props[name]).length>0,name);
  assert.ok(render(UI.Button,props.Button).includes('btn secondary  custom'));
  const upload=render(UI.FileUpload,props.FileUpload);
  assert.ok(upload.includes('自定义文件说明'));assert.ok(!upload.includes('不会上传到服务器'));
  const asset={id:'asset-42',name:'自定义资产',type:'场景',description:'页面传入的真实记录',thumbnail:'/media/42.png',version:'v9'};
  const card=render(UI.AssetCard,{asset});
  assert.ok(card.includes('/media/42.png'));assert.ok(card.includes('自定义资产'));assert.ok(!card.includes('沈青禾'));
  const picker=render(UI.AssetPicker,{items:[asset],selected:['asset-42'],onChange:()=>{}});
  assert.ok(picker.includes('aria-pressed="true"'));assert.ok(picker.includes('asset-42'));
  const voice=render(UI.VoiceCard,{name:'实际声线',src:'/media/voice.wav'});
  assert.ok(voice.includes('/media/voice.wav'));assert.ok(!voice.includes('sample-tone.wav'));
  assert.ok(render(UI.VoiceCard,{name:'无音频'}).includes('暂无试听音频'));
  assert.ok(render(UI.ReferenceGallery,{items:[]}).includes('暂无参考图'));
  const gallery=render(UI.ReferenceGallery,{items:[{id:'ref-1',label:'实际参考',src:'/media/reference.png'}]});
  assert.ok(gallery.includes('/media/reference.png'));
  const shell=render(UI.AtelierShell,{navigation:React.createElement('nav',null,'业务导航')});
  for(const text of ['CREATIVE SYSTEM','一套语言，多种创作。','业务导航','Web 域连接中'])assert.ok(shell.includes(text),text);
  assert.ok(!result.outputFiles[0].text.includes('CHR-001'));
  const assembly=render(UI.DomainAssemblyPanel,{snapshot:{domains:[
    {domain_id:'engines',is_process:true,status:'active',ready:true,runtime:'Python',routes:['engines.ocr']},
    {domain_id:'task',is_process:true,status:'active',ready:false,runtime:'Python',routes:[]},
    {domain_id:'web_ui',is_process:false,status:'active',ready:true,routes:[]},
  ],total_events:123,invalid_count:2},error:'连接暂时中断'});
  for(const text of ['域装配','2 / 2 个进程域在线','engines','1 个路由','123','2','保留上次快照'])assert.ok(assembly.includes(text),text);
  assert.ok(!assembly.includes('<b>web_ui</b>'));
  assert.ok(render(UI.DomainAssemblyPanel,{}).includes('正在读取内核状态'));
});
