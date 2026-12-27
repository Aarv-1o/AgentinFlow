// What the 3D scenes share: the shape of a key and its tray, the studio light
// they stand in, and how a scene is opened and kept running.
//
// Units: one key's cell on the hero's keypad is one world unit.
import {
    BufferGeometry,
    CanvasTexture,
    Color,
    DirectionalLight,
    Float32BufferAttribute,
    MathUtils,
    Mesh,
    MeshBasicMaterial,
    NeutralToneMapping,
    PCFShadowMap,
    PlaneGeometry,
    PMREMGenerator,
    Scene,
    SRGBColorSpace,
    Texture,
    WebGLRenderer
} from 'three';

const { clamp, lerp } = MathUtils;

export const TRAY = { height: 26 / 92, rim: 0.1, floor: 0.045 };
export const CAP = { half: 0.41, topHalf: 0.305, height: 42 / 92, base: 19 / 92 };
export const TRAVEL = 0.135;
export const DAYLIGHT = { sun: 2.2, room: 0.7 };
const WINE = '#8e2039';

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

export function capGeometry() {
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

/** @param half how far the tray reaches from its middle; it differs with the number of keys */
export function trayGeometry(half) {
    const { height, rim, floor } = TRAY;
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
export function labelTexture(bitmap) {
    const texture = new Texture(bitmap);
    texture.colorSpace = SRGBColorSpace;
    texture.flipY = false;
    texture.needsUpdate = true;
    return texture;
}

export function softSpot([r, g, b]) {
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

/** A texture laid flat on the ground, for light and shade. */
export function flat(size, texture, y, extra) {
    const mesh = new Mesh(
        new PlaneGeometry(size, size),
        new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, ...extra })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    return mesh;
}

// A small dark studio, only ever seen as reflections: one big soft light over
// the back right, a cool strip at the left, a wine one low at the front.
export function studio(renderer) {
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
export const spring = (value = 0) => ({ value, speed: 0 });

export function stepSpring(s, target, stiffness, damping, dt) {
    s.speed += (stiffness * (target - s.value) - damping * s.speed) * dt;
    s.value += s.speed * dt;
}

// --- Light -------------------------------------------------------------------
/** @param reach how far from the middle shadows are cast */
export function addSun(scene, reach) {
    const sun = new DirectionalLight('#ffffff', DAYLIGHT.sun);
    sun.position.set(3.4, 6, -1.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.radius = 5;
    sun.shadow.normalBias = 0.02;
    sun.shadow.bias = -0.0005;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 14 });
    scene.add(sun);
    return sun;
}

// --- Running a scene ---------------------------------------------------------
/** Throws where there is no real graphics hardware to draw on. */
export function openRenderer(canvas) {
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
    return renderer;
}

/**
 * Draws a scene for as long as it is wanted.
 * @param draw called each frame with the seconds since the last
 * @param ease called when the machine cannot keep up; false if there is nothing
 * left to give up, in which case the page is told to stop
 */
export function createLoop(draw, ease) {
    let frame = 0;
    let last = 0;
    const pace = { frames: 0, total: 0 };

    const watchPace = (ms) => {
        // Judged over two seconds rather than a number of frames: the slower
        // the machine, the longer it would otherwise be left struggling.
        pace.frames++;
        pace.total += ms;
        if (pace.total < 2000) return;
        const average = pace.total / pace.frames;
        pace.frames = pace.total = 0;
        if (average > 25 && !ease() && average > 50) postMessage({ type: 'stop' });
    };
    const tick = (now) => {
        frame = requestAnimationFrame(tick);
        const ms = now - last;
        last = now;
        draw(clamp(ms / 1000, 0, 0.05));
        watchPace(ms);
    };
    return {
        get running() {
            return frame !== 0;
        },
        run(wanted) {
            cancelAnimationFrame(frame);
            frame = 0;
            if (!wanted) return;
            last = performance.now();
            pace.frames = pace.total = 0;
            frame = requestAnimationFrame(tick);
        }
    };
}
