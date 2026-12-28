// How many times Attentry has been downloaded, from the two stores it is in.
//
// Runs at build time (Product.astro) and on the server (api/downloads.js),
// never in a visitor's browser: the privacy page promises that opening a page
// involves nobody but our host.

const OPEN_VSX = 'https://open-vsx.org/api/attentry/attentry';
const MARKETPLACE = 'https://marketplace.visualstudio.com/_apis/public/gallery/vscode/attentry/attentry/latest';

/** What they were on 28 December 2026, for when a store cannot be reached. */
export const LAST_KNOWN = { openVsx: 3380, marketplace: 306 };

async function read(url, pick) {
    try {
        const reply = await fetch(url, {
            headers: { Accept: 'application/json;api-version=3.0-preview.1' },
            signal: AbortSignal.timeout(6000)
        });
        const count = reply.ok ? pick(await reply.json()) : null;
        return Number.isInteger(count) && count >= 0 ? count : null;
    } catch {
        return null;
    }
}

/** Both counts as they are now; null for a store that did not answer. */
export async function readDownloads() {
    const [openVsx, marketplace] = await Promise.all([
        read(OPEN_VSX, (e) => e.downloadCount),
        // "install" beside it counts only installs made from inside VS Code.
        read(MARKETPLACE, (e) => e.statistics?.find((s) => s.statisticName === 'downloadCount')?.value)
    ]);
    return { openVsx, marketplace };
}
