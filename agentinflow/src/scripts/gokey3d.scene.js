// The GO key that ends the home page. Runs in key3d.worker.js; gokey3d.js is its
// half on the page.
//
// It comes down as you scroll, turning, and from a hand's width above its tray
// it drops in by itself. Then it waits there, lit from underneath, to be pressed.
//
//   in:  start { canvas, labels, view, approach }, view, approach, pointer, hold, slam, release, running
//   out: ready, page { glow }, landed, stop
import {
    AdditiveBlending,
    BackSide,
    Color,
    Group,
    MathUtils,
    Mesh,
    MeshStandardMaterial,
    PerspectiveCamera,
    PlaneGeometry,
    PointLight,
    Scene,
    ShadowMaterial,
    Vector3
} from 'three';
import {
    CAP, DAYLIGHT, TRAVEL, TRAY, addSun, capGeometry, createLoop, flat, labelTexture, openRenderer, softSpot, spring,
    stepSpring, studio, trayGeometry
} from './key3d.js';

const { clamp, damp, degToRad, lerp, radToDeg } = MathUtils;

const TRAY_HALF = 0.56;
// The camera looks in along the diagonal, so 45 would face the key to it square.
const TURN = degToRad(23);
const ELEVATION = degToRad(33);
const DISTANCE = 9;
/** World units across the space the page sets aside. */
const UNITS_ACROSS = 1.62;

// How high it starts, and how high it still is when it lets go.
const HIGH = 1.45;
const LETS_GO = 0.42;
// Where in the approach it lets go, and where scrolling back lifts it out. Two
// values, so a scroll that stops right on the line cannot make it chatter.
const SEAT_AT = 0.9;
const LIFT_AT = 0.82;

/**
 * Builds the scene and starts it.
 * @returns handlers for the messages the page sends afterwards
 */
export async function start({ canvas, labels, view: firstView, approach: firstApproach }) {
    const renderer = openRenderer(canvas);
    const scene = new Scene();
    const camera = new PerspectiveCamera(20, 1, 0.1, 60);
    scene.environment = studio(renderer);
    const sun = addSun(scene, 1.9);

    // --- The key in its tray ---
    const board = new Group();
    scene.add(board);
    const tray = new Mesh(
        trayGeometry(TRAY_HALF),
        new MeshStandardMaterial({ color: '#4b4b50', metalness: 0.7, roughness: 0.4 })
    );
    tray.castShadow = tray.receiveShadow = true;
    board.add(tray);

    const map = labelTexture(labels.cap);
    map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const cap = new Mesh(
        capGeometry(),
        new MeshStandardMaterial({
            map, roughness: 0.4, metalness: 0,
            emissiveMap: labelTexture(labels.lit), emissive: new Color('#ffffff'), emissiveIntensity: 0
        })
    );
    cap.castShadow = cap.receiveShadow = true;
    // Hollow, as real ones are. It shows while the key is upside down.
    cap.add(new Mesh(cap.geometry, new MeshStandardMaterial({ color: '#4d1122', roughness: 0.8, side: BackSide })));
    // Turns about its own middle, not its foot.
    cap.position.y = -CAP.height / 2;
    const key = new Group();
    key.add(cap);
    board.add(key);

    const underlight = new PointLight('#c80f32', 0, 2.8, 1.5);
    underlight.position.y = 0.17;
    board.add(underlight);

    const wineSpot = softSpot([190, 26, 56]);
    const well = flat(1.15, wineSpot, TRAY.floor + 0.004, { blending: AdditiveBlending, opacity: 0 });
    board.add(well);
    const contact = flat(2.3, softSpot([0, 0, 0]), -0.004, { opacity: 0.85 });
    const spill = flat(3.6, wineSpot, -0.003, { blending: AdditiveBlending, opacity: 0 });
    const shade = new Mesh(new PlaneGeometry(5, 5), new ShadowMaterial({ opacity: 0.4 }));
    shade.rotation.x = -Math.PI / 2;
    shade.position.y = -0.002;
    shade.receiveShadow = true;
    scene.add(contact, spill, shade);

    // --- Fitting the view to the page ---
    let pixelRatio = Math.min(firstView.pixelRatio, 2);
    let view = firstView;
    const aim = new Vector3();
    const measure = () => {
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(view.width, view.height, false);
        const ppu = view.slot.width / UNITS_ACROSS;
        camera.aspect = view.width / view.height;
        camera.fov = 2 * radToDeg(Math.atan(view.height / (2 * DISTANCE * ppu)));
        // Slides the picture so the key stands in the space set aside for it.
        camera.setViewOffset(
            view.width, view.height,
            view.width / 2 - view.slot.x, view.height / 2 - view.slot.y,
            view.width, view.height
        );
    };
    const placeCamera = (shake) => {
        aim.set(0, 0.26 + shake, 0);
        camera.position.set(
            DISTANCE * Math.cos(ELEVATION) * Math.SQRT1_2,
            aim.y + DISTANCE * Math.sin(ELEVATION),
            DISTANCE * Math.cos(ELEVATION) * Math.SQRT1_2
        );
        camera.lookAt(aim);
    };

    // --- Motion ---
    let target = firstApproach;
    let approach = firstApproach;
    let seated = approach >= SEAT_AT;
    let hold = 0;
    let slammed = false;
    const height = spring(seated ? 0 : HIGH);
    const drop = spring();
    const lift = spring();
    const pointer = { x: 0, y: 0 };
    const lean = { x: 0, y: 0 };
    let spin = seated ? 0 : 1;
    let glow = 0;
    let flash = 0;
    let dusk = 0;
    let time = 0;
    let shownGlow = -1;

    const strike = (speed) => {
        const force = clamp(speed / 9, 0, 1);
        lift.speed -= force * 1.1;
        flash = Math.max(flash, force * (slammed ? 1 : 0.7));
        if (slammed) postMessage({ type: 'landed' });
    };

    const step = (dt) => {
        if (seated) {
            // Let go of: it falls, and what is left of the fall presses it.
            if (height.value > 0) {
                height.speed -= 26 * dt;
                height.value += height.speed * dt;
                if (height.value <= 0) {
                    drop.speed += height.speed * 1.5;
                    height.value = height.speed = 0;
                }
            }
        } else {
            const up = lerp(HIGH, LETS_GO, clamp(approach / SEAT_AT, 0, 1) ** 1.4);
            stepSpring(height, up, 120, 20, dt);
        }
        stepSpring(drop, -TRAVEL * (slammed ? 1 : seated ? hold : 0), 520, 21, dt);
        if (drop.value < -TRAVEL) {
            const speed = -drop.speed;
            drop.value = -TRAVEL;
            drop.speed = speed * 0.18;
            if (speed > 2.5) strike(speed);
        }
        stepSpring(lift, 0, 260, 15, dt);
    };

    const draw = (dt) => {
        time += dt;
        approach = damp(approach, target, 9, dt);
        if (!seated && approach >= SEAT_AT) seated = true;
        else if (seated && approach < LIFT_AT && !slammed) seated = false;

        const steps = Math.ceil(dt / 0.006);
        for (let i = 0; i < steps; i++) step(dt / steps);

        lean.x = damp(lean.x, pointer.x, 5, dt);
        lean.y = damp(lean.y, pointer.y, 5, dt);
        const steady = slammed ? 0.3 : 1;
        const sway = Math.sin((time * Math.PI * 2) / 11) * 0.1;
        const tip = -lean.y * 0.13 * steady;
        board.rotation.set(tip * Math.SQRT1_2, TURN + (sway + lean.x * 0.38) * steady, -tip * Math.SQRT1_2, 'YXZ');
        board.position.y = lift.value + Math.abs(tip) * 0.5 + 0.001;

        // Most of a turn on the way down, straight by the time it lets go.
        spin = damp(spin, seated ? 0 : 1 - clamp(approach / SEAT_AT, 0, 1), seated ? 16 : 12, dt);
        key.rotation.set(spin * -2.1, spin * 2.6, spin * 0.8);
        key.position.y = CAP.base + CAP.height / 2 + height.value + drop.value;

        // While it waits the light breathes, which is what says it can be pressed.
        const pressed = clamp(-drop.value / TRAVEL, 0, 1);
        const waiting = seated ? 0.3 + 0.16 * Math.sin((time * Math.PI * 2) / 3.2) : 0.06;
        glow = damp(glow, slammed ? 1 : Math.max(waiting, pressed * 0.75), slammed ? 14 : 6, dt);
        flash = damp(flash, 0, 3.2, dt);
        const light = glow + flash * 1.3;
        underlight.intensity = 0.2 + light * 1.7;
        well.material.opacity = 0.16 + Math.min(light, 1.4) * 0.6;
        spill.material.opacity = Math.min(light, 1.5) * 0.34;
        cap.material.emissiveIntensity = light * 0.85;

        // The room dims as it is slammed, so the glow reads as wine, not pink.
        dusk = damp(dusk, slammed ? 1 : 0, slammed ? 9 : 5, dt);
        // Less of it too while the key turns: its bare walls catch the light full on.
        sun.intensity = DAYLIGHT.sun * (1 - dusk * 0.72) * (1 - spin * 0.4);
        scene.environmentIntensity = DAYLIGHT.room * (1 - dusk * 0.55) * (1 - spin * 0.5);
        // From high up the shadow would fall far off, across the words.
        shade.material.opacity = 0.4 * (1 - clamp(height.value / 0.6, 0, 1));

        placeCamera(lift.value * 0.35);
        renderer.render(scene, camera);

        // Only sent when it has changed enough to see.
        const shown = Math.round(Math.min(light, 1.6) * 40) / 40;
        if (shown !== shownGlow) postMessage({ type: 'page', glow: (shownGlow = shown) });
    };

    // --- Running ---
    const loop = createLoop(draw, () => {
        if (pixelRatio <= 1) return false;
        pixelRatio = Math.max(1, pixelRatio * 0.75);
        measure();
        return true;
    });

    measure();
    placeCamera(0);
    canvas.addEventListener('webglcontextlost', () => postMessage({ type: 'stop' }));
    await renderer.compileAsync(scene, camera);
    draw(0);
    postMessage({ type: 'ready' });

    return {
        view(next) {
            view = next;
            measure();
            if (!loop.running) draw(0);
        },
        approach(next) {
            target = next;
        },
        pointer(next) {
            Object.assign(pointer, next);
        },
        /** Pressed part of the way, 0 to 1. */
        hold(next) {
            hold = next;
        },
        slam() {
            slammed = seated = true;
            // Pressed while still in the air, it is the fall that slams it.
            if (height.value <= 0) drop.speed = -11;
        },
        release() {
            slammed = false;
            hold = 0;
        },
        running: loop.run
    };
}
