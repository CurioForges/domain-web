const OWNER_DOMAIN = 'pipelines';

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
  }

  /**
   * 内核域状态快照（DomainStateSnapshot）到达时调用。
   *
   * 这个类只做两件事：接收管线域推送的声明（accept），以及在内核说它下线时清空缓存。
   * 上线不需要发任何请求——管线域初始化完成、或消费者实例变化时，它自己会推。
   */
  onDomainStates(domains = []) {
    const previous = this.owner;
    const owner = (Array.isArray(domains) ? domains : []).find(item => item?.domain_id === OWNER_DOMAIN) || null;
    this.owner = owner;
    this.lastCheckedAt = new Date().toISOString();
    if (isActive(owner)) {
      if (!this.snapshot) this.lastError = '等待管线域推送声明';
      return;
    }
    // 下线（或从未上线）：丢掉缓存，等它重新上线后自己推。
    if (this.snapshot || previous) {
      this.snapshot = null;
      this.lastAcceptedAt = null;
    }
    this.lastError = '管线域当前未运行';
  }

  accept(msg) {
    const next = validateSnapshot(msg.data);
    const current = this.snapshot;
    // 同一 Runtime 实例内按 revision 单调接收；管线域滚动更新换代后 revision 会从 1 重来，
    // 新 owner_epoch 必须重新接收，否则会把新声明当成“同 revision 内容不一致”拒绝。
    if (current) {
      const currentEpoch = Number(current.owner_epoch);
      const nextEpoch = Number(next.owner_epoch);
      if (nextEpoch < currentEpoch) {
        return { accepted: false, reason: 'stale_epoch', owner_epoch: current.owner_epoch };
      }
      if (nextEpoch === currentEpoch) {
        if (next.revision < current.revision) {
          return { accepted: false, reason: 'stale_revision', revision: current.revision };
        }
        if (next.revision === current.revision) {
          if (JSON.stringify(current.pipelines) !== JSON.stringify(next.pipelines)) throw new Error('同一 owner_epoch/revision 的管线声明内容不一致');
          return { accepted: true, duplicate: true, revision: current.revision };
        }
      }
    }
    this.snapshot = next;
    this.lastAcceptedAt = new Date().toISOString();
    this.lastError = null;
    return { accepted: true, revision: next.revision, pipeline_count: next.pipelines.length };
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
  }

  async view() {
    const owner = this.owner;
    const ownerActive = isActive(owner);
    // 就绪只取决于两件事：域在线 + 手里有声明。声明属于哪个代际不参与判定。
    const ready = ownerActive && Boolean(this.snapshot);
    return {
      pipelines: ready ? this.snapshot.pipelines : [],
      pipeline_registry: {
        ready,
        owner_active: ownerActive,
        owner_epoch: ownerActive ? String(owner.instance_id) : null,
        revision: ready ? this.snapshot.revision : null,
        received_at: ready ? this.lastAcceptedAt : null,
        checked_at: this.lastCheckedAt,
        error: ready ? null : (this.lastError || (ownerActive ? '等待管线域推送声明' : '管线域当前未运行')),
      },
    };
  }
}
