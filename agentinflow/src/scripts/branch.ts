import { between, clamp } from './spring';

// The shape of the branch in "How a job runs", worked out rather than typed in
// so it survives a change to either list. The page draws the finished branch
// from this, and the script in FlowTree.astro draws every size on the way.

export interface Point {
    x: number;
    y: number;
}

/** Something that grows: where it runs, 0 root to 1 tip, and how thick. */
export interface Wood {
    at(t: number): Point;
    thick(t: number): number;
    length: number;
    /** How far back from the tip it narrows to a point. */
    taper: number;
}

export interface Branch {
    name: 'wide' | 'tall';
    width: number;
    height: number;
    trunk: Wood;
    /** `at` is how far along the trunk it leaves. */
    stages: { at: number; from: Point; to: Point }[];
    limbs: { at: number; wood: Wood; tip: Point }[];
}

const f = (n: number) => n.toFixed(1);

/**
 * The outline of a length of wood. A filled shape, not a stroke, because a
 * stroke cannot taper - and the taper is why it reads as a branch, not a pipe.
 * @param grown how much of it exists yet; it is thin while it is young
 */
export function outline(wood: Wood, from: number, to: number, grown: number) {
    if (to - from < 0.0005) return '';
    // Close enough together that the facets do not show.
    const samples = Math.max(16, Math.ceil(((to - from) * wood.length) / 14));
    const near: string[] = [];
    const far: string[] = [];
    for (let i = 0; i <= samples; i++) {
        const t = from + ((to - from) * i) / samples;
        const { x, y } = wood.at(t);
        const ahead = wood.at(t + 0.002);
        const behind = wood.at(t - 0.002);
        const dx = ahead.x - behind.x;
        const dy = ahead.y - behind.y;
        const tip = Math.sqrt(clamp(((grown - t) * wood.length) / wood.taper));
        const half = (wood.thick(t) * (0.45 + 0.55 * grown) * tip) / 2 / Math.hypot(dx, dy);
        near.push(`${f(x + dy * half)},${f(y - dx * half)}`);
        far.unshift(`${f(x - dy * half)},${f(y + dx * half)}`);
    }
    return `M${near.join('L')}L${far.join('L')}Z`;
}

/** A limb: leaves the trunk along it, then turns out to its tip. */
function limb(root: Point, tip: Point, c1: Point, c2: Point): Wood {
    return {
        at(t) {
            const u = 1 - t;
            const mix = (a: number, b: number, c: number, d: number) =>
                u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
            return { x: mix(root.x, c1.x, c2.x, tip.x), y: mix(root.y, c1.y, c2.y, tip.y) };
        },
        // Flared where it leaves the trunk, as a limb is.
        thick: (t) => 3.2 + 9 * (1 - t) ** 5,
        length: Math.hypot(tip.x - root.x, tip.y - root.y),
        taper: 40
    };
}

// Chosen to miss the stages: a limb rising from the same point a stage drops
// reads as a mistake rather than a joint.
const LIMB_AT = [0.2, 0.45, 0.72];
const limbAt = (i: number, count: number) => LIMB_AT[i] ?? (i + 1) / (count + 1);

/** Swells a little where a limb leaves. */
const knots = (limbs: number, along: number) => (t: number) => {
    let swell = 0;
    for (let i = 0; i < limbs; i++) swell += Math.exp(-(((t - limbAt(i, limbs)) * along) ** 2) / 500);
    return 1 + 0.28 * swell;
};

const each = <T>(count: number, make: (i: number) => T) => Array.from({ length: count }, (_, i) => make(i));

/** Left to right, services growing above and stages hanging below. */
export function wideBranch(stages: number, limbs: number): Branch {
    const from = 70;
    const length = 1060;
    // A gentle rise, plus a slow wave so it is not a ruler.
    const at = (t: number) => ({
        x: from + length * t,
        y: 200 - 0.045 * length * t + Math.sin((length * t) / 95) * 3.5
    });
    const swell = knots(limbs, length);
    const LEAN = [-46, 22, 62];
    const RISE = [108, 132, 112];
    return {
        name: 'wide',
        width: 1200,
        height: 260,
        trunk: { at, thick: (t) => (17 - 11 * t) * swell(t), length, taper: 90 },
        stages: each(stages, (i) => {
            const along = (i + 1) / (stages + 1);
            const root = at(along);
            return { at: along, from: root, to: { x: root.x, y: root.y + 52 } };
        }),
        limbs: each(limbs, (i) => {
            const along = limbAt(i, limbs);
            const root = at(along);
            const lean = LEAN[i % 3];
            const tip = { x: root.x + lean, y: root.y - RISE[i % 3] };
            return {
                at: along,
                tip,
                wood: limb(root, tip,
                    { x: root.x + lean * 0.15, y: root.y - 42 },
                    { x: root.x + lean * 0.62, y: tip.y + 44 })
            };
        })
    };
}

/** Top to bottom for a phone, services to the left and stages to the right. */
export function tallBranch(stages: number, limbs: number): Branch {
    const from = 24;
    const length = (stages + 1) * 128;
    const at = (t: number) => ({ x: 112 + Math.sin((length * t) / 74) * 4, y: from + length * t });
    const swell = knots(limbs, length);
    return {
        name: 'tall',
        width: 160,
        height: length + from * 2,
        trunk: { at, thick: (t) => (15 - 9 * t) * swell(t), length, taper: 80 },
        stages: each(stages, (i) => {
            const along = (i + 1) / (stages + 1);
            const root = at(along);
            return { at: along, from: root, to: { x: 144, y: root.y } };
        }),
        limbs: each(limbs, (i) => {
            const along = limbAt(i, limbs);
            const root = at(along);
            const tip = { x: 46, y: root.y + 46 };
            return {
                at: along,
                tip,
                wood: limb(root, tip, { x: root.x - 6, y: root.y + 26 }, { x: 50, y: root.y + 14 })
            };
        })
    };
}

/** How much of a limb is out when the trunk has grown this far. */
export const limbOut = (grown: number, at: number) => {
    const t = between(grown, at, at + 0.2);
    return t * (2 - t);
};
