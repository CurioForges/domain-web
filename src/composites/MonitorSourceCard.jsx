import React from 'react';
import { Badge, Button } from '../ui';

/** Source-neutral monitor card. The owning page supplies the labels, facts and available operations. */
export function MonitorSourceCard({
  title,
  sourceType,
  identity,
  status,
  statusTone = 'neutral',
  statusAside,
  facts = [],
  actions = [],
  footerContent,
  expandedContent,
  children,
}) {
  let safeIdentity = '';
  try {
    const parsed = new URL(identity);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') safeIdentity = parsed.href;
  } catch { /* Non-URL identifiers are rendered as plain text. */ }
  return (
    <article className="monitor-source-card">
      <header className="monitor-source-card-heading">
        <div className="monitor-source-card-title">
          <span className="monitor-source-type">{sourceType}</span>
          <h2>{title}</h2>
          {identity && (safeIdentity
            ? <a href={safeIdentity} target="_blank" rel="noreferrer">{identity}</a>
            : <span>{identity}</span>)}
        </div>
        <div className="monitor-source-card-status">
          {statusAside}
          <Badge tone={statusTone}>{status}</Badge>
        </div>
      </header>
      {facts.length > 0 && (
        <dl className="monitor-source-facts">
          {facts.map(({ label, value }) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      )}
      {children}
      {(actions.length > 0 || footerContent) && (
        <footer className="monitor-source-actions">
          {footerContent}
          {actions.length > 0 && (
            <div className="monitor-source-action-buttons">
              {actions.map(action => (
                <Button
                  key={action.id}
                  size="small"
                  variant={action.variant || 'secondary'}
                  icon={action.icon}
                  disabled={action.disabled}
                  aria-expanded={action.expanded}
                  aria-controls={action.controls}
                  onClick={action.onClick}
                >{action.label}</Button>
              ))}
            </div>
          )}
        </footer>
      )}
      {expandedContent}
    </article>
  );
}
