import { clamp, spring } from './spring';

/**
 * A number that runs to its target instead of changing at once.
 * @param show called with each value on the way
 */
export function counter(show: (n: number) => void, value = 0) {
    let from = value;
    let run = spring(value, 11, 1);
    let frame = 0;
    let last = 0;

    const draw = (now: number) => {
        const steps = 8;
        const seconds = clamp((now - last) / 64) * 0.064;
        last = now;
        for (let i = 0; i < steps; i++) run.step(seconds / steps);
        // The last hair of it takes a spring as long as all the rest.
        const done = clamp((run.value - from) / (run.target - from) / 0.985);
        value = from + (run.target - from) * done;
        show(value);
        frame = done < 1 ? requestAnimationFrame(draw) : 0;
    };

    return {
        to(target: number) {
            if (target === (frame ? run.target : value)) return;
            from = value;
            run = spring(value, 11, 1);
            run.target = target;
            if (frame) return;
            last = performance.now();
            frame = requestAnimationFrame(draw);
        }
    };
}
