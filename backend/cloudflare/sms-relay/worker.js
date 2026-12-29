// Production backend outbound addresses observed by the relay on 2026-12-29.
const ALLOWED = new Set([
  "187.127.180.131",
  "2a02:4780:63:a388::1",
]);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/vendorsms/pushsms.aspx") {
      return new Response("Not found", { status: 404 });
    }

    const ip = request.headers.get("CF-Connecting-IP");
    if (!ALLOWED.has(ip)) {
      return new Response(`Forbidden: ${ip}`, { status: 403 });
    }

    try {
      const target = "https://cloud.smsindiahub.in/vendorsms/pushsms.aspx" + url.search;
      const answer = await fetch(target, { signal: AbortSignal.timeout(12000) });
      return new Response(await answer.text(), {
        status: answer.status,
        headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
      });
    } catch {
      return new Response("Relay could not reach SMS India Hub", { status: 502 });
    }
  },
};
