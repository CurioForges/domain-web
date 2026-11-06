const OWNER_DOMAIN = 'pipelines';
const OWNER_DECLARATION = `${OWNER_DOMAIN}.describe`;

function runtimeEpoch(value) {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
}

function validateSnapshot(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('管线声明必须是对象');
  if (!runtimeEpoch(data.owner_epoch)) throw new Error('owner_epoch 必须是 Runtime instance_id 字符串');
  if (!Number.isSafeInteger(data.revision) || data.revision < 1) throw new Error('revision 必须是正整数');
  if (!Array.isArray(data.pipelines)) throw new Error('pipelines 必须是数组');
  const ids = new Set();
  for (const pipeline of data.pipelines) {
    if (!pipeline || typeof pipeline !== 'object' || Array.isArray(pipeline) || typeof pipeline.id !== 'string' || !pipeline.id.trim()) {
      throw new Error('每项管线声明都必须包含 id');
    }
    if (ids.has(pipeline.id)) throw new Error(`重复的管线 id: ${pipeline.id}`);
    ids.add(pipeline.id);
  }
  return {
    owner_epoch: data.owner_epoch,
    revision: data.revision,
    pipelines: structuredClone(data.pipelines),
  };
}

const isActive = owner => String(owner?.status || '').toLowerCase() === 'active';

/**
 * 管线注册表：声明的来源是管线域主动推送的 pipeline_registry_update（Durable），
 * 存在性与代际的来源是内核 DomainStateSnapshot。两条都是推送事件，因此这里没有
 * 定时器、没有心跳、也不产生任何探测消息。
 */
export class PipelineRegistry {
  constructor(domain) {
    this.domain = domain;
    this.snapshot = null;
    this.lastAcceptedAt = null;
    this.lastCheckedAt = null;
    this.lastError = null;
    this.owner = null;
    this.fetchInFlight = null;
    this.lastFetchAt = 0;
  }

  /** 内核域状态快照（DomainStateSnapshot）到达时调用：唯一的存在性/代际来源。 */
  onDomainStates(domains = []) {
    const owner = (Array.isArray(domains) ? domains : []).find(item => item?.domain_id === OWNER_DOMAIN) || null;
    this.owner = owner;
    this.lastCheckedAt = new Date().toISOString();
    if (!isActive(owner)) {
      this.lastError = '管线域当前未运行';
      return;
    }
    const epochMatches = Boolean(this.snapshot) && this.snapshot.owner_epoch === String(owner.instance_id);
    if (epochMatches) {
      this.lastError = null;
      return;
    }
    // 域已上线但没有当前代际的声明：直接向它取值（一次请求），后续变更仍由它推送。
    this.lastError = '等待管线域推送声明';
    void this.requestDeclaration(owner);
  }

  async requestDeclaration(owner) {
    const key = String(owner.instance_id);
    const now = Date.now();
    if (this.fetchInFlight === key || (this.lastFetchAt && now - this.lastFetchAt < 1000)) return;
    this.fetchInFlight = key;
    this.lastFetchAt = now;
    try {
      // 一次请求直接取回声明，不依赖"重放后再推送"的二次往返。
      const receipt = await this.domain.request(OWNER_DECLARATION, 'Durable', {}, {}, { timeout: 5 });
      const payload = receipt?.data || {};
      const pipelines = Array.isArray(payload.pipelines) ? payload.pipelines : [];
      const revision = Number.isSafeInteger(payload.revision) && payload.revision > 0 ? payload.revision : 1;
      // 代际以内核域快照为准；管线域自己的 owner_epoch 也应当与它一致（260c78e 已校准）。
      this.accept({ data: { owner_epoch: key, revision, pipelines } });
      this.lastError = null;
    } catch (error) {
      this.lastError = error?.message || String(error);
    } finally {
      this.fetchInFlight = null;
    }
  }

  accept(msg) {
    const next = validateSnapshot(msg.data);
    const current = this.snapshot;
    if (current && current.owner_epoch !== next.owner_epoch && Number(next.owner_epoch) < Number(current.owner_epoch)) {
      return { accepted: false, reason: 'stale_owner_epoch', owner_epoch: current.owner_epoch, revision: current.revision };
    }
    if (current && current.owner_epoch === next.owner_epoch && next.revision < current.revision) {
      return { accepted: false, reason: 'stale_revision', owner_epoch: current.owner_epoch, revision: current.revision };
    }
    if (current && current.owner_epoch === next.owner_epoch && next.revision === current.revision) {
      if (JSON.stringify(current.pipelines) !== JSON.stringify(next.pipelines)) throw new Error('同一 owner_epoch/revision 的管线声明内容不一致');
      return { accepted: true, duplicate: true, owner_epoch: current.owner_epoch, revision: current.revision };
    }
    this.snapshot = next;
    this.lastAcceptedAt = new Date().toISOString();
    this.lastError = null;
    return { accepted: true, owner_epoch: next.owner_epoch, revision: next.revision, pipeline_count: next.pipelines.length };
  }

  optionsFor(reference, pipelines = this.snapshot?.pipelines || []) {
    const match = /^@task_types\.([a-z0-9_-]+)\.([a-z0-9_-]+)$/i.exec(reference || '');
    if (!match) throw new Error(`不支持的设置 options_ref：${reference}`);
    const [, pipelineId, fieldName] = match;
    const field = pipelines.find(pipeline => pipeline.id === pipelineId)?.create_spec?.find(item => item.name === fieldName);
    return Array.isArray(field?.options) ? structuredClone(field.options) : null;
  }

  start() {} // 保留调用点；状态由 DomainStateSnapshot 推送驱动，没有定时器。

  close() {
    this.owner = null;
    this.fetchInFlight = null;
  }

  async view() {
    const owner = this.owner;
    const ownerActive = isActive(owner);
    const epochMatches = ownerActive && Boolean(this.snapshot) && this.snapshot.owner_epoch === String(owner.instance_id);
    return {
      pipelines: epochMatches ? this.snapshot.pipelines : [],
      pipeline_registry: {
        ready: epochMatches,
        owner_active: ownerActive,
        owner_epoch: ownerActive ? String(owner.instance_id) : null,
        revision: epochMatches ? this.snapshot.revision : null,
        received_at: epochMatches ? this.lastAcceptedAt : null,
        checked_at: this.lastCheckedAt,
        error: epochMatches ? null : (this.lastError || (ownerActive ? '等待管线域推送声明' : '管线域当前未运行')),
      },
    };
  }
}
