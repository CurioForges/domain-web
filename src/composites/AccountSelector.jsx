import React,{useId} from 'react';
import {Badge} from '../ui';
import {publisherLoginState,publisherText} from '../publishers-view.mjs';
import '../styles/account-selector.css';

const loginLabels={valid:'已登录',invalid:'未登录',unknown:'登录状态未确认'};

/** Shared account picker. Multiple mode returns account keys; single mode returns one key or ''. */
export function AccountSelector({
  accounts=[],
  mode='multiple',
  value,
  onChange,
  disabled=false,
  disabledKeys=[],
  name,
  ariaLabel,
  emptyOption,
  emptyMessage='暂无账号。',
  missingMessage,
  renderSelected,
}){
  const generatedName=useId();
  const selectedKeys=mode==='multiple'&&Array.isArray(value)?value:[];
  const keys=new Set(accounts.map(account=>account.key));
  const disabledKeySet=new Set(disabledKeys);
  const missing=mode==='single'&&value&&!keys.has(value);

  const toggle=(accountKey,checked)=>{
    if(mode==='single'){
      onChange?.(accountKey);
      return;
    }
    onChange?.(checked
      ?[...selectedKeys.filter(key=>key!==accountKey),accountKey]
      :selectedKeys.filter(key=>key!==accountKey));
  };

  const renderAccount=(account)=>{
    const selected=mode==='single'?value===account.key:selectedKeys.includes(account.key);
    const loginState=publisherLoginState(account);
    const inputType=mode==='single'?'radio':'checkbox';
    const accountDisabled=disabled||disabledKeySet.has(account.key);
    return <div className="account-selector-item" key={account.key}>
      <label className={`account-option${selected?' is-selected':''}${accountDisabled?' is-disabled':''}`}>
        <input
          type={inputType}
          name={mode==='single'?(name||generatedName):undefined}
          checked={selected}
          disabled={accountDisabled}
          onChange={event=>toggle(account.key,mode==='single'||event.target.checked)}
        />
        <span className="account-option-copy">
          <strong>{publisherText(account.name||account.account_id,account.key)}</strong>
          <small>{publisherText(account.platform,'平台未知')}{account.account_id?' · '+publisherText(account.account_id):''}</small>
        </span>
        <Badge tone={loginState==='valid'?'success':loginState==='invalid'?'warning':'neutral'}>
          {loginLabels[loginState]}
        </Badge>
      </label>
      {selected&&renderSelected?.(account)}
    </div>;
  };

  return <div className="account-selector" role="group" aria-label={ariaLabel}>
    {emptyOption&&mode==='single'&&<label className={`account-option account-option-empty${!value?' is-selected':''}`}>
      <input type="radio" name={name||generatedName} checked={!value} disabled={disabled} onChange={()=>onChange?.('')}/>
      <span className="account-option-copy">
        <strong>{emptyOption.label||'自动选择'}</strong>
        {emptyOption.description&&<small>{emptyOption.description}</small>}
      </span>
    </label>}
    {accounts.map(renderAccount)}
    {!accounts.length&&<p className="account-selector-empty">{emptyMessage}</p>}
    {missing&&<p className="account-selector-missing" role="alert">{missingMessage||`当前指定的账号不在可用账号列表中。请选择其他账号，或选择“${emptyOption?.label||'自动选择'}”清除选择。`}</p>}
  </div>;
}
