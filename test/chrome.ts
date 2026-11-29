import { spawn, type ChildProcess } from 'child_process';
import { createServer } from 'net';
import { mkdir, writeFile } from 'fs/promises';
import { setTimeout as delay } from 'timers/promises';

export interface ChromePage {
  readonly evaluate: <T>(expression: string) => Promise<T>;
  readonly screenshot: (filePath: string) => Promise<void>;
  readonly setViewport: (width: number, height: number) => Promise<void>;
  readonly emulateReducedMotion: (reduced: boolean) => Promise<void>;
  readonly goto: (url: string) => Promise<void>;
  readonly focus: (selector: string) => Promise<void>;
  readonly press: (key: string) => Promise<void>;
  readonly close: () => Promise<void>;
}

interface PendingMessage {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

export async function openChromePage(): Promise<ChromePage> {
  const port = await freePort();
  const userDataDir = `/tmp/cursor-zh-chrome-${port}`;
  await mkdir(userDataDir, { recursive: true });
  const chrome = spawn('google-chrome', [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--disable-extensions',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank'
  ], { stdio: 'ignore' });

  try {
    const browserUrl = await waitForDebugger(port, chrome);
    return await connectPage(browserUrl, chrome);
  } catch (error) {
    chrome.kill('SIGKILL');
    throw error;
  }
}

async function connectPage(browserWsUrl: string, chrome: ChildProcess): Promise<ChromePage> {
  const browser = await connectSocket(browserWsUrl);
  const created = await browser.send('Target.createTarget', { url: 'about:blank' }) as { targetId: string };
  const attached = await browser.send('Target.attachToTarget', { targetId: created.targetId, flatten: true }) as { sessionId: string };
  const sessionId = attached.sessionId;
  await browser.send('Page.enable', {}, sessionId);
  await browser.send('Runtime.enable', {}, sessionId);
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 880,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false
  }, sessionId);

  return {
    async evaluate<T>(expression: string): Promise<T> {
      const result = await browser.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true
      }, sessionId) as { result?: { value?: T }; exceptionDetails?: unknown };
      if (result.exceptionDetails) {
        throw new Error(`页面脚本失败: ${JSON.stringify(result.exceptionDetails)}`);
      }
      return result.result?.value as T;
    },
    async screenshot(filePath: string): Promise<void> {
      const result = await browser.send('Page.captureScreenshot', { format: 'png' }, sessionId) as { data: string };
      await mkdir(filePath.replace(/\/[^/]+$/, ''), { recursive: true }).catch(() => undefined);
      await writeFile(filePath, Buffer.from(result.data, 'base64'));
    },
    async setViewport(width: number, height: number): Promise<void> {
      await browser.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: width < 700
      }, sessionId);
    },
    async emulateReducedMotion(reduced: boolean): Promise<void> {
      await browser.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }]
      }, sessionId);
    },
    async focus(selector: string): Promise<void> {
      await browser.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
      const document = await browser.send('DOM.getDocument', {}, sessionId) as { root: { nodeId: number } };
      const found = await browser.send('DOM.querySelector', { nodeId: document.root.nodeId, selector }, sessionId) as { nodeId: number };
      if (!found.nodeId) {
        throw new Error(`找不到 ${selector}`);
      }
      await browser.send('DOM.focus', { nodeId: found.nodeId }, sessionId);
    },
    async press(key: string): Promise<void> {
      const code = key === 'Enter' ? 13 : 0;
      await browser.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
      const text = key === 'Enter' ? '\r' : undefined;
      await browser.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key,
        code: key,
        windowsVirtualKeyCode: code,
        nativeVirtualKeyCode: code,
        text,
        unmodifiedText: text
      }, sessionId);
      await browser.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key,
        code: key,
        windowsVirtualKeyCode: code,
        nativeVirtualKeyCode: code
      }, sessionId);
    },
    async goto(url: string): Promise<void> {
      await browser.send('Page.navigate', { url }, sessionId);
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const state = await browser.send('Runtime.evaluate', {
          expression: 'document.readyState',
          returnByValue: true
        }, sessionId) as { result?: { value?: string } };
        if (state.result?.value === 'complete') {
          return;
        }
        await delay(50);
      }
      throw new Error(`页面没有加载完成: ${url}`);
    },
    async close(): Promise<void> {
      browser.close();
      chrome.kill('SIGKILL');
      await delay(50);
    }
  };
}

function connectSocket(wsUrl: string): Promise<{ send: (method: string, params?: object, sessionId?: string) => Promise<unknown>; close: () => void }> {
  const socket = new WebSocket(wsUrl);
  let nextId = 0;
  const pending = new Map<number, PendingMessage>();
  const opened = new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('error', () => reject(new Error(`无法连接 Chrome 调试端口: ${wsUrl}`)));
  });
  socket.addEventListener('message', event => {
    const payload = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message?: string } };
    if (!payload.id || !pending.has(payload.id)) {
      return;
    }
    const waiter = pending.get(payload.id);
    pending.delete(payload.id);
    if (!waiter) {
      return;
    }
    if (payload.error) {
      waiter.reject(new Error(payload.error.message ?? 'CDP 调用失败'));
      return;
    }
    waiter.resolve(payload.result);
  });

  return opened.then(() => ({
    send(method: string, params: object = {}, sessionId?: string): Promise<unknown> {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    },
    close(): void {
      socket.close();
    }
  }));
}

async function waitForDebugger(port: number, chrome: ChildProcess): Promise<string> {
  const deadline = Date.now() + 8000;
  let lastError = 'Chrome 调试端口没有就绪';
  while (Date.now() < deadline) {
    if (chrome.exitCode !== null) {
      throw new Error(`Chrome 已退出，代码 ${chrome.exitCode}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      const body = await response.json() as { webSocketDebuggerUrl?: string };
      if (body.webSocketDebuggerUrl) {
        return body.webSocketDebuggerUrl;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await delay(50);
  }
  throw new Error(lastError);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('无法分配调试端口'));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}
