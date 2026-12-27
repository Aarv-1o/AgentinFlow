// Photographs the live 3D on the built home page, for the still pictures that
// stand in for it: src/assets/hero-keypad*.webp and go-key.webp.
//
//   npm run build && node tools/render-stills.mjs
//
// The hero's keypad is held on its very first frame, so what is shown before the
// 3D starts is what the 3D starts on. The GO key is taken once it has landed.
// Run it again after any change to how either looks at rest.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { openChrome } from './chrome.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

const server = createServer((request, response) => {
    let file = join(DIST, new URL(request.url, 'http://x').pathname);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    response.end(readFileSync(file));
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));

const { send, run, close } = await openChrome();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (condition, otherwise) => {
    const giveUpAt = Date.now() + 20000;
    while (!(await run(condition))) {
        if (Date.now() > giveUpAt) throw new Error(otherwise);
        await pause(100);
    }
};

/** Takes the box of one element, with nothing in the picture but the canvas. */
async function photograph(canvas, box, sizes) {
    await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    const clip = await run(`(() => {
        const style = document.createElement('style');
        style.textContent = \`* { background: none !important; }
            body * { visibility: hidden !important; }
            *::before, *::after { display: none !important; }
            ${canvas} { visibility: visible !important; }\`;
        document.head.append(style);
        const box = document.querySelector('${box}').getBoundingClientRect();
        return { x: box.left + scrollX, y: box.top + scrollY, width: box.width, height: box.height, scale: 1 };
    })()`);
    await pause(300);
    const { data } = await send('Page.captureScreenshot', { clip, format: 'png' });
    for (const [name, width] of sizes) {
        const file = join(ROOT, `src/assets/${name}.webp`);
        const { size, height } = await sharp(Buffer.from(data, 'base64'))
            .resize({ width })
            .webp({ quality: 84, alphaQuality: 90, effort: 6 })
            .toFile(file);
        console.log(`${name}.webp`, `${width}x${height}`, `${Math.round(size / 1024)} KB`);
    }
}

try {
    const url = `http://127.0.0.1:${server.address().port}/`;
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });

    // The scene only runs once it is told the hero is on screen. Never told, it
    // stays on the frame it was built with.
    const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
        source: 'window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };'
    });
    await send('Page.navigate', { url });
    await until(`document.querySelector('.hero')?.classList.contains('is-live')`, 'The 3D keypad did not start');
    await photograph('.keypad-canvas', '.still', [['hero-keypad', 1216], ['hero-keypad-small', 700]]);

    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await send('Page.navigate', { url: `${url}#contact` });
    await send('Page.reload');
    await until(`document.querySelector('.cta')?.classList.contains('is-live')`, 'The GO key did not start');
    await run(`document.querySelector('.go-key').scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await pause(3000);
    await photograph('.go-canvas', '.go-key', [['go-key', 800]]);
} finally {
    close();
    server.close();
}
