import test from 'node:test';
import assert from 'node:assert/strict';
import {internalPageUrl} from '../src/navigation.mjs';
const paths=new Set(['/','/logs','/dev/components']);
const event={button:0};
const anchor=(href,attrs={})=>({href,hasAttribute:key=>Object.hasOwn(attrs,key),getAttribute:key=>attrs[key]??null});
const check=(href,e=event,attrs={})=>internalPageUrl(e,anchor(href,attrs),'http://localhost:8790/',paths);
test('formal navigation uses one rule in both directions',()=>{
 assert.equal(check('http://localhost:8790/logs').pathname,'/logs');
 assert.equal(internalPageUrl(event,anchor('http://localhost:8790/'),'http://localhost:8790/logs',paths).pathname,'/');
});
test('external, download, new-tab, modified-click and fragment navigation retain browser semantics',()=>{
 for(const [href,e,attrs] of [['https://example.com/logs',event,{}],['/api/job-artifact',event,{}],['/logs',{button:0,ctrlKey:true},{}],['/logs',event,{target:'_blank'}],['/logs',event,{download:''}],['/#chapter',event,{}]])assert.equal(check(href,e,attrs),null);
});
