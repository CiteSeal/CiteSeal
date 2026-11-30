// The site is static files, served by Cloudflare. They are sent whole, even when a browser asks for part of
// one, and Safari will not play a video that cannot be read a part at a time. So the manual's videos alone
// (/manual/media/, see run_worker_first in wrangler.jsonc) pass through here and are answered by byte range.
export default {
  async fetch(request, env) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
    const whole = await env.ASSETS.fetch(new Request(request.url, { method: 'GET', headers: { 'accept-encoding': 'identity' } }));
    const headers = new Headers(whole.headers);
    headers.set('accept-ranges', 'bytes');
    if (!whole.ok || !range || (!range[1] && !range[2])) {
      return new Response(request.method === 'HEAD' ? null : whole.body, { status: whole.status, headers });
    }
    const bytes = new Uint8Array(await whole.arrayBuffer());
    const size = bytes.length;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      headers.set('content-range', `bytes */${size}`);
      headers.delete('content-length');
      return new Response(null, { status: 416, headers });
    }
    headers.set('content-range', `bytes ${start}-${end}/${size}`);
    headers.set('content-length', String(end - start + 1));
    return new Response(request.method === 'HEAD' ? null : bytes.subarray(start, end + 1), { status: 206, headers });
  },
};
