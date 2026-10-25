import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AtelierShell,
  Button,
  Icon,
  PageHeading,
  Panel,
  RuntimeNavigation,
  SpecForm,
} from '../../library';
import '../../styles/settings.css';
import {
  getRuntimeAvailability,
  subscribeRuntimeAvailability,
  trackRuntimeDomains,
} from '../../runtime-domains.mjs';

async function requestJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function toDraft(section) {
  const values = { ...section.values };
  for (const field of section.fields) {
    if (field.secret) values[field.name] = '';
    else if (field.type === 'string_list') {
      const value = values[field.name] ?? field.default ?? [];
      values[field.name] = Array.isArray(value) ? value.join('\n') : String(value);
    } else if (field.type === 'json') {
      const value = values[field.name] ?? field.default ?? {};
      values[field.name] = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    }
  }
  return values;
}

function makePatch(section, draft) {
  const patch = {};
  for (const field of section.fields) {
    if (field.readOnly) continue;
    const raw = draft[field.name] ?? field.default ?? '';
    if (field.secret && raw === '') continue;
    let value = raw;
    if (field.type === 'string_list') {
      value = String(raw).split(/\r?\n/).map(item => item.trim()).filter(Boolean);
    } else if (field.type === 'json') {
      try { value = JSON.parse(raw || '{}'); }
      catch { throw new Error(`${field.label || field.name} 的 JSON 格式无效`); }
    }
    if (field.secret || JSON.stringify(value) !== JSON.stringify(section.values[field.name])) {
      patch[field.name] = value;
    }
  }
  return patch;
}

function sectionKey(section) {
  return `${section.domain}.${section.id}`;
}

function formFields(section) {
  return section.fields.map(field => ({
    ...field,
    type: field.secret && field.type === 'string' ? 'password' : field.type,
    help: field.secret && section.secrets?.[field.name]
      ? [field.help, '已配置；留空可保留原值'].filter(Boolean).join(' · ')
      : field.help,
  }));
}

export default function SettingsPage() {
  const runtimeAvailability = useSyncExternalStore(
    subscribeRuntimeAvailability,
    getRuntimeAvailability,
    getRuntimeAvailability,
  );
  const [sections, setSections] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const refreshInFlight = useRef(false);
  const sectionDomains = [...new Set(sections.map(section => section.domain))].sort().join('\u0000');
  const refresh = useCallback(async ({ quiet = false } = {}) => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    if (!quiet) {
      setLoading(true);
      setNotice('');
    }
    try {
      const data = await requestJson('/api/settings');
      const next = Array.isArray(data.sections) ? data.sections : [];
      setSections(next);
      setDrafts(current => Object.fromEntries(next.map(section => {
        const id = sectionKey(section);
        return [id, current[id] ?? toDraft(section)];
      })));
      setError('');
    } catch (reason) {
      setError(reason.message);
    } finally {
      refreshInFlight.current = false;
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => refresh({ quiet: true }), 2000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    trackRuntimeDomains(sectionDomains ? sectionDomains.split('\u0000') : []);
  }, [sectionDomains]);

  const visibleSections = sections.filter(section => !runtimeAvailability.inactiveDomains.includes(section.domain));

  const save = async section => {
    if (!section || saving) return;
    const id = sectionKey(section);
    const draft = drafts[id] ?? toDraft(section);
    let patch;
    try { patch = makePatch(section, draft); }
    catch (reason) { setError(reason.message); setNotice(''); return; }
    if (!Object.keys(patch).length) {
      setError('');
      setNotice('当前设置没有更改');
      return;
    }

    setSaving(true);
    setError('');
    setNotice('');
    try {
      await requestJson('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: section.domain, section_id: section.id, patch }),
      });
      const data = await requestJson('/api/settings');
      const next = Array.isArray(data.sections) ? data.sections : [];
      setSections(next);
      const updated = next.find(item => sectionKey(item) === id);
      if (updated) setDrafts(current => ({ ...current, [id]: toDraft(updated) }));
      setNotice('设置已保存');
    } catch (reason) {
      setError(reason.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AtelierShell
      workspace="工作空间"
      navigation={<RuntimeNavigation active="settings" />}
      activePage="settings"
    >
      <PageHeading
        title="系统设置"
        description="设置项由各域启动时注册。Web 域统一保存，字段类型和选项遵循域声明。"
        actions={<Button onClick={refresh} disabled={loading || saving} icon="sliders">{loading ? '读取中…' : '重新读取'}</Button>}
      />

      {error && <div className="settings-alert" role="alert">{error}</div>}
      {notice && <div className="settings-notice" role="status">{notice}</div>}

      {loading && !sections.length ? (
        <Panel className="settings-empty" aria-busy="true">正在读取各域设置…</Panel>
      ) : !visibleSections.length ? (
        <Panel className="settings-empty">
          <Icon name="sliders" size={24} />
          <h2>{sections.length ? '当前没有在线域提供设置项' : '暂无已注册设置'}</h2>
          <p>{sections.length ? '域重新上线并注册设置后，设置卡片会自动恢复。' : '各域启动并完成设置注册后，设置项会显示在这里。'}</p>
        </Panel>
      ) : (
        <div className="settings-card-stack" aria-busy={saving}>
          {visibleSections.map(section => {
            const id = sectionKey(section);
            const draft = drafts[id] ?? toDraft(section);
            return (
              <Panel key={id} className="settings-panel">
              <div className="settings-panel-heading">
                <div>
                  <small>{section.domain}</small>
                  <h2>{section.label}</h2>
                  {section.description && <p>{section.description}</p>}
                </div>
                <span>{section.fields.length} 项</span>
              </div>
              <SpecForm
                fields={formFields(section)}
                value={draft}
                onChange={patch => setDrafts(current => ({ ...current, [id]: { ...(current[id] ?? toDraft(section)), ...patch } }))}
                disabled={saving}
              />
              <div className="settings-actions">
                <span>保存后由设置所属域按需读取。</span>
                <Button variant="primary" onClick={() => save(section)} disabled={saving}>{saving ? '保存中…' : '保存设置'}</Button>
              </div>
              </Panel>
            );
          })}
        </div>
      )}
    </AtelierShell>
  );
}






