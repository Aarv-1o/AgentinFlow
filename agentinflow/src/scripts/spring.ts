/**
 * A value that moves to its target like something with weight. Set `target`,
 * then call `step` each frame.
 * @param damping 1 stops dead; below that it runs past and settles
 */
export function spring(value: number, stiffness: number, damping: number) {
    let speed = 0;
    const drag = 2 * damping * Math.sqrt(stiffness);
    return {
        target: value,
        get value() {
            return value;
        },
        /** Moves on by some seconds; false once it is at rest. */
        step(dt: number) {
            speed += (stiffness * (this.target - value) - drag * speed) * dt;
            value += speed * dt;
            if (Math.abs(this.target - value) > 0.0005 || Math.abs(speed) > 0.0005) return true;
            value = this.target;
            speed = 0;
            return false;
        },
        /** Straight there, with no movement on the way. */
        jump(to: number) {
            value = to;
            speed = 0;
        }
    };
}
