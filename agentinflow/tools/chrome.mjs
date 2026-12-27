// Opens an empty tab in a separate, invisible Chrome for the render tools.
// CHROME in the environment sets the path if it is not the usual Windows one.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

/**
 * @returns send: any DevTools command. run: evaluates in the page and returns
 * the value. close: ends the browser; always call it.
 */
export async function openChrome() {
    const chrome = spawn(CHROME, [
        '--headless=new', '--no-first-run', '--enable-gpu', '--hide-scrollbars', '--remote-debugging-port=0',
        `--user-data-dir=${mkdtempSync(join(tmpdir(), 'agentinflow-render-'))}`, 'about:blank'
    ]);
    try {
        const port = await new Promise((resolve, reject) => {
            chrome.once('error', reject);
            chrome.once('exit', () => reject(new Error('Chrome closed early')));
            chrome.stderr.on('data', (text) => {
                const found = String(text).match(/DevTools listening on ws:\/\/[\d.]+:(\d+)/);
                if (found) resolve(found[1]);
            });
        });
        const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        const socket = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            socket.onopen = resolve;
            socket.onerror = reject;
        });
        const waiting = new Map();
        let id = 0;
        socket.onmessage = ({ data }) => {
            const message = JSON.parse(data);
            waiting.get(message.id)?.(message);
            waiting.delete(message.id);
        };
        const send = async (method, params = {}) => {
            const answer = await new Promise((resolve) => {
                waiting.set(++id, resolve);
                socket.send(JSON.stringify({ id, method, params }));
            });
            if (answer.error) throw new Error(`${method}: ${answer.error.message}`);
            return answer.result;
        };
        const run = async (expression) => {
            const answer = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description);
            return answer.result.value;
        };
        return { send, run, close: () => chrome.kill() };
    } catch (error) {
        chrome.kill();
        throw error;
    }
}
