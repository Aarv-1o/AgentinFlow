// The page's half of the 3D keypad. The scene itself is built and drawn in
// keypad3d.worker.js; this hands it the canvas, tells it what the visitor is
// doing, and applies what it sends back to the text around the keypad.

// --- Labels ------------------------------------------------------------------
// Painted here rather than in the worker, because the page has the typeface.
// Type of 15px on a cap 0.82 of a 92px cell wide.
const LABEL_SIZE = 15 / 92 / 0.82;

function paintCap(size, label, ground, ink) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const px = LABEL_SIZE * size;
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, size, size);
    ctx.font = `600 ${px}px Inter, system-ui, sans-serif`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${px * 0.08}px`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ink;
    // Half the letter spacing trails the last letter, so shift it back.
    ctx.fillText(label, size / 2 + px * 0.04, size / 2 + px * 0.04);
    return createImageBitmap(canvas, { imageOrientation: 'flipY' });
}

async function paintLabels() {
    // Not worth holding the keypad up for: past this it takes the fallback face.
    await Promise.race([
        document.fonts?.load('600 64px Inter', 'WEBAIN8GO'),
        new Promise((resolve) => setTimeout(resolve, 1500))
    ]);
    const [goLit, ...caps] = await Promise.all([
        // What lights up on GO: the letters fully, the cap itself faintly.
        paintCap(1024, 'GO', '#70273a', '#ffd9e0'),
        paintCap(512, 'WEB', '#eceef0', '#33383d'),
        paintCap(512, 'AI', '#eceef0', '#33383d'),
        paintCap(512, 'N8N', '#eceef0', '#33383d'),
        paintCap(1024, 'GO', '#9a3b4d', '#ffffff')
    ]);
    return { caps, goLit };
}

// How long the first live picture gets to arrive before the still one goes.
const SETTLE_MS = 150;

/**
 * Takes the hero over from the still picture.
 * @param {HTMLElement} hero the pinned section
 * @param {() => void} giveUp called if the 3D cannot run, to restore the still picture
 * @param {(key: number) => void} say told which key is speaking: WEB, AI, N8N, GO
 */
export async function mount(hero, giveUp, say) {
    const pin = hero.querySelector('.hero-pin');
    const canvas = hero.querySelector('.keypad-canvas');
    const still = hero.querySelector('.keypad');
    const line = hero.querySelector('.hero-line');
    if (!canvas.transferControlToOffscreen) throw new Error('No OffscreenCanvas');

    const labels = await paintLabels();
    const worker = new Worker(new URL('./keypad3d.worker.js', import.meta.url), { type: 'module' });
    const send = (type, value) => worker.postMessage({ type, value });

    // --- What the page tells the scene ---
    const readView = () => {
        const box = pin.getBoundingClientRect();
        const art = still.getBoundingClientRect();
        return {
            width: pin.clientWidth,
            height: pin.clientHeight,
            pixelRatio: window.devicePixelRatio || 1,
            // Where the still picture sits, so the 3D can start exactly on top of it.
            art: { left: art.left - box.left, top: art.top - box.top, width: art.width }
        };
    };
    // How far the line has to go to stand at the foot of the screen, which is
    // where it ends up. On a tall phone it starts well above that.
    const placeLine = () => {
        const foot = pin.clientHeight - parseFloat(getComputedStyle(pin).paddingBottom);
        pin.style.setProperty('--drop', `${Math.max(0, foot - line.offsetTop - line.offsetHeight)}px`);
    };
    const readScroll = () => {
        const range = hero.offsetHeight - pin.offsetHeight;
        return range > 0 ? Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / range)) : 0;
    };

    const events = new AbortController();
    const listen = (target, type, handler) =>
        target.addEventListener(type, handler, { passive: true, signal: events.signal });

    const pointer = { x: 0, y: 0, inside: false, down: false };
    const point = (change, e) => {
        if (e) {
            const box = pin.getBoundingClientRect();
            pointer.x = ((e.clientX - box.left) / box.width) * 2 - 1;
            pointer.y = 1 - ((e.clientY - box.top) / box.height) * 2;
        }
        send('pointer', Object.assign(pointer, change));
    };
    // A finger that is moving is scrolling, not pointing.
    listen(pin, 'pointermove', (e) => point({ inside: e.pointerType !== 'touch' || pointer.down }, e));
    listen(pin, 'pointerdown', (e) => point({ inside: true, down: true }, e));
    listen(pin, 'pointerleave', () => point({ inside: false, down: false }));
    const release = (e) => {
        if (pointer.down) point({ down: false, inside: pointer.inside && e.pointerType !== 'touch' });
    };
    listen(window, 'pointerup', release);
    listen(window, 'pointercancel', release);

    // Nothing is drawn while the hero is off screen or the tab is in the back.
    let onScreen = true;
    const run = () => {
        // The page may have moved a long way since the last frame.
        send('scroll', readScroll());
        send('running', onScreen && !document.hidden);
    };
    const watcher = new IntersectionObserver((entries) => {
        onScreen = entries.at(-1).isIntersecting;
        run();
    });
    const resizer = new ResizeObserver(() => {
        placeLine();
        send('view', readView());
        send('scroll', readScroll());
    });

    const stop = () => {
        worker.terminate();
        events.abort();
        watcher.disconnect();
        resizer.disconnect();
        pin.classList.remove('is-go');
        giveUp();
    };

    // --- What the scene tells the page ---
    worker.onerror = stop;
    worker.onmessage = ({ data }) => {
        if (data.type === 'page') {
            pin.style.setProperty('--p', data.p);
            pin.style.setProperty('--glow', data.glow);
            pin.classList.toggle('is-go', data.slammed);
        } else if (data.type === 'say') {
            say(data.key);
        } else if (data.type === 'ready') {
            // The first picture is drawn but may not have reached the screen, and
            // taking the still one away before it does makes the keypad blink.
            setTimeout(() => {
                hero.classList.add('is-live');
                send('scroll', readScroll());
                watcher.observe(pin);
                resizer.observe(pin);
            }, SETTLE_MS);
            listen(window, 'scroll', () => onScreen && send('scroll', readScroll()));
            listen(document, 'visibilitychange', run);
        } else if (data.type === 'stop') {
            stop();
        }
    };
    listen(window.matchMedia('(prefers-reduced-motion: reduce)'), 'change', stop);

    const surface = canvas.transferControlToOffscreen();
    worker.postMessage(
        { type: 'start', canvas: surface, labels, view: readView(), scroll: readScroll() },
        [surface, ...labels.caps, labels.goLit]
    );
}
