import React from 'react';
import {Panel,Badge,Button} from '../ui';

const stateLabel={queued:'等待打开浏览器',running:'等待手动登录',done:'会话已保存',failed:'登录失败',cancelled:'已取消',interrupted:'登录中断'};

/** Start a publishers-domain browser login and show the domain-reported session state. */
export function LoginSessionPanel({task,accounts=[],onLogin,busy=false,error=''}){
  return <Panel className="batch-panel login-session-panel">
    <header><strong>账号登录</strong>{task&&<Badge tone={task.status==='done'?'success':task.status==='failed'?'danger':'neutral'}>{stateLabel[task.status]||task.status||'状态未知'}</Badge>}</header>
    {task?<>
      <p>{task.message||'发布域已启动浏览器，请在浏览器中手动完成登录。'}</p>
      <p className="muted">{task.account_name||task.account_key||task.platform||'登录会话'}{task.stage?` · ${task.stage}`:''}</p>
      {task.detected?.name&&<p>识别账号：{task.detected.name}{task.detected.account_id?` · ${task.detected.account_id}`:''}</p>}
      {task.status==='running'&&<p className="compound-note">完成登录后，发布域会保存会话并更新账号状态。此处显示域上报的状态，不读取浏览器画面。</p>}
    </>:<p className="muted">选择账号后，发布域会打开浏览器供你手动登录；登录数据由发布域保存。</p>}
    {accounts.length>0&&<div className="login-account-list">{accounts.map(account=><div className="login-account-row" key={account.key}>
      <div><strong>{account.name||account.account_id||account.key}</strong><small>{account.platform} · {account.key}</small></div>
      <Button size="small" disabled={busy||!onLogin} onClick={()=>onLogin(account)}>{account.status?.logged_in===true?'重新登录':'在浏览器中登录'}</Button>
    </div>)}</div>}
    {error&&<p role="alert" className="error-text">{error}</p>}
  </Panel>;
}
