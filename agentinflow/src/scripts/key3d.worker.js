// Where the 3D scenes are built and drawn: the hero's keypad, and the GO key at
// the end of the page. Each page half starts its own copy of this worker and
// says which scene it wants. One file for both, so the second is already there.
//
// Building a 3D scene takes long enough to freeze a phone if it happens on the
// page's own thread. In here it cannot: the page keeps scrolling and answering
// taps however busy this is. The price is that there is no DOM.
import { start as startKeypad } from './keypad3d.scene.js';
import { start as startGoKey } from './gokey3d.scene.js';

const SCENES = { keypad: startKeypad, go: startGoKey };

// Messages that land while the scene is still being built wait their turn.
let scene;
onmessage = async ({ data }) => {
    if (data.type === 'start') {
        scene = SCENES[data.scene](data);
        scene.catch(() => postMessage({ type: 'stop' }));
        return;
    }
    (await scene)[data.type](data.value);
};
