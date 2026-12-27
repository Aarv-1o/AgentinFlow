// The hero keypad as a real 3D object, drawn in a worker.
//
// Building a 3D scene takes long enough to freeze a phone if it happens on the
// page's own thread. In here it cannot: the page keeps scrolling and answering
// taps however busy this is. The price is that there is no DOM. keypad3d.js is
// the other half, which watches the page, sends what it sees, and applies what
// comes back.
//
//   in:  start { canvas, labels, view, scroll }, view, scroll, pointer, running
//   out: ready, page { p, glow, slammed }, say, stop
//
// Units: one key's cell is one world unit. The sizes below were first drawn in
// pixels, 92 to a cell, on a sheet 640 wide.
import {
    AdditiveBlending,
    BoxGeometry,
    BufferGeometry,
    CanvasTexture,
    Color,
    DirectionalLight,
    Float32BufferAttribute,
    Group,
    MathUtils,
    Mesh,
    MeshBasicMaterial,
    MeshStandardMaterial,
    NeutralToneMapping,
    PCFShadowMap,
    PerspectiveCamera,
    PlaneGeometry,
    PMREMGenerator,
    PointLight,
    Raycaster,
    Scene,
    ShadowMaterial,
    SRGBColorSpace,
    Texture,
    Vector2,
    Vector3,
    WebGLRenderer
} from 'three';

const { clamp, damp, degToRad, lerp, smoothstep } = MathUtils;

// --- Proportions -------------------------------------------------------------
const VIEWBOX = { x: 80, y: 90, w: 640 };
const PLATE_CENTRE = { x: 400, y: 289.6 };
// Pixels per world unit on that sheet: 92 / sin(isometric foreshortening).
const DRAWING_PPU = 92 / Math.sqrt(2 / 3);
const ISO_AZIMUTH = 45;
const ISO_ELEVATION = 35.264;

const TRAY = { half: 1.16, height: 26 / 92, rim: 0.1, floor: 0.045 };
const CAP = { half: 0.41, topHalf: 0.305, height: 42 / 92, base: 19 / 92 };
const TRAVEL = 0.135;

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
const WINE = '#8e2039';
const DAYLIGHT = { sun: 2.2, room: 0.7 };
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

// --- Geometry ----------------------------------------------------------------
// Every solid here is a stack of rounded squares joined into one skin. `rings`
// run from the bottom outside edge, up, over and in to the centre.
function loft(rings, uvSpan) {
    const ARC = 8;
    const sides = 4 * (ARC + 1);
    const position = [];
    const uv = [];
    const index = [];

    for (const { half, radius, y } of rings) {
        const r = Math.min(radius, half);
        for (let corner = 0; corner < 4; corner++) {
            const mid = (corner + 0.5) * (Math.PI / 2);
            const cx = Math.sign(Math.cos(mid)) * (half - r);
            const cz = Math.sign(Math.sin(mid)) * (half - r);
            for (let i = 0; i <= ARC; i++) {
                const a = (corner + i / ARC) * (Math.PI / 2);
                const x = cx + r * Math.cos(a);
                const z = cz + r * Math.sin(a);
                position.push(x, y, z);
                // Flat projection from above, which is what lets a label be
                // painted straight onto the cap.
                uv.push(x / uvSpan + 0.5, 0.5 - z / uvSpan);
            }
        }
    }

    for (let ring = 0; ring < rings.length - 1; ring++) {
        for (let i = 0; i < sides; i++) {
            const a = ring * sides + i;
            const b = ring * sides + ((i + 1) % sides);
            index.push(a, a + sides, b, b, a + sides, b + sides);
        }
    }

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
}

function capGeometry() {
    const { half, topHalf, height } = CAP;
    const edge = 0.055;
    const dish = 0.032;
    const lean = Math.atan((half - topHalf) / height);
    const rings = [{ half: half - 0.02, radius: 0.1, y: 0 }];

    // Straight wall, with extra rings at its ends so the shading stays flat
    // along it and only turns at the rounded edge.
    const wallTop = topHalf + edge * (Math.cos(lean) - 1) + 0.012;
    const wallTopY = height - edge + edge * Math.sin(lean);
    for (const t of [0.03, 0.08, 0.5, 0.92, 1]) {
        rings.push({ half: lerp(half, wallTop, t), radius: 0.1, y: wallTopY * t });
    }

    const inner = wallTop - edge * Math.cos(lean);
    for (let i = 1; i <= 6; i++) {
        const a = lerp(lean, Math.PI / 2, i / 6);
        rings.push({
            half: inner + edge * Math.cos(a),
            radius: 0.1,
            y: height - edge + edge * Math.sin(a)
        });
    }

    // The top is dished, the way a real cap is shaped for a fingertip.
    for (let i = 1; i <= 10; i++) {
        const t = 1 - i / 10;
        rings.push({
            half: Math.max(inner * t, 0.0005),
            radius: 0.1 * t,
            y: height - dish * (1 - t * t)
        });
    }
    return loft(rings, half * 2);
}

function trayGeometry() {
    const { half, height, rim, floor } = TRAY;
    const edge = 0.028;
    const radius = 0.17;
    const well = half - rim;
    const wellRadius = 0.11;
    const rings = [
        { half: half - 0.03, radius, y: 0 },
        { half, radius, y: 0.03 },
        { half, radius, y: 0.05 },
        { half: half - 0.015, radius, y: height - edge - 0.015 }
    ];
    for (let i = 0; i <= 5; i++) {
        const a = (i / 5) * (Math.PI / 2);
        rings.push({ half: half - 0.015 - edge + edge * Math.cos(a), radius, y: height - edge + edge * Math.sin(a) });
    }
    for (let i = 0; i <= 4; i++) {
        const a = (i / 4) * (Math.PI / 2);
        rings.push({ half: well + 0.02 - 0.02 * Math.sin(a), radius: wellRadius, y: height - 0.02 + 0.02 * Math.cos(a) });
    }
    rings.push(
        { half: well, radius: wellRadius, y: height - 0.035 },
        { half: well, radius: wellRadius, y: floor + 0.01 },
        { half: well - 0.01, radius: wellRadius, y: floor },
        { half: well - 0.03, radius: wellRadius, y: floor },
        { half: 0.0005, radius: 0, y: floor }
    );
    return loft(rings, half * 2);
}

// --- Painted textures --------------------------------------------------------
// The page paints the labels, because that is where the typeface is loaded.
// They arrive already flipped: WebGL cannot flip a bitmap on the way in.
function labelTexture(bitmap) {
    const texture = new Texture(bitmap);
    texture.colorSpace = SRGBColorSpace;
    texture.flipY = false;
    texture.needsUpdate = true;
    return texture;
}

function softSpot([r, g, b]) {
    const size = 256;
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d');
    const fill = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    // Eased stops: a plain two-stop fade shows its edge as a ring.
    for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const fade = (1 - t) * (1 - t) * (1 + 2 * t);
        fill.addColorStop(t, `rgba(${r},${g},${b},${fade.toFixed(3)})`);
    }
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, size, size);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

// A small dark studio, only ever seen as reflections: one big soft light over
// the back right, a cool strip at the left, a wine one low at the front.
function studio(renderer) {
    const room = new Scene();
    room.background = new Color('#17171a');
    const panel = (colour, strength, [w, h], at) => {
        const mesh = new Mesh(
            new PlaneGeometry(w, h),
            new MeshBasicMaterial({ color: new Color(colour).multiplyScalar(strength), side: 2 })
        );
        mesh.position.set(...at);
        mesh.lookAt(0, 0, 0);
        room.add(mesh);
    };
    panel('#ffffff', 7, [7, 5], [4, 7, -4]);
    panel('#dfe8f2', 3.2, [2, 7], [-8, 3, 1]);
    panel('#f3f5f8', 3.4, [9, 4], [1, 4, 9]);
    panel(WINE, 5, [6, 1.6], [7, 0.6, 5]);

    const generator = new PMREMGenerator(renderer);
    const target = generator.fromScene(room, 0.03);
    generator.dispose();
    room.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose();
    });
    return target.texture;
}

// --- Springs -----------------------------------------------------------------
const spring = (value = 0) => ({ value, speed: 0 });

function stepSpring(s, target, stiffness, damping, dt) {
    s.speed += (stiffness * (target - s.value) - damping * s.speed) * dt;
    s.value += s.speed * dt;
}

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
async function start({ canvas, labels, view: firstView, scroll: firstScroll }) {
    // The caveat flag refuses a browser that would draw in software, which is
    // worse than the still picture it would replace.
    const context = canvas.getContext('webgl2', {
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: true
    });
    if (!context) throw new Error('No hardware WebGL');
    // Some software renderers get past the flag, but they do give their name.
    const info = context.getExtension('WEBGL_debug_renderer_info');
    const card = info ? context.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
    if (/swiftshader|llvmpipe|basic render/i.test(card)) throw new Error('No hardware WebGL');

    const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;

    const scene = new Scene();
    const camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
    scene.environment = studio(renderer);
    scene.environmentIntensity = DAYLIGHT.room;

    const sun = new DirectionalLight('#ffffff', DAYLIGHT.sun);
    sun.position.set(3.4, 6, -1.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.radius = 5;
    sun.shadow.normalBias = 0.02;
    sun.shadow.bias = -0.0005;
    Object.assign(sun.shadow.camera, { left: -2.4, right: 2.4, top: 2.4, bottom: -2.4, near: 1, far: 14 });
    scene.add(sun);

    // --- Keypad ---
    const board = new Group();
    scene.add(board);

    const tray = new Mesh(
        trayGeometry(),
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

    const flat = (size, texture, y, extra) => {
        const mesh = new Mesh(
            new PlaneGeometry(size, size),
            new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, ...extra })
        );
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = y;
        return mesh;
    };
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
    let frame = 0;
    let last = 0;
    let running = false;
    const pace = { frames: 0, total: 0 };

    // Trades sharpness for speed on a machine that cannot keep up, and hands
    // back to the still picture if even that is not enough.
    const watchPace = (ms) => {
        // Judged over two seconds rather than a number of frames: the slower
        // the machine, the longer it would otherwise be left struggling.
        pace.frames++;
        pace.total += ms;
        if (pace.total < 2000) return;
        const average = pace.total / pace.frames;
        pace.frames = pace.total = 0;
        if (average > 50 && pixelRatio <= 1) postMessage({ type: 'stop' });
        else if (average > 25 && pixelRatio > 1) {
            pixelRatio = Math.max(1, pixelRatio * 0.75);
            measure();
        }
    };

    const tick = (now) => {
        frame = requestAnimationFrame(tick);
        const ms = now - last;
        last = now;
        draw(clamp(ms / 1000, 0, 0.05));
        watchPace(ms);
    };
    const run = () => {
        cancelAnimationFrame(frame);
        frame = 0;
        if (!running) return;
        last = performance.now();
        pace.frames = pace.total = 0;
        frame = requestAnimationFrame(tick);
    };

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
            if (!frame) draw(0);
        },
        scroll(next) {
            scrollTarget = next;
        },
        pointer({ x, y, inside, down }) {
            pointer.at.set(x, y);
            pointer.inside = inside;
            pointer.down = down;
        },
        running(next) {
            running = next;
            run();
        }
    };
}

// Messages that land while the scene is still being built wait their turn.
let scene3d;
onmessage = async ({ data }) => {
    if (data.type === 'start') {
        scene3d = start(data);
        scene3d.catch(() => postMessage({ type: 'stop' }));
        return;
    }
    (await scene3d)[data.type](data.value);
};
