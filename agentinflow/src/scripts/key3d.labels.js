// The words on the 3D keys.
//
// Painted here rather than in the worker, because the page has the typeface.
// Type of 15px on a cap 0.82 of a 92px cell wide.
const LABEL_SIZE = 15 / 92 / 0.82;

export function paintCap(size, label, ground, ink) {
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

export const paintGo = () => paintCap(1024, 'GO', '#9a3b4d', '#ffffff');
/** What lights up on GO: the letters fully, the cap itself faintly. */
export const paintGoLit = () => paintCap(1024, 'GO', '#70273a', '#ffd9e0');

/** Waits for the typeface, but not for long: past this it takes the fallback. */
export const labelFont = (letters) =>
    Promise.race([
        document.fonts?.load('600 64px Inter', letters),
        new Promise((resolve) => setTimeout(resolve, 1500))
    ]);
