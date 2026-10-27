/** Syntax hints only; availability and media validity belong to the source owner. */
export function taskSourceError(value) {
  if (typeof value !== 'string' || !value.trim()) return '请填写视频链接或服务器本地视频路径';
  const source = value.trim();
  if (source.includes('\0')) return '视频源包含无效字符';
  if (/^[a-z][a-z\d+.-]*:/i.test(source)) {
    try {
      const url = new URL(source);
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return '远端视频请使用有效的 http/https 链接';
    } catch { return '请输入完整有效的视频链接'; }
  }
  return '';
}

/** Map verified source metadata to scheduler's documented top-level fields. */
export function taskSourceMetadata(probe) {
  const metadata = {};
  if (typeof probe?.title === 'string' && probe.title.trim()) metadata.title = probe.title.trim();
  if (typeof probe?.thumbnail === 'string' && probe.thumbnail.trim()) metadata.thumbnail = probe.thumbnail.trim();
  if (typeof probe?.duration === 'number' && Number.isFinite(probe.duration) && probe.duration >= 0) metadata.source_duration_sec = probe.duration;
  return metadata;
}
