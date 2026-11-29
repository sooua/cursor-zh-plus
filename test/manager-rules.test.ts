import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import test from 'node:test';
import { assertDeletableBackup, canReuseBackupPath } from '../src/backupGuard';
import { describeApplyOutcome, unmatchedVersionMessage } from '../src/applyOutcome';
import { chooseManagerPaint, getManagerPhase, renderManagerView } from '../src/managerView';
import { OperationLock } from '../src/operationLock';
import { isRestartStillPending } from '../src/restartPending';
import { cleanRuntimeState, runtimeDatabaseLockedMessage, shouldLeaveRuntimeDatabaseUntouched } from '../src/runtimeStateCleaner';
import type { ManagerViewState } from '../src/managerView';
import type { PatchState } from '../src/workbenchPatcher';
import { DatabaseSync } from 'node:sqlite';

const install = {
  root: 'D:\\cursor',
  source: '测试',
  version: '3.31.15',
  valid: true,
  problems: [],
  appPackagePath: '',
  nlsKeysPath: '',
  nlsMessagesPath: '',
  workbenchPath: 'D:\\cursor\\resources\\app\\out\\vs\\workbench\\workbench.desktop.main.js',
  glassWorkbenchPath: ''
};

function viewState(patchState: PatchState, nlsState: PatchState, extra: Partial<ManagerViewState> = {}): ManagerViewState {
  return {
    cursorRoot: install.root,
    install,
    patch: scan(patchState),
    nlsPatch: { ...scan(nlsState), keysPath: '', missingRuleIds: [] },
    logs: [],
    ...extra
  };
}

function scan(state: PatchState) {
  return {
    state,
    filePath: install.workbenchPath,
    cursorRoot: install.root,
    currentHash: 'hash',
    backups: [],
    totalRules: 2,
    sourceHits: state === 'not-applied' || state === 'partial' ? 1 : 0,
    targetHits: state === 'applied' || state === 'partial' ? 1 : 0,
    matchedRules: state === 'unknown' ? 0 : 1,
    rules: []
  };
}

test('换安装目录时不复用另一份备份', () => {
  const directory = path.join('/tmp', 'cursor-a', 'resources', 'app', 'out', 'vs', 'workbench');
  const backup = path.join(directory, 'workbench.desktop.main.js.cursor-zh-plus.bak.3.31.15.old');
  assert.equal(canReuseBackupPath(path.join('/tmp', 'cursor-a'), backup, path.join('/tmp', 'cursor-b'), directory), undefined);
  assert.equal(canReuseBackupPath(path.join('/tmp', 'cursor-a'), backup, path.join('/tmp', 'cursor-a'), path.join('/tmp', 'cursor-a', 'resources', 'app', 'out')), undefined);
  assert.equal(canReuseBackupPath(path.join('/tmp', 'cursor-a'), backup, path.join('/tmp', 'cursor-a'), directory), backup);
});

test('删除备份不能指向正在使用的界面文件', () => {
  const directory = path.join('/tmp', 'cursor', 'resources', 'app', 'out', 'vs', 'workbench');
  assert.throws(
    () => assertDeletableBackup(path.join(directory, 'workbench.desktop.main.js'), [directory]),
    /只能删除当前安装目录中的汉化备份/
  );
  assert.doesNotThrow(() => assertDeletableBackup(
    path.join(directory, 'workbench.desktop.main.js.cursor-zh-plus.bak.3.31.15.2026'),
    [directory]
  ));
});

test('两边都对不上规则时不会被当成已经汉化', () => {
  assert.equal(describeApplyOutcome(
    { changed: false, sourceHits: 0, targetHits: 0 },
    { changed: false, sourceHits: 0, targetHits: 0 }
  ), 'unmatched');
  assert.equal(unmatchedVersionMessage.includes('没有写入文件'), true);
  assert.equal(describeApplyOutcome(
    { changed: false, sourceHits: 0, targetHits: 4 },
    { changed: true, sourceHits: 2, targetHits: 1 }
  ), 'changed');
  assert.equal(describeApplyOutcome(
    { changed: false, sourceHits: 0, targetHits: 4 },
    { changed: false, sourceHits: 0, targetHits: 3 }
  ), 'already');
});

test('写入后的下一步是重启，部分汉化也不会把重启藏起来', () => {
  const pending = viewState('partial', 'applied', { restartPending: true });
  assert.equal(getManagerPhase(pending), 'needs-restart');
  const html = renderManagerView(pending, 'test');
  assert.match(html, /data-phase="needs-restart"/);
  assert.match(html, /重启 Cursor/);
  assert.match(html, /重新应用/);
  assert.doesNotMatch(html, /Cursor 更新后常见/);
  assert.doesNotMatch(html, /<h1/);
  assert.doesNotMatch(html, /执行操作后会在这里记录结果/);
});

test('尚未汉化时缓存里的英文不会抢先要求重启', () => {
  const ready = viewState('not-applied', 'not-applied', { runtimeState: { state: 'dirty', filePath: 'state.vscdb', exists: true, matchedRecords: 1, matchedFields: 1, matchedNeedles: [], matchedKeys: [], message: '有残留' } });
  assert.equal(getManagerPhase(ready), 'ready');
  const html = renderManagerView(ready, 'test');
  assert.match(html, /应用汉化/);
  assert.doesNotMatch(html, /data-testid="action-restartCursor"/);
});

test('规则完全对不上时不提供会失败的应用按钮', () => {
  const html = renderManagerView(viewState('unknown', 'unknown'), 'test');
  assert.match(html, /data-phase="unsupported"/);
  assert.match(html, /规则对不上这个版本/);
  assert.doesNotMatch(html, /data-testid="action-applyPatch"/);
});

test('重启提示在重新打开后仍然有效，直到进程是写入之后启动的', () => {
  const record = { cursorRoot: path.join('/tmp', 'cursor'), since: '2026-11-30T02:00:00.000Z' };
  assert.equal(isRestartStillPending(record, path.join('/tmp', 'cursor'), Date.parse('2026-11-30T01:00:00.000Z')), true);
  assert.equal(isRestartStillPending(record, path.join('/tmp', 'cursor'), Date.parse('2026-11-30T03:00:00.000Z')), false);
  assert.equal(isRestartStillPending(record, path.join('/tmp', 'cursor-other'), Date.parse('2026-11-30T01:00:00.000Z')), false);
});

test('进度刷新不整页重绘，确认操作会占住锁', () => {
  assert.equal(chooseManagerPaint('ready', 'busy', true), 'render');
  assert.equal(chooseManagerPaint('busy', 'busy', false), 'defer');
  assert.equal(chooseManagerPaint('busy', 'busy', true), 'message');

  const lock = new OperationLock();
  assert.equal(lock.tryAcquire('应用汉化'), true);
  assert.equal(lock.tryAcquire('重启 Cursor'), false);
  assert.equal(lock.active, '应用汉化');
  lock.release();
  assert.equal(lock.tryAcquire('重启 Cursor'), true);
});

test('Cursor 正在运行时不改界面缓存', async () => {
  assert.equal(shouldLeaveRuntimeDatabaseUntouched({ electron: true, targetRunning: false }), true);
  assert.equal(shouldLeaveRuntimeDatabaseUntouched({ electron: false, targetRunning: false }), false);

  const directory = await mkdtemp(path.join(tmpdir(), 'cursor-zh-state-'));
  const filePath = path.join(directory, 'state.vscdb');
  const original = JSON.stringify({
    composerState: {
      modes4: [{ id: 'composerMode.agent', text: 'Plan, search, make edits, run commands' }],
      keep: 'stay'
    }
  });
  const db = new DatabaseSync(filePath);
  db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)');
  db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(
    'src.vs.platform.reactivestorage.browser.reactiveStorageServiceImpl.persistentStorage.applicationUser',
    original
  );
  db.close();

  const blocked = await cleanRuntimeState('D:\\cursor', undefined, { databaseLocked: true, filePath, runningProcessIds: [42] });
  assert.equal(blocked.state, 'cursor-running');
  assert.equal(blocked.changed, false);
  assert.equal(blocked.message, runtimeDatabaseLockedMessage);
  assert.equal(readApplicationUser(filePath), original);

  const cleaned = await cleanRuntimeState('D:\\cursor', undefined, { databaseLocked: false, filePath });
  assert.equal(cleaned.changed, true);
  const parsed = JSON.parse(readApplicationUser(filePath)) as { composerState: { modes4?: unknown; keep: string } };
  assert.equal(parsed.composerState.modes4, undefined);
  assert.equal(parsed.composerState.keep, 'stay');

  const again = await cleanRuntimeState('D:\\cursor', undefined, { databaseLocked: false, filePath });
  assert.equal(again.changed, false);
  assert.equal(again.state, 'clean');
  await rm(directory, { recursive: true, force: true });
});

function readApplicationUser(filePath: string): string {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(
      'src.vs.platform.reactivestorage.browser.reactiveStorageServiceImpl.persistentStorage.applicationUser'
    ) as { value: string };
    return row.value;
  } finally {
    db.close();
  }
}
