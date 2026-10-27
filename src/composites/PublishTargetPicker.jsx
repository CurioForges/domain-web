import React from 'react';
import {Select,Field,Button} from '../ui';
import {AccountSelector} from './AccountSelector';
const visibility=[{value:'private',label:'仅自己可见'},{value:'friends',label:'好友可见'},{value:'public',label:'公开'}];
const declaration=[{value:'ai_generated',label:'AI 生成'},{value:'',label:'无声明'},{value:'fiction',label:'虚构演绎'},{value:'opinion',label:'个人观点'},{value:'repost',label:'转载'},{value:'marketing',label:'营销推广'}];
/** publishers.accounts raw objects; scheduler targets use account.key as connection_id. */
export function PublishTargetPicker({accounts=[],value=[],onChange,disabled=false}){
  const selectedKeys=value.map(edge=>edge.connection_id);
  const selectedPlatforms=new Set(accounts
    .filter(account=>selectedKeys.includes(account.key)&&account.platform)
    .map(account=>account.platform));
  const disabledKeys=accounts
    .filter(account=>!selectedKeys.includes(account.key)&&account.platform&&selectedPlatforms.has(account.platform))
    .map(account=>account.key);
  const change=(key,patch)=>onChange(value.map(edge=>edge.connection_id===key?{...edge,...patch}:edge));
  const changeSelection=keys=>onChange(keys.map(key=>value.find(edge=>edge.connection_id===key)||{
    connection_id:key,
    visibility:'private',
    declaration:'ai_generated',
  }));
  return <div className="publish-target-picker">
    <AccountSelector
      accounts={accounts}
      mode="multiple"
      value={selectedKeys}
      onChange={changeSelection}
      disabled={disabled}
      disabledKeys={disabledKeys}
      ariaLabel="发布目标账号"
      emptyMessage="暂无发布账号，请先登记账号。不会自动创建发布目标。"
      renderSelected={account=>{
        const edge=value.find(item=>item.connection_id===account.key);
        return edge&&<div className="target-options">
          <Field label="可见性"><Select disabled={disabled} value={edge.visibility} options={visibility} onChange={event=>change(account.key,{visibility:event.target.value})}/></Field>
          <Field label="内容声明"><Select disabled={disabled} value={edge.declaration} options={declaration} onChange={event=>change(account.key,{declaration:event.target.value})}/></Field>
        </div>;
      }}
    />
    {disabledKeys.length>0&&<p className="muted">同一发布平台只绑定一个账号；如需更换，请先取消当前账号。</p>}
    {value.filter(edge=>!accounts.some(account=>account.key===edge.connection_id)).map(edge=><p role="alert" className="error-text" key={edge.connection_id}>目标账号已不可用：{edge.connection_id}{!disabled&&<Button variant="plain" type="button" onClick={()=>onChange(value.filter(item=>item!==edge))}>移除</Button>}</p>)}
  </div>;
}
