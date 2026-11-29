import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import test from 'node:test';
import { renderManagerView, type ManagerViewState } from '../src/managerView';
import { openChromePage } from './chrome';

const theme = `<style>:root{--vscode-foreground:#1f2328;--vscode-editor-background:#ffffff;--vscode-descriptionForeground:#656d76;--vscode-button-background:#1f6feb;--vscode-button-foreground:#ffffff;--vscode-font-family:"Segoe UI",sans-serif;--vscode-editor-font-family:ui-monospace,monospace;--vscode-widget-border:#d0d7de;--vscode-button-hoverBackground:#1a5fcd;--vscode-focusBorder:#1f6feb;--vscode-textLink-foreground:#0969da;--vscode-button-secondaryBackground:#eaeef2;--vscode-button-secondaryForeground:#1f2328;--vscode-button-secondaryHoverBackground:#dde3e8;--vscode-progressBar-background:#1f6feb;--vscode-errorForeground:#d1242f;--vscode-editorWarning-foreground:#9a6700;--vscode-testing-iconPassed:#1a7f37}</style>`;

test('管理器页面能完成主操作，窄屏和减少动态效果下仍然可用', { timeout: 40000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'cursor-zh-view-'));
  const page = await openChromePage();
  try {
    const readyFile = path.join(directory, 'ready.html');
    await writeFile(readyFile, htmlFor(readyState()));
    await page.emulateReducedMotion(false);
    await page.setViewport(880, 900);
    await page.goto(pathToFileURL(readyFile).href);
    await page.screenshot('/opt/cursor/artifacts/after-ready.png');

    const ready = await page.evaluate<PageProbe>(probe);
    assert.equal(ready.title, '尚未汉化');
    assert.equal(ready.primary, '应用汉化');
    assert.equal(ready.hasProductTitle, false);
    assert.deepEqual(ready.messages[ready.messages.length - 1], { command: 'ready' });

    await page.focus('[data-testid="action-applyPatch"]');
    await page.press('Enter');
    const afterKey = await page.evaluate<PageProbe>(probe);
    assert.equal(
      afterKey.messages.filter(message => message.command === 'applyPatch').length,
      1,
      JSON.stringify(afterKey)
    );

    const restartFile = path.join(directory, 'restart.html');
    await writeFile(restartFile, htmlFor(restartState()));
    await page.goto(pathToFileURL(restartFile).href);
    await page.screenshot('/opt/cursor/artifacts/after-needs-restart.png');
    const restart = await page.evaluate<PageProbe>(probe);
    assert.equal(restart.title, '重启后生效');
    assert.equal(restart.primary, '重启 Cursor');
    assert.equal(restart.secondary, '重新应用');
    assert.equal(restart.note, '');

    await page.setViewport(390, 800);
    await page.goto(pathToFileURL(restartFile).href);
    await page.screenshot('/opt/cursor/artifacts/after-needs-restart-narrow.png');
    const narrow = await page.evaluate<{ stacked: boolean; primaryVisible: boolean }>(`(() => {
      const cards = [...document.querySelectorAll('.target')].map(node => node.getBoundingClientRect());
      const button = document.querySelector('[data-testid="action-restartCursor"]').getBoundingClientRect();
      return {
        stacked: cards.length === 3 && cards.every(card => Math.abs(card.left - cards[0].left) < 2) && cards[1].top > cards[0].bottom - 1,
        primaryVisible: button.width > 40 && button.top >= 0 && button.bottom <= window.innerHeight
      };
    })()`);
    assert.equal(narrow.stacked, true);
    assert.equal(narrow.primaryVisible, true);

    const busyFile = path.join(directory, 'busy.html');
    await writeFile(busyFile, htmlFor(busyState()));
    await page.setViewport(880, 900);
    await page.emulateReducedMotion(true);
    await page.goto(pathToFileURL(busyFile).href);
    const motion = await page.evaluate<{ animation: string; sameNode: boolean; percent: string; disabled: boolean; title: string }>(`(() => {
      const button = document.querySelector('[data-testid="action-autoLocate"]');
      button.dataset.mark = 'kept';
      const before = getComputedStyle(document.querySelector('.mark')).animationName;
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'progress', busy: true, title: '应用汉化', note: '写入界面文本', percent: 42 } }));
      const afterButton = document.querySelector('[data-testid="action-autoLocate"]');
      return {
        animation: before,
        sameNode: afterButton.dataset.mark === 'kept',
        percent: document.querySelector('[data-testid="progress"]').getAttribute('aria-valuenow'),
        disabled: afterButton.disabled,
        title: document.getElementById('hero-title').textContent
      };
    })()`);
    assert.equal(motion.animation, 'none');
    assert.equal(motion.sameNode, true);
    assert.equal(motion.percent, '42');
    assert.equal(motion.disabled, true);
    assert.equal(motion.title, '应用汉化');
    await page.screenshot('/opt/cursor/artifacts/after-busy.png');
  } finally {
    await page.close();
    await rm(directory, { recursive: true, force: true });
  }
});

interface PageProbe {
  readonly title: string;
  readonly primary: string;
  readonly secondary: string;
  readonly note: string;
  readonly hasProductTitle: boolean;
  readonly active: string;
  readonly hasFocus: boolean;
  readonly messages: readonly { command?: string }[];
}

const probe = `(() => {
  const buttons = [...document.querySelectorAll('.hero button')];
  return {
    title: document.getElementById('hero-title').textContent,
    primary: buttons[0] ? buttons[0].textContent : '',
    secondary: buttons[1] ? buttons[1].textContent : '',
    note: document.querySelector('[data-testid="hero-note"]')?.textContent || '',
    hasProductTitle: Boolean(document.querySelector('h1')),
    active: document.activeElement ? (document.activeElement.getAttribute('data-testid') || document.activeElement.tagName) : '',
    hasFocus: document.hasFocus(),
    messages: window.__messages || []
  };
})()`;

function htmlFor(state: ManagerViewState): string {
  return renderManagerView(state, "'none'").replace('</head>', `${theme}</head>`).replace(
    'const vscode = acquireVsCodeApi();',
    `const vscode = {
      getState: () => window.__vscodeState || {},
      setState: (value) => { window.__vscodeState = value; },
      postMessage: (message) => { (window.__messages = window.__messages || []).push(message); }
    };
    window.__messages = [];`
  );
}

function readyState(): ManagerViewState {
  return baseState('not-applied', 'not-applied');
}

function restartState(): ManagerViewState {
  return { ...baseState('partial', 'applied'), restartPending: true };
}

function busyState(): ManagerViewState {
  return {
    ...baseState('not-applied', 'not-applied'),
    progress: { operation: '应用汉化', message: '准备开始', percent: 5 }
  };
}

function baseState(workbench: 'not-applied' | 'partial' | 'applied', nls: 'not-applied' | 'applied'): ManagerViewState {
  return {
    cursorRoot: 'D:\\cursor',
    install: {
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
    },
    patch: {
      state: workbench,
      filePath: 'D:\\cursor\\resources\\app\\out\\vs\\workbench\\workbench.desktop.main.js',
      cursorRoot: 'D:\\cursor',
      currentHash: 'hash',
      backups: [],
      totalRules: 2,
      sourceHits: workbench === 'applied' ? 0 : 1,
      targetHits: workbench === 'not-applied' ? 0 : 1,
      matchedRules: 1,
      rules: []
    },
    nlsPatch: {
      state: nls,
      filePath: 'D:\\cursor\\resources\\app\\out\\nls.messages.json',
      keysPath: '',
      cursorRoot: 'D:\\cursor',
      currentHash: 'hash',
      backups: [],
      totalRules: 2,
      sourceHits: nls === 'applied' ? 0 : 1,
      targetHits: nls === 'applied' ? 1 : 0,
      matchedRules: 1,
      rules: [],
      missingRuleIds: []
    },
    logs: []
  };
}
