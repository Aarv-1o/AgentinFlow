// Takes the still picture of the hero's keypad: src/assets/hero-keypad*.webp.
//
//   npm run build && node tools/render-hero-keypad.mjs
//
// It opens the built home page, holds the live 3D keypad on its very first frame
// and photographs that, so what is shown before the 3D starts is what the 3D
// starts on. Run it again after any change to how the keypad looks at rest.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { openChrome } from './chrome.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const SIZES = [['hero-keypad', 1216], ['hero-keypad-small', 700]];

const server = createServer((request, response) => {
    let file = join(DIST, new URL(request.url, 'http://x').pathname);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    response.end(readFileSync(file));
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));

const { send, run, close } = await openChrome();
try {
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
    // The scene only runs once it is told the hero is on screen. Never told, it
    // stays on the frame it was built with.
    await send('Page.addScriptToEvaluateOnNewDocument', {
        source: 'window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };'
    });
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    const giveUpAt = Date.now() + 20000;
    while (!(await run(`document.querySelector('.hero')?.classList.contains('is-live')`))) {
        if (Date.now() > giveUpAt) throw new Error('The 3D keypad did not start');
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    // Everything but the canvas out of the way, and nothing behind it.
    await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    const clip = await run(`(() => {
        const style = document.createElement('style');
        style.textContent = \`* { background: none !important; }
            body * { visibility: hidden !important; }
            .hero-pin::before, .hero-pin::after { display: none !important; }
            .keypad-canvas { visibility: visible !important; }\`;
        document.head.append(style);
        const still = document.querySelector('.still').getBoundingClientRect();
        return { x: still.left, y: still.top, width: still.width, height: still.height, scale: 1 };
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const { data } = await send('Page.captureScreenshot', { clip, format: 'png' });
    for (const [name, width] of SIZES) {
        const file = join(ROOT, `src/assets/${name}.webp`);
        const { size, height } = await sharp(Buffer.from(data, 'base64'))
            .resize({ width })
            .webp({ quality: 84, alphaQuality: 90, effort: 6 })
            .toFile(file);
        console.log(`${name}.webp`, `${width}x${height}`, `${Math.round(size / 1024)} KB`);
    }
} finally {
    close();
    server.close();
}
