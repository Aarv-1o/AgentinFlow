// GET /api/downloads: the live counts on the Attentry card. Vercel runs this
// as a function; astro.config.mjs answers the same address in development.
import { readDownloads } from '../src/scripts/downloads.js';

export async function GET() {
    const counts = await readDownloads();
    const missing = Object.values(counts).filter((n) => n === null).length;
    // Kept by Vercel for five minutes, so however many visitors there are the
    // stores are asked once. After that the old answer is still given while a
    // new one is fetched. An answer with a gap in it is not kept for long.
    const keep = missing ? 30 : 300;
    return Response.json(counts, {
        status: missing === 2 ? 502 : 200,
        headers: {
            'Cache-Control': missing === 2 ? 'no-store' : `public, max-age=0, s-maxage=${keep}, stale-while-revalidate=3600`
        }
    });
}
