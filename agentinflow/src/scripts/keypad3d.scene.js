// The hero keypad as a real 3D object. Runs in key3d.worker.js; keypad3d.js is
// its half on the page.
//
//   in:  start { canvas, labels, view, scroll }, view, scroll, pointer, running
//   out: ready, page { p, glow, slammed }, say, stop
//
// Units: one key's cell is one world unit. The sizes below were first drawn in
// pixels, 92 to a cell, on a sheet 640 wide.
import {
    AdditiveBlending,
    BoxGeometry,
    Color,
    Group,
    MathUtils,
    Mesh,
    MeshStandardMaterial,
    PerspectiveCamera,
    PlaneGeometry,
    PointLight,
    Raycaster,
    Scene,
    ShadowMaterial,
    Vector2,
    Vector3
} from 'three';
import {
    CAP, DAYLIGHT, TRAVEL, TRAY, addSun, capGeometry, createLoop, flat, labelTexture, openRenderer, softSpot, spring,
    stepSpring, studio, trayGeometry
} from './key3d.js';

const { clamp, damp, degToRad, lerp, smoothstep } = MathUtils;

// --- Proportions -------------------------------------------------------------
const VIEWBOX = { x: 80, y: 90, w: 640 };
const PLATE_CENTRE = { x: 400, y: 289.6 };
// Pixels per world unit on that sheet: 92 / sin(isometric foreshortening).
const DRAWING_PPU = 92 / Math.sqrt(2 / 3);
const ISO_AZIMUTH = 45;
const ISO_ELEVATION = 35.264;

const TRAY_HALF = 1.16;

// In the order the page numbers them: WEB, AI, N8N, GO.
const KEYS = [
    { x: -0.57, z: -0.57 },
    { x: 0.43, z: -0.57 },
    { x: -0.57, z: 0.43 },
    { x: 0.43, z: 0.43, go: true }
];
const GO = 3;

const FOV = 20;
// How far off the camera starts, in world units, on every screen. Fixed so that
// the first frame always matches the still picture it takes over from.
const START_DISTANCE = 18.4;
// Where in the scroll GO goes down, and where it comes back up. Two values, so
// a scroll that stops right on the line cannot make it chatter.
const SLAM_AT = 0.6;
const RELEASE_AT = 0.54;
// On the way there the other three keys press themselves in turn, each held
// until the next. Listed in the order of KEYS.
const SCRIPT = [
    { from: 0.08, to: 0.23 },
    { from: 0.23, to: 0.38 },
    { from: 0.38, to: SLAM_AT }
];

// --- Camera path -------------------------------------------------------------
// Each value is read off a short list of [scroll, value] stops, eased between.
function along(stops, at) {
    let i = 1;
    while (i < stops.length - 1 && at > stops[i][0]) i++;
    const [from, a] = stops[i - 1];
    const [to, b] = stops[i];
    return lerp(a, b, smoothstep(at, from, to));
}

const PATH = {
    // Drops low and close beside the keys, then rises over GO as it lands.
    azimuth: [[0, ISO_AZIMUTH], [0.52, 57], [1, 68]],
    elevation: [[0, ISO_ELEVATION], [0.5, 21], [0.66, 30], [1, 47]],
    closeness: [[0, 0], [0.58, 0.94], [1, 1]],
    aim: [[0, 0], [0.5, 1], [1, 1]]
};

/**
 * Builds the scene and starts it.
 * @returns handlers for the messages the page sends afterwards
 */
export async function start({ canvas, labels, view: firstView, scroll: firstScroll }) {
    const renderer = openRenderer(canvas);
    const scene = new Scene();
    const camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
    scene.environment = studio(renderer);
    scene.environmentIntensity = DAYLIGHT.room;

    const sun = addSun(scene, 2.4);

    // --- Keypad ---
    const board = new Group();
    scene.add(board);

    const tray = new Mesh(
        trayGeometry(TRAY_HALF),
        new MeshStandardMaterial({ color: '#4b4b50', metalness: 0.7, roughness: 0.4 })
    );
    tray.castShadow = tray.receiveShadow = true;
    board.add(tray);

    const capShape = capGeometry();
    const touchShape = new BoxGeometry(CAP.half * 2, CAP.height, CAP.half * 2);
    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const keys = KEYS.map(({ x, z, go }, i) => {
        const map = labelTexture(labels.caps[i]);
        map.anisotropy = maxAnisotropy;
        const material = new MeshStandardMaterial({ map, roughness: go ? 0.4 : 0.52, metalness: 0 });
        if (go) {
            material.emissiveMap = labelTexture(labels.goLit);
            material.emissive = new Color('#ffffff');
            material.emissiveIntensity = 0;
        }
        const cap = new Mesh(capShape, material);
        cap.position.set(x, CAP.base, z);
        cap.castShadow = cap.receiveShadow = true;

        // Hover is tested against a box that never moves. Tested against the
        // cap itself, a cap that sinks slides out from under the pointer,
        // springs back, and flickers.
        const touch = new Mesh(touchShape);
        touch.position.set(x, CAP.base + CAP.height / 2, z);
        touch.visible = false;

        board.add(cap, touch);
        return { x, z, go, cap, touch, drop: spring(), nudge: 0 };
    });
    const go = keys[GO];

    // --- Light under GO ---
    const underlight = new PointLight('#c80f32', 0, 2.8, 1.5);
    underlight.position.set(go.x, 0.17, go.z);
    board.add(underlight);

    const wineSpot = softSpot([190, 26, 56]);
    const wellGlow = flat(1.9, wineSpot, TRAY.floor + 0.004, { blending: AdditiveBlending, opacity: 0 });
    wellGlow.position.x = go.x;
    wellGlow.position.z = go.z;
    board.add(wellGlow);

    // --- Ground ---
    const contact = flat(4.4, softSpot([0, 0, 0]), -0.004, { opacity: 0.85 });
    const spill = flat(5.6, wineSpot, -0.003, { blending: AdditiveBlending, opacity: 0 });
    spill.position.set(0.5, -0.003, 0.5);
    const shade = new Mesh(new PlaneGeometry(9, 9), new ShadowMaterial({ opacity: 0.45 }));
    shade.rotation.x = -Math.PI / 2;
    shade.position.y = -0.002;
    shade.receiveShadow = true;
    scene.add(contact, spill, shade);

    // --- Fitting the view to the page ---
    const view = { w: 1, h: 1, startPpu: 1, endPpu: 1, startX: 0, startY: 0 };
    // Sharp enough for any screen; past 2 it only costs battery.
    let pixelRatio = Math.min(firstView.pixelRatio, 2);
    let page = firstView;

    const measure = () => {
        const { width, height, art } = page;
        const scale = art.width / VIEWBOX.w;
        view.w = width;
        view.h = height;
        view.startPpu = DRAWING_PPU * scale;
        view.startX = art.left + (PLATE_CENTRE.x - VIEWBOX.x) * scale;
        view.startY = art.top + (PLATE_CENTRE.y - VIEWBOX.y) * scale;
        view.endPpu = Math.min(view.w * 0.56, view.h * 0.36) / (CAP.half * 2);
        camera.aspect = view.w / view.h;
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(view.w, view.h, false);
    };

    const aimEnd = new Vector3(go.x, CAP.base + CAP.height * 0.7, go.z);
    const aim = new Vector3();

    const placeCamera = (p, shake) => {
        const azimuth = degToRad(along(PATH.azimuth, p));
        const elevation = degToRad(along(PATH.elevation, p));
        const close = along(PATH.closeness, p);
        const onGo = along(PATH.aim, p);

        // Zoom multiplies rather than adds, so the approach feels even.
        const ppu = view.startPpu * Math.pow(view.endPpu / view.startPpu, close);
        const endDistance = view.h / (2 * Math.tan(degToRad(FOV / 2)) * view.endPpu);
        const distance = START_DISTANCE * Math.pow(endDistance / START_DISTANCE, close);
        camera.fov = 2 * MathUtils.radToDeg(Math.atan(view.h / (2 * distance * ppu)));
        aim.copy(aimEnd).multiplyScalar(onGo);
        aim.y += shake;
        camera.position.set(
            aim.x + distance * Math.cos(elevation) * Math.cos(azimuth),
            aim.y + distance * Math.sin(elevation),
            aim.z + distance * Math.cos(elevation) * Math.sin(azimuth)
        );
        camera.lookAt(aim);

        // Slides the picture so the aim point starts where the still picture has it
        // and ends in the middle of the screen, just above the line of text.
        const x = lerp(view.startX, view.w / 2, onGo);
        const y = lerp(view.startY, view.h * (view.w < view.h ? 0.48 : 0.5), onGo);
        camera.setViewOffset(view.w, view.h, view.w / 2 - x, view.h / 2 - y, view.w, view.h);
    };

    // --- Input ---
    const pointer = { at: new Vector2(), inside: false, down: false };
    let scrollTarget = firstScroll;

    const ray = new Raycaster();
    const touchBoxes = keys.map((k) => k.touch);
    const keyUnderPointer = () => {
        if (!pointer.inside) return null;
        ray.setFromCamera(pointer.at, camera);
        const hit = ray.intersectObjects(touchBoxes, false)[0];
        return hit ? keys.find((k) => k.touch === hit.object) : null;
    };

    // --- Motion ---
    let scroll = scrollTarget;
    let slammed = scroll > SLAM_AT;
    let glow = slammed ? 1 : 0;
    let flash = 0;
    let dusk = slammed ? 1 : 0;
    let time = 0;
    const lift = spring();
    const pitch = spring();
    const roll = spring();
    const lean = { x: 0, y: 0 };
    const shown = { p: -1, glow: -1, slammed: null, speaking: GO };

    if (slammed) go.drop.value = -TRAVEL;

    const land = (key, speed) => {
        // Bottoming out: the board takes the hit and the other caps hop.
        const force = clamp(speed / 9, 0, 1);
        lift.speed -= force * 1.1;
        pitch.speed += key.z * force * 0.9;
        roll.speed -= key.x * force * 0.9;
        for (const other of keys) if (other !== key) other.drop.speed += force * 2.3;
        if (key.go && slammed) flash = Math.max(flash, force);
    };

    const step = (dt, hovered) => {
        for (const key of keys) {
            let target = -key.nudge * TRAVEL;
            if (key === hovered) target = -TRAVEL * (pointer.down ? 1 : 0.6);
            if (key.go && slammed) target = -TRAVEL;
            stepSpring(key.drop, target, 520, 21, dt);
            if (key.drop.value < -TRAVEL) {
                const speed = -key.drop.speed;
                key.drop.value = -TRAVEL;
                key.drop.speed = speed * 0.18;
                if (speed > 2.5) land(key, speed);
            }
        }
        // The board gives a little towards whichever key is held.
        const weight = hovered ? (pointer.down ? 1 : 0.55) : 0;
        stepSpring(lift, 0, 260, 15, dt);
        stepSpring(pitch, weight * (hovered?.z ?? 0) * 0.05, 170, 14, dt);
        stepSpring(roll, -weight * (hovered?.x ?? 0) * 0.05, 170, 14, dt);
    };

    const draw = (dt) => {
        time += dt;
        // Follows the scroll a touch behind, which smooths a stepped wheel.
        scroll = damp(scroll, scrollTarget, 9, dt);
        if (Math.abs(scroll - scrollTarget) < 0.0004) scroll = scrollTarget;

        if (!slammed && scroll > SLAM_AT) {
            slammed = true;
            go.drop.speed = -11;
        } else if (slammed && scroll < RELEASE_AT) {
            slammed = false;
        }

        const scripted = SCRIPT.findIndex(({ from, to }) => scroll >= from && scroll < to);

        // A single ripple across the keys when the 3D arrives.
        for (const [i, key] of keys.entries()) {
            const t = (time - 0.7 - i * 0.13) / 0.2;
            key.nudge = i === scripted ? 1 : t > 0 && t < 1 ? 0.85 : 0;
        }

        const hovered = keyUnderPointer();
        // Stiff springs need small steps to stay stable on a slow frame.
        const steps = Math.ceil(dt / 0.006);
        for (let i = 0; i < steps; i++) step(dt / steps, hovered);

        // Free to turn while the hero is at rest, steady once the camera is in.
        const loose = 1 - smoothstep(scroll, 0, 0.5) * 0.82;
        lean.x = damp(lean.x, pointer.inside ? pointer.at.x : 0, 5, dt);
        lean.y = damp(lean.y, pointer.inside ? pointer.at.y : 0, 5, dt);
        const sway = Math.sin((time * Math.PI * 2) / 14) * 0.13;
        const yaw = (sway + lean.x * 0.42) * loose;
        const tip = -lean.y * 0.16 * loose;
        // The tip is towards the viewer, who stands on the diagonal.
        board.rotation.set(tip * Math.SQRT1_2 + pitch.value, yaw, -tip * Math.SQRT1_2 + roll.value, 'YXZ');
        // Raised just enough that a tipped corner clears the ground.
        board.position.y = lift.value + Math.abs(tip) * 0.9 + 0.001;
        for (const key of keys) key.cap.position.y = CAP.base + key.drop.value;

        // Light follows how far down GO really is.
        const pressed = clamp(-go.drop.value / TRAVEL, 0, 1);
        glow = damp(glow, slammed ? 1 : pressed * 0.55, slammed ? 14 : 7, dt);
        flash = damp(flash, 0, 3.2, dt);
        const light = glow + flash * 1.3;
        underlight.intensity = 0.2 + light * 1.7;
        wellGlow.material.opacity = 0.16 + Math.min(light, 1.4) * 0.6;
        spill.material.opacity = Math.min(light, 1.5) * 0.3;
        go.cap.material.emissiveIntensity = light * 0.85;

        // The room dims as GO lands. In full light the glow only turns the white
        // caps pink; in half light it reads as wine.
        dusk = damp(dusk, slammed ? 1 : 0, slammed ? 9 : 5, dt);
        sun.intensity = DAYLIGHT.sun * (1 - dusk * 0.72);
        scene.environmentIntensity = DAYLIGHT.room * (1 - dusk * 0.55);

        placeCamera(scroll, lift.value * 0.35);
        renderer.render(scene, camera);

        // The page around the canvas moves with this. Only sent when something
        // changed, so a hero at rest causes no work over there.
        const p = Math.round(scroll * 500) / 500;
        const g = Math.round(Math.min(light, 1.6) * 50) / 50;
        if (p !== shown.p || g !== shown.glow || slammed !== shown.slammed) {
            Object.assign(shown, { p, glow: g, slammed });
            postMessage({ type: 'page', p, glow: g, slammed });
        }
        // GO has the last word: it speaks when it is down, and at rest.
        const speaking = slammed ? GO : hovered ? keys.indexOf(hovered) : scripted >= 0 ? scripted : GO;
        if (speaking !== shown.speaking) postMessage({ type: 'say', key: (shown.speaking = speaking) });
    };

    // --- Running ---
    // Trades sharpness for speed on a machine that cannot keep up, and hands
    // back to the still picture if even that is not enough.
    const loop = createLoop(draw, () => {
        if (pixelRatio <= 1) return false;
        pixelRatio = Math.max(1, pixelRatio * 0.75);
        measure();
        return true;
    });

    measure();
    placeCamera(scroll, 0);
    canvas.addEventListener('webglcontextlost', () => postMessage({ type: 'stop' }));
    await renderer.compileAsync(scene, camera);
    draw(0);
    postMessage({ type: 'ready' });

    return {
        view(next) {
            page = next;
            measure();
            if (!loop.running) draw(0);
        },
        scroll(next) {
            scrollTarget = next;
        },
        pointer({ x, y, inside, down }) {
            pointer.at.set(x, y);
            pointer.inside = inside;
            pointer.down = down;
        },
        running: loop.run
    };
}
