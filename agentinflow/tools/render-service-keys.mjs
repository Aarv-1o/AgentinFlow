// Renders the WEB, AI and N8N keys of the services panel to public/img/key-*.webp.
//
//   node tools/render-service-keys.mjs
//
// They are the hero's keys: the shape, the studio and the label painting are
// read out of the hero's own scripts, so the two cannot drift apart. Run it
// again after changing any of those. Needs Google Chrome, see chrome.mjs.
//
// A sheet is a grid of frames, COLUMNS wide:
//   0 to TUMBLE - 1                  the key alone, turning as it falls
//   TUMBLE to TUMBLE + PRESS - 1     the key in its tray, from up to pressed
// key-tray.webp is the empty tray, one frame for each key.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { openChrome } from './chrome.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FRAME = { w: 340, h: 300 };
const COLUMNS = 7;
const TUMBLE = 14;
const PRESS = 7;
// Turned a little towards the middle, as three keys in a row would look to
// someone standing in front of the second.
const KEYS = [
    { name: 'web', label: 'WEB', turn: 16 },
    { name: 'ai', label: 'AI', turn: 0 },
    { name: 'n8n', label: 'N8N', turn: -16 }
];

const between = (text, from, to) => {
    const a = text.indexOf(from);
    const b = text.indexOf(to, a);
    if (a < 0 || b < 0) throw new Error(`The hero's script changed: no "${a < 0 ? from : to}"`);
    return text.slice(a, b);
};
const hero = readFileSync(join(ROOT, 'src/scripts/keypad3d.worker.js'), 'utf8').replace(/\r\n/g, '\n');
const labels = readFileSync(join(ROOT, 'src/scripts/keypad3d.js'), 'utf8').replace(/\r\n/g, '\n');
const trayHalf = 'TRAY = { half: 1.16';
if (!hero.includes(trayHalf)) throw new Error("The hero's tray changed size");

const scene = `
${between(hero, 'import {', "} from 'three';").trimEnd()},
    BackSide
} from 'three';
${between(hero, 'const { clamp', '// --- Springs').replace(trayHalf, 'TRAY = { half: 0.555')}
${between(labels, 'const LABEL_SIZE', 'async function paintLabels')}

const FRAME = ${JSON.stringify(FRAME)};
const UNITS_ACROSS = 1.86;

// GO's light on the walls of a key: strongest at the foot, gone by the top. The
// cap's texture is laid on from above, so the walls are its outer ring. Real
// lamps this close show as dots.
const footlight = () => {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
        const x = Math.abs((i % size) / size - 0.5);
        const y = Math.abs(Math.floor(i / size) / size - 0.5);
        // Rounded like the key, so the light turns the corners with it.
        const out = Math.pow(x ** 8 + y ** 8, 1 / 8);
        const light = smoothstep(out, CAP.topHalf / CAP.half / 2 + 0.005, 0.51);
        image.data.set([190 * light, 14 * light, 44 * light, 255], i * 4);
    }
    ctx.putImageData(image, 0, 0);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
};

window.render = async (name, label, turn) => {
    await document.fonts.load('600 64px Inter', label);
    const canvas = document.createElement('canvas');
    const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(2);
    renderer.setSize(FRAME.w, FRAME.h, false);
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;

    const scene = new Scene();
    scene.environment = studio(renderer);
    const sun = new DirectionalLight('#ffffff', 1);
    sun.position.set(3.4, 6, -1.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 5;
    sun.shadow.normalBias = 0.02;
    sun.shadow.bias = -0.0005;
    Object.assign(sun.shadow.camera, { left: -1.4, right: 1.4, top: 1.4, bottom: -1.4, near: 1, far: 14 });
    scene.add(sun);

    // The hero's camera looks in from the corner, so a key turned by the same
    // 45 degrees faces it, with the light still falling as it does up there.
    const board = new Group();
    board.rotation.y = degToRad(ISO_AZIMUTH + turn);
    scene.add(board);

    const tray = new Mesh(trayGeometry(), new MeshStandardMaterial({ color: '#4b4b50', metalness: 0.7, roughness: 0.4 }));
    tray.castShadow = tray.receiveShadow = true;
    board.add(tray);

    const map = labelTexture(await paintCap(1024, label, '#eceef0', '#33383d'));
    map.anisotropy = 8;
    const cap = new Mesh(capGeometry(), new MeshStandardMaterial({
        map, roughness: 0.52, metalness: 0, emissive: new Color('#ffffff'), emissiveMap: footlight(), emissiveIntensity: 0
    }));
    cap.castShadow = cap.receiveShadow = true;
    // Hollow, as real ones are. It shows while the key is upside down.
    cap.add(new Mesh(cap.geometry, new MeshStandardMaterial({ color: '#b9bbbf', roughness: 0.7, side: BackSide })));
    // Turned about its own middle, not its foot.
    const pivot = new Group();
    cap.position.y = -CAP.height / 2;
    pivot.add(cap);
    board.add(pivot);

    // The light down in the tray, on its floor.
    const well = new Mesh(
        new PlaneGeometry(0.88, 0.88),
        new MeshBasicMaterial({ color: '#c0183a', transparent: true, blending: AdditiveBlending, opacity: 0 })
    );
    well.rotation.x = -Math.PI / 2;
    well.position.y = TRAY.floor + 0.004;
    board.add(well);
    const lamp = new PointLight('#c80f32', 0, 2, 1.5);
    lamp.position.y = 0.17;
    board.add(lamp);

    const camera = new PerspectiveCamera(FOV, FRAME.w / FRAME.h, 0.1, 100);
    const distance = (UNITS_ACROSS * FRAME.h) / FRAME.w / (2 * Math.tan(degToRad(FOV / 2)));
    const azimuth = degToRad(ISO_AZIMUTH);
    const elevation = degToRad(36);
    const aim = new Vector3(0, 0.27, 0);
    camera.position.set(
        distance * Math.cos(elevation) * Math.cos(azimuth),
        aim.y + distance * Math.sin(elevation),
        distance * Math.cos(elevation) * Math.sin(azimuth)
    );
    camera.lookAt(aim);

    const shoot = ({ showTray = false, showCap = false, spin = 0, press = 0 }) => {
        tray.visible = showTray;
        pivot.visible = showCap;
        // Less than a whole turn, slowing as it straightens up to land.
        pivot.rotation.set(spin * -2.5, spin * 1.5, spin * 0.9);
        pivot.position.y = CAP.base + CAP.height / 2 - press * TRAVEL;
        // The room dims as the light comes up, the way it does for GO.
        sun.intensity = DAYLIGHT.sun * (1 - press * 0.6);
        scene.environmentIntensity = DAYLIGHT.room * (1 - press * 0.5);
        cap.material.emissiveIntensity = press * 1.25;
        well.material.opacity = press * 0.5;
        lamp.intensity = press * 0.9;
        renderer.render(scene, camera);
        const out = document.createElement('canvas');
        out.width = FRAME.w;
        out.height = FRAME.h;
        const ctx = out.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, 0, 0, FRAME.w, FRAME.h);
        return out.toDataURL('image/png');
    };

    const frames = [];
    for (let i = 0; i < ${TUMBLE}; i++) {
        frames.push(shoot({ showCap: true, spin: 1 - i / ${TUMBLE - 1} }));
    }
    for (let i = 0; i < ${PRESS}; i++) {
        frames.push(shoot({ showCap: true, showTray: true, press: i / ${PRESS - 1} }));
    }
    const empty = shoot({ showTray: true });
    renderer.dispose();
    return { frames, empty };
};
window.ready = true;
`;

const page = `<!DOCTYPE html>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@600&display=block">
<script type="importmap">{"imports":{"three":"/three/three.module.js"}}</script>
<script type="module">${scene}</script>`;

const server = createServer((request, response) => {
    const file = request.url.match(/^\/three\/([\w.]+\.js)$/)?.[1];
    if (file) {
        response.setHeader('content-type', 'text/javascript');
        response.end(readFileSync(join(ROOT, 'node_modules/three/build', file)));
    } else {
        response.setHeader('content-type', 'text/html');
        response.end(request.url === '/' ? page : '');
    }
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));

const { send, run, close } = await openChrome();
try {
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    const giveUpAt = Date.now() + 20000;
    while (!(await run('window.ready === true'))) {
        if (Date.now() > giveUpAt) throw new Error('The scene did not load');
        await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const png = (url) => Buffer.from(url.split(',')[1], 'base64');
    const save = async (name, images, columns) => {
        const rows = Math.ceil(images.length / columns);
        const file = join(ROOT, `public/img/${name}.webp`);
        const { size } = await sharp({
            create: { width: FRAME.w * columns, height: FRAME.h * rows, channels: 4, background: '#0000' }
        })
            .composite(images.map((url, i) => ({
                input: png(url),
                left: (i % columns) * FRAME.w,
                top: Math.floor(i / columns) * FRAME.h
            })))
            .webp({ quality: 78, alphaQuality: 80, effort: 6 })
            .toFile(file);
        console.log(`${name}.webp`, `${Math.round(size / 1024)} KB`);
    };

    const trays = [];
    for (const { name, label, turn } of KEYS) {
        const { frames, empty } = await run(`render(${JSON.stringify(name)}, ${JSON.stringify(label)}, ${turn})`);
        await save(`key-${name}`, frames, COLUMNS);
        trays.push(empty);
    }
    await save('key-tray', trays, KEYS.length);
} finally {
    close();
    server.close();
}
