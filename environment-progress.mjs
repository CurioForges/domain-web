const OWNER_DOMAIN = 'engines';
const STAGES = new Set(['idle', 'pending', 'building', 'done', 'failed']);

function strings(value) {
  return Array.isArray(value) ? value.filter(item => typeof item === 'string' && item) : [];
}

function text(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function count(value, fallback) {
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

const isActive = owner => String(owner?.status || '').toLowerCase() === 'active';

/**
 * 环境供给进度：来源是引擎域主动推送的 web.env_progress（Durable）。
 *
 * 这里只做协议形状校验和快照保存；"该建哪些环境"由引擎域按管线声明算，
 * web 不重复推导（重复推导就等于把供给策略抄成两份，迟早对不上）。
 * 引擎域没有推送时回落到读引擎账本，只报"已就绪几个"，不猜总数。
 */
export function validateEnvironmentProgress(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('环境进度必须是对象');
  for (const key of ['needed', 'missing', 'failed', 'skipped']) {
    const value = data[key];
    if (value !== undefined && value !== null && !Array.isArray(value)) {
      throw new Error(`环境进度 ${key} 必须是数组`);
    }
  }
  const needed = strings(data.needed);
  const missing = strings(data.missing);
  const total = count(data.total, needed.length);
  const ready = count(data.ready, Math.max(0, total - missing.length));
  const stage = STAGES.has(data.stage)
    ? data.stage
    : (missing.length ? 'pending' : (needed.length ? 'done' : 'idle'));
  return {
    needed,
    missing,
    total,
    ready,
    current: typeof data.current === 'string' && data.current ? data.current : null,
    stage,
    failed: strings(data.failed),
    skipped: strings(data.skipped),
    mode: text(data.mode, 'auto'),
    rate: count(data.rate, 0),
    log: text(data.log).slice(0, 500),
    updated_at: Number.isFinite(data.updated_at) ? data.updated_at : null,
  };
}

export class EnvironmentProgress {
  /**
   * @param {object} domain 域实例（保留给后续查询用，本类不发请求）
   * @param {{readLedger?: () => Promise<{ready:number}|null>, onPublish?: (snapshot:object)=>void}} hooks
   */
  constructor(domain, { readLedger = null, onPublish = null } = {}) {
    this.domain = domain;
    this.readLedger = readLedger;
    this.onPublish = onPublish;
    this.snapshot = null;
    this.receivedAt = null;
    this.owner = null;
    this.lastCheckedAt = null;
    this.error = null;
  }

  onDomainStates(domains = []) {
    this.owner = (Array.isArray(domains) ? domains : []).find(item => item?.domain_id === OWNER_DOMAIN) || null;
    this.lastCheckedAt = new Date().toISOString();
    if (isActive(this.owner)) return;
    // 引擎域下线后清掉快照，避免把上一代进程的进度当成本次状态。
    this.snapshot = null;
    this.receivedAt = null;
    this.error = '引擎域当前未运行';
  }

  accept(msg) {
    this.snapshot = validateEnvironmentProgress(msg.data);
    this.receivedAt = new Date().toISOString();
    this.error = null;
    this.onPublish?.(this.snapshot);
    return {
      accepted: true,
      stage: this.snapshot.stage,
      ready: this.snapshot.ready,
      total: this.snapshot.total,
    };
  }

  async ledgerReady() {
    if (typeof this.readLedger !== 'function') return null;
    try {
      const ledger = await this.readLedger();
      return ledger && Number.isSafeInteger(ledger.ready) ? ledger.ready : null;
    } catch {
      return null;
    }
  }

  async view() {
    if (this.snapshot) {
      return {
        environments: { ...this.snapshot },
        source: 'engines',
        received_at: this.receivedAt,
        error: null,
      };
    }
    const ready = await this.ledgerReady();
    return {
      environments: null,
      source: 'ledger',
      received_at: null,
      ledger_ready: ready,
      error: this.error || '等待引擎域推送环境进度',
    };
  }

  close() {
    this.owner = null;
    this.snapshot = null;
  }
}
