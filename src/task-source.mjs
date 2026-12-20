/** Syntax hints only; availability and media validity belong to the source owner. */
export function taskSourceError(value, sourceFile) {
  if (sourceFile) return value ? '请选择一个视频链接或本地视频' : '';
  if (typeof value !== 'string' || !value.trim()) return '请填写视频链接或导入本地视频';
  const source = value.trim();
  if (source.includes('\0')) return '视频源包含无效字符';
  if (!/^https?:\/\//i.test(source)) return '请填写 http/https 视频链接或导入本地视频';
  try { new URL(source); } catch { return '请输入完整有效的视频链接'; }
  return '';
}

export function sourceFileName(sourceFile) {
  return sourceFile?.virtual_path?.split('/').at(-1);
}

/** Map verified source metadata to scheduler's documented top-level fields. */
export function taskSourceMetadata(probe) {
  const metadata = {};
  if (typeof probe?.title === 'string' && probe.title.trim()) metadata.title = probe.title.trim();
  if (typeof probe?.thumbnail === 'string' && probe.thumbnail.trim()) metadata.thumbnail = probe.thumbnail.trim();
  if (typeof probe?.duration === 'number' && Number.isFinite(probe.duration) && probe.duration >= 0) metadata.source_duration_sec = probe.duration;
  return metadata;
}
