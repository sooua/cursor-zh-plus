import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import test from 'node:test';
import { describeApplyOutcome } from '../src/applyOutcome';
import { getCursorPaths } from '../src/cursorLocator';
import { applyNlsMessagePatch, restoreNlsMessageBackup } from '../src/nlsMessagePatcher';
import { applyWorkbenchPatch, deleteWorkbenchBackup, restoreWorkbenchBackup, scanWorkbenchPatch } from '../src/workbenchPatcher';

const workbenchSource = 'general:"General"\n';
const workbenchTarget = 'general:"通用"\n';
const nlsModule = 'vs/workbench/browser/parts/auxiliarybar/auxiliaryBarPart';
const nlsKey = 'auxiliaryBarChatHistory';
const nlsSource = 'Chat History';
const nlsTarget = '聊天历史';

test('应用汉化会留下原件，重新打开仍然是汉化结果，换目录不会借走这份备份', { timeout: 120000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cursor-zh-install-'));
  const otherRoot = await mkdtemp(path.join(tmpdir(), 'cursor-zh-other-'));
  const context = memoryContext();
  try {
    await createInstall(root, workbenchSource, [nlsSource]);
    await createInstall(otherRoot, `${workbenchSource}// other\n`, [`${nlsSource} other`]);

    const applied = await applyWorkbenchPatch(root, context);
    const nlsApplied = await applyNlsMessagePatch(root, context);
    assert.equal(applied.changed, true);
    assert.equal(nlsApplied.changed, true);
    assert.equal(await readFile(getCursorPaths(root).workbenchPath, 'utf8'), workbenchTarget);
    assert.equal(JSON.parse(await readFile(getCursorPaths(root).nlsMessagesPath, 'utf8'))[0], nlsTarget);

    const backupName = (await readdir(path.dirname(getCursorPaths(root).workbenchPath)))
      .find(name => name.startsWith('workbench.desktop.main.js.cursor-zh-plus.bak.'));
    assert.ok(backupName);
    const backupPath = path.join(path.dirname(getCursorPaths(root).workbenchPath), backupName);
    assert.equal(await readFile(backupPath, 'utf8'), workbenchSource);

    const again = await applyWorkbenchPatch(root, context);
    assert.equal(again.changed, false);
    const backupNames = (await readdir(path.dirname(getCursorPaths(root).workbenchPath)))
      .filter(name => name.startsWith('workbench.desktop.main.js.cursor-zh-plus.'));
    assert.deepEqual(backupNames, [backupName]);

    const reopened = await scanWorkbenchPatch(root, context);
    assert.equal(reopened.state, 'applied');
    assert.equal(reopened.targetHits > 0, true);
    assert.equal(reopened.sourceHits, 0);

    const otherOriginal = await readFile(getCursorPaths(otherRoot).workbenchPath, 'utf8');
    const otherApplied = await applyWorkbenchPatch(otherRoot, context);
    assert.equal(otherApplied.changed, true);
    const otherBackupName = (await readdir(path.dirname(getCursorPaths(otherRoot).workbenchPath)))
      .find(name => name.startsWith('workbench.desktop.main.js.cursor-zh-plus.bak.'));
    assert.ok(otherBackupName);
    assert.equal(
      await readFile(path.join(path.dirname(getCursorPaths(otherRoot).workbenchPath), otherBackupName), 'utf8'),
      otherOriginal
    );
    assert.equal(await readFile(backupPath, 'utf8'), workbenchSource);

    const restored = await restoreWorkbenchBackup(root, context, backupPath);
    assert.equal(await readFile(getCursorPaths(root).workbenchPath, 'utf8'), workbenchSource);
    assert.equal(restored.after.state === 'applied', false);

    const nlsBackup = (await readdir(path.dirname(getCursorPaths(root).nlsMessagesPath)))
      .find(name => name.startsWith('nls.messages.json.cursor-zh-plus.bak.'));
    assert.ok(nlsBackup);
    await restoreNlsMessageBackup(root, context, path.join(path.dirname(getCursorPaths(root).nlsMessagesPath), nlsBackup));
    assert.equal(JSON.parse(await readFile(getCursorPaths(root).nlsMessagesPath, 'utf8'))[0], nlsSource);

    await assert.rejects(
      deleteWorkbenchBackup(getCursorPaths(root).workbenchPath, root),
      /只能删除当前安装目录中的汉化备份/
    );
    assert.equal(await readFile(getCursorPaths(root).workbenchPath, 'utf8'), workbenchSource);
    await deleteWorkbenchBackup(backupPath, root);
    assert.equal(await fileMissing(backupPath), true);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(otherRoot, { recursive: true, force: true });
  }
});

test('对不上的版本不会写入，也不会报成已完成', { timeout: 120000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cursor-zh-unknown-'));
  const context = memoryContext();
  try {
    await createInstall(root, 'console.log("untouched")\n', ['Not a translated sentence']);
    const workbench = await applyWorkbenchPatch(root, context);
    const nls = await applyNlsMessagePatch(root, context);
    assert.equal(workbench.changed, false);
    assert.equal(nls.changed, false);
    assert.equal(await readFile(getCursorPaths(root).workbenchPath, 'utf8'), 'console.log("untouched")\n');
    assert.equal(describeApplyOutcome(
      { changed: workbench.changed, sourceHits: workbench.before.sourceHits, targetHits: workbench.before.targetHits },
      { changed: nls.changed, sourceHits: nls.before.sourceHits, targetHits: nls.before.targetHits }
    ), 'unmatched');
    const names = await readdir(path.dirname(getCursorPaths(root).workbenchPath));
    assert.equal(names.some(name => name.includes('cursor-zh-plus')), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function createInstall(root: string, workbench: string, messages: string[]): Promise<void> {
  const paths = getCursorPaths(root);
  await mkdir(path.dirname(paths.workbenchPath), { recursive: true });
  await writeFile(paths.appPackagePath, JSON.stringify({ version: '3.31.15' }));
  await writeFile(paths.nlsKeysPath, JSON.stringify([[nlsModule, [nlsKey]]]));
  await writeFile(paths.nlsMessagesPath, `${JSON.stringify(messages)}\n`);
  await writeFile(paths.workbenchPath, workbench);
}

function memoryContext(): import('vscode').ExtensionContext {
  const values = new Map<string, unknown>();
  return {
    globalState: {
      get(key: string) {
        return values.get(key);
      },
      async update(key: string, value: unknown) {
        if (value === undefined) {
          values.delete(key);
        } else {
          values.set(key, value);
        }
      },
      keys() {
        return [...values.keys()];
      }
    }
  } as unknown as import('vscode').ExtensionContext;
}

async function fileMissing(filePath: string): Promise<boolean> {
  try {
    await readFile(filePath);
    return false;
  } catch {
    return true;
  }
}
