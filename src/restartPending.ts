import { pathsEqual } from './backupGuard';

export const pendingRestartKey = 'cursorZhCn.pendingRestart';

export interface PendingRestart {
  readonly cursorRoot: string;
  readonly since: string;
}

export function extensionProcessStartedAt(now = Date.now(), uptimeSeconds = process.uptime()): number {
  return now - uptimeSeconds * 1000;
}

// 当前进程若在写入之后才启动，说明窗口已经重新加载过补丁文件。
export function isRestartStillPending(
  record: PendingRestart | undefined,
  cursorRoot: string,
  processStartedAtMs: number
): boolean {
  if (!record || !pathsEqual(record.cursorRoot, cursorRoot)) {
    return false;
  }

  const since = Date.parse(record.since);
  return Number.isFinite(since) && processStartedAtMs < since;
}
