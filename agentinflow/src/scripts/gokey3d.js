// The page's half of the GO key at the end of the home page. The scene itself is
// gokey3d.scene.js, in a worker; this tells it where the visitor is and what
// they are doing, and passes its light on to the section around it.
import { labelFont, paintGo, paintGoLit } from './key3d.labels.js';

// Where the key's place is on screen, 0 top to 1 bottom, as it starts down and
// when it is in.
const STARTS_AT = 1.05;
const LANDS_AT = 0.66;

/**
 * Brings the key to life.
 * @param {HTMLElement} section
 * @param {() => void} giveUp called if the 3D cannot run, to bring back the picture
 * @returns {Promise<{ hold: (depth: number) => void, slam: () => Promise<void>, release: () => void }>}
 */
export async function mount(section, giveUp) {
    const canvas = section.querySelector('.go-canvas');
    const slot = section.querySelector('.go-key');
    if (!canvas.transferControlToOffscreen) throw new Error('No OffscreenCanvas');

    await labelFont('GO');
    const [cap, lit] = await Promise.all([paintGo(), paintGoLit()]);
    const worker = new Worker(new URL('./key3d.worker.js', import.meta.url), { type: 'module' });
    const send = (type, value) => worker.postMessage({ type, value });

    const readView = () => {
        const box = canvas.getBoundingClientRect();
        const place = slot.getBoundingClientRect();
        return {
            width: canvas.clientWidth,
            height: canvas.clientHeight,
            pixelRatio: window.devicePixelRatio || 1,
            slot: {
                x: place.left - box.left + place.width / 2,
                y: place.top - box.top + place.height / 2,
                width: place.width
            }
        };
    };
    const readApproach = () => {
        const place = slot.getBoundingClientRect();
        const at = (place.top + place.height / 2) / window.innerHeight;
        // Near the end of the page a tall screen runs out of scroll. It has to
        // be in by then, wherever that leaves it.
        const left = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
        const lands = Math.max(LANDS_AT, at - left / window.innerHeight + 0.04);
        return Math.min(1, Math.max(0, (STARTS_AT - at) / Math.max(0.05, STARTS_AT - lands)));
    };

    const events = new AbortController();
    const listen = (target, type, handler) =>
        target.addEventListener(type, handler, { passive: true, signal: events.signal });
    listen(section, 'pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        const place = slot.getBoundingClientRect();
        const reach = section.clientWidth / 2;
        const from = (at, middle) => Math.min(1, Math.max(-1, (at - middle) / reach));
        send('pointer', {
            x: from(e.clientX, place.left + place.width / 2),
            y: -from(e.clientY, place.top + place.height / 2)
        });
    });
    listen(section, 'pointerleave', () => send('pointer', { x: 0, y: 0 }));

    // Nothing is drawn while it is off screen or the tab is in the back.
    let onScreen = false;
    const run = () => {
        send('approach', readApproach());
        send('running', onScreen && !document.hidden);
    };
    const watcher = new IntersectionObserver((entries) => {
        onScreen = entries.at(-1).isIntersecting;
        run();
    });
    const resizer = new ResizeObserver(() => {
        send('view', readView());
        send('approach', readApproach());
    });

    let landed = null;
    const stop = () => {
        worker.terminate();
        events.abort();
        watcher.disconnect();
        resizer.disconnect();
        landed?.();
        giveUp();
    };
    listen(window.matchMedia('(prefers-reduced-motion: reduce)'), 'change', stop);

    const ready = new Promise((resolve) => {
        worker.onerror = stop;
        worker.onmessage = ({ data }) => {
            if (data.type === 'page') section.style.setProperty('--glow', data.glow);
            else if (data.type === 'landed') landed?.();
            else if (data.type === 'stop') stop();
            else if (data.type === 'ready') {
                watcher.observe(canvas);
                resizer.observe(canvas);
                resizer.observe(slot);
                listen(window, 'scroll', () => onScreen && send('approach', readApproach()));
                listen(document, 'visibilitychange', run);
                resolve();
            }
        };
    });
    const surface = canvas.transferControlToOffscreen();
    worker.postMessage(
        { type: 'start', scene: 'go', canvas: surface, labels: { cap, lit }, view: readView(), approach: readApproach() },
        [surface, cap, lit]
    );
    await ready;

    return {
        hold: (depth) => send('hold', depth),
        /** All the way down. Done once it has hit the bottom. */
        slam: () =>
            new Promise((resolve) => {
                landed = resolve;
                send('slam');
            }),
        release: () => send('release')
    };
}
