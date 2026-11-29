import * as path from 'path';

const managedBackupPrefixes = [
  'workbench.desktop.main.js.cursor-zh-plus.',
  'workbench.glass.main.js.cursor-zh-plus.',
  'workbench.desktop.main.js.cursor-zh-cn-pack.',
  'workbench.glass.main.js.cursor-zh-cn-pack.',
  'nls.messages.json.cursor-zh-plus.',
  'nls.messages.json.cursor-zh-cn-pack.'
] as const;

export function pathsEqual(left: string, right: string): boolean {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === 'win32'
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

export function isDirectChildFile(filePath: string, directory: string): boolean {
  return pathsEqual(path.dirname(path.resolve(filePath)), path.resolve(directory));
}

// 备份只能复用同一安装目录里、紧挨目标文件的那一份。换了一个 Cursor 安装时，旧备份不是这份文件的原件。
export function canReuseBackupPath(
  metadataCursorRoot: string | undefined,
  backupPath: string | undefined,
  installRoot: string,
  targetDirectory: string
): string | undefined {
  if (!metadataCursorRoot || !backupPath) {
    return undefined;
  }

  if (!pathsEqual(metadataCursorRoot, installRoot) || !isDirectChildFile(backupPath, targetDirectory)) {
    return undefined;
  }

  return backupPath;
}

export function assertDeletableBackup(backupPath: string, directories: readonly string[]): void {
  const name = path.basename(path.resolve(backupPath));
  const allowed = managedBackupPrefixes.some(prefix => name.startsWith(prefix))
    && directories.some(directory => isDirectChildFile(backupPath, directory));
  if (!allowed) {
    throw new Error(`只能删除当前安装目录中的汉化备份：${backupPath}`);
  }
}
