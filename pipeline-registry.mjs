const OWNER_DOMAIN = 'pipelines';
const OWNER_PING = `${OWNER_DOMAIN}.ping`;
const OWNER_READY = `${OWNER_DOMAIN}.consumer_ready`;
const HEARTBEAT_INTERVAL_MS = 30_000;
const MISSES_BEFORE_STALE = 4;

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

/** Receives owner-pushed pipeline declarations and keeps only the current owner epoch. */
export class PipelineRegistry {
  constructor(domain, {
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    missesBeforeStale = MISSES_BEFORE_STALE,
    getDomainState = domainId => domain.runtime.getDomain(domainId),
  } = {}) {
    this.domain = domain;
    this.getDomainState = getDomainState;
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.missesBeforeStale = missesBeforeStale;
    this.snapshot = null;
    this.lastAcceptedAt = null;
    this.lastCheckedAt = null;
    this.lastError = null;
    this.lastOwnerEpoch = null;
    this.lastOwnerRevision = null;
    this.consecutiveMisses = 0;
    this.pingHealthy = false;
    this.ownerReady = null;
    this.consumerReadyKey = null;
    this.inFlight = false;
    this.timer = null;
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
    this.consecutiveMisses = 0;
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

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.#probe(); }, this.heartbeatIntervalMs);
    this.timer.unref?.();
    void this.#probe();
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async view() {
    let owner = null;
    let runtimeError = null;
    try {
      owner = await this.getDomainState(OWNER_DOMAIN);
    } catch (error) {
      runtimeError = error.message;
    }
    const ownerActive = String(owner?.status || '').toLowerCase() === 'active';
    const epochMatches = ownerActive && this.snapshot?.owner_epoch === String(owner.instance_id);
    const samePingEpoch = this.lastOwnerEpoch === this.snapshot?.owner_epoch;
    const revisionMatches = epochMatches && samePingEpoch && Number.isSafeInteger(this.lastOwnerRevision)
      ? this.snapshot.revision >= this.lastOwnerRevision
      : epochMatches;
    const fresh = this.consecutiveMisses < this.missesBeforeStale;
    const ready = Boolean(revisionMatches && fresh && this.ownerReady !== false);
    return {
      pipelines: ready ? this.snapshot.pipelines : [],
      pipeline_registry: {
        ready,
        owner_active: ownerActive,
        owner_epoch: ownerActive ? String(owner.instance_id) : null,
        revision: ready ? this.snapshot.revision : null,
        received_at: ready ? this.lastAcceptedAt : null,
        checked_at: this.lastCheckedAt,
        consecutive_misses: this.consecutiveMisses,
        error: this.lastError || runtimeError || (ownerActive ? null : '管线域当前未运行'),
      },
    };
  }

  async #probe() {
    if (this.inFlight) return;
    this.inFlight = true;
    this.lastCheckedAt = new Date().toISOString();
    let pingConfirmed = false;
    try {
      const ping = await this.domain.request(OWNER_PING, 'Ephemeral', {}, {}, { timeout: 5 });
      if (typeof ping.data?.ready !== 'boolean') throw new Error('pipelines.ping 未返回 ready 状态');
      if (!runtimeEpoch(ping.data?.owner_epoch) || !Number.isSafeInteger(ping.data?.revision) || ping.data.revision < 1) {
        throw new Error('pipelines.ping 未返回有效 owner_epoch/revision');
      }

      const owner = await this.getDomainState(OWNER_DOMAIN);
      if (String(owner?.status || '').toLowerCase() !== 'active' || String(owner.instance_id) !== ping.data.owner_epoch) {
        throw new Error('pipelines.ping 与内核运行态实例不一致');
      }
      pingConfirmed = true;
      const ownerChanged = this.lastOwnerEpoch !== ping.data.owner_epoch || this.lastOwnerRevision !== ping.data.revision;
      this.lastOwnerEpoch = ping.data.owner_epoch;
      this.lastOwnerRevision = ping.data.revision;

      if (!ping.data.ready) {
        this.pingHealthy = true;
        this.ownerReady = false;
        this.consecutiveMisses = 0;
        this.consumerReadyKey = null;
        this.lastError = ping.data.error || '管线域尚未就绪';
        return;
      }

      const recovered = !this.pingHealthy || this.consecutiveMisses > 0;
      this.pingHealthy = true;
      this.ownerReady = true;
      this.consecutiveMisses = 0;
      this.lastError = null;
      if (recovered || ownerChanged) this.consumerReadyKey = null;

      const web = await this.getDomainState('web');
      if (!Number.isSafeInteger(web?.instance_id) || web.instance_id < 1) throw new Error('内核运行态尚未确认 Web 域实例');

      const readyKey = `${web.instance_id}:${ping.data.owner_epoch}:${ping.data.revision}`;
      const needsSnapshot = this.snapshot?.owner_epoch !== ping.data.owner_epoch || this.snapshot?.revision < ping.data.revision;
      if (needsSnapshot && this.consumerReadyKey !== readyKey) {
        await this.domain.request(OWNER_READY, 'Durable', {}, { consumer_epoch: String(web.instance_id) }, { timeout: 5 });
        this.consumerReadyKey = readyKey;
      }
    } catch (error) {
      this.lastError = error.message;
      if (!pingConfirmed) {
        this.pingHealthy = false;
        this.consecutiveMisses += 1;
        if (this.consecutiveMisses >= this.missesBeforeStale) this.consumerReadyKey = null;
      } else {
        // A ready-request failure is retried on the next successful ping; it does not mean the owner is offline.
        this.consumerReadyKey = null;
      }
    } finally {
      this.inFlight = false;
    }
  }
}
