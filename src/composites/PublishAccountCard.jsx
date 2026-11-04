import React from 'react';
import {Badge,Button,Icon} from '../ui';
import {publisherLoginState,publisherText} from '../publishers-view.mjs';
import {publishAccountAnchor} from '../publisher-links.mjs';

const loginLabels={valid:'已登录',invalid:'未登录',expired:'登录已过期',unknown:'登录状态未知'};
const checkLabels={idle:'未检查',queued:'等待检查',running:'正在检查',completed:'检查完成',failed:'检查失败'};

function timestamp(value){
  const seconds=Number(value);
  return Number.isFinite(seconds)&&seconds>0
    ?new Date(seconds*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
    :'尚无记录';
}

/** Render the current publishers AccountView contract; credential material is never exposed. */
export function PublishAccountCard({account,onCheck,onLogin,onSession,onDelete,busy=false,error='',highlighted=false}) {
  const lifecycle=publisherText(account.lifecycle_state,'active');
  const login=publisherLoginState(account);
  const check=publisherText(account.check_state,'idle');
  const lifecycleTone=lifecycle==='delete_failed'?'danger':lifecycle==='deleting'?'warning':'neutral';
  const lifecycleLabel=lifecycle==='delete_failed'?'删除失败':lifecycle==='deleting'?'删除中':'账号';
  const loginTone=login==='expired'?'warning':check==='failed'?'danger':login==='valid'?'success':login==='invalid'?'warning':'neutral';
  const loginLabel=login==='expired'?'登录已过期':check==='failed'?'登录态不可用':(loginLabels[login]||login);
  const checkTone=check==='failed'?'danger':check==='running'||check==='queued'?'warning':'neutral';
  // 检查失败只影响“能不能用”，不阻止重新检查/重新登录/删除。
  const unavailable=lifecycle!=='active';

  return <article id={publishAccountAnchor(account.key)} tabIndex={-1} className={`publish-account-card${highlighted?' is-linked':''}`}>
    <header>
      <span className="account-avatar"><Icon name="user" size={22}/></span>
      <div><strong>{publisherText(account.name||account.account_id)}</strong><small>{publisherText(account.platform)} · {publisherText(account.account_id)}</small></div>
      <div className="publish-account-badges"><Badge tone={lifecycleTone}>{lifecycleLabel}</Badge><Badge tone={loginTone}>{loginLabel}</Badge></div>
    </header>
    <dl className="publish-account-facts">
      <div><dt>账号标识</dt><dd>{publisherText(account.key)}</dd></div>
      <div><dt>账号检查</dt><dd><Badge tone={checkTone}>{checkLabels[check]||check}</Badge></dd></div>
      <div><dt>最近检查</dt><dd>{timestamp(account.check_completed_at||account.checked_at)}</dd></div>
      <div><dt>登录有效期</dt><dd>{account.expires_at?timestamp(account.expires_at):'未提供'}</dd></div>
    </dl>
    {account.check_error&&<p role="alert" className="publish-account-error">检查失败：{publisherText(account.check_error)}</p>}
    {account.lifecycle_error&&<p role="alert" className="publish-account-error">删除失败：{publisherText(account.lifecycle_error)}</p>}
    {error&&<p role="alert" className="publish-account-error">{error}</p>}
    <footer>
      {onCheck&&<Button size="small" disabled={busy||unavailable||check==='running'||check==='queued'} onClick={()=>onCheck(account)}>{check==='running'||check==='queued'?'检查处理中':'检查账号'}</Button>}
      {onLogin&&<Button size="small" disabled={busy||unavailable} onClick={()=>onLogin(account)}>打开登录窗口</Button>}
      {onSession&&<Button size="small" disabled={busy||unavailable||login!=='valid'} onClick={()=>onSession(account)}>打开会话</Button>}
      {onDelete&&<Button size="small" variant="danger" disabled={busy||lifecycle==='deleting'} onClick={()=>onDelete(account)}>{lifecycle==='delete_failed'?'重试删除':'删除账号'}</Button>}
    </footer>
  </article>;
}
