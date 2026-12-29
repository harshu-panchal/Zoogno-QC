import { jest } from "@jest/globals";
import relay from "../cloudflare/sms-relay/worker.js";

describe("Cloudflare SMS relay", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects other methods, paths, and non-allowlisted clients", async () => {
    globalThis.fetch = jest.fn();
    const base = "https://sms-relay.example.workers.dev";

    const wrongPath = await relay.fetch(new Request(`${base}/`));
    const wrongMethod = await relay.fetch(new Request(`${base}/vendorsms/pushsms.aspx`, {
      method: "POST",
    }));
    const forbidden = await relay.fetch(new Request(`${base}/vendorsms/pushsms.aspx`, {
      headers: { "CF-Connecting-IP": "203.0.113.7" },
    }));

    expect(wrongPath.status).toBe(404);
    expect(wrongMethod.status).toBe(404);
    expect(forbidden.status).toBe(403);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("forwards only the provider path and query from an allowed server", async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(new Response('{"ErrorCode":"000"}', {
      status: 200,
    }));
    const request = new Request(
      "https://sms-relay.example.workers.dev/vendorsms/pushsms.aspx?msisdn=919123456789",
      { headers: { "CF-Connecting-IP": "187.127.180.131" } },
    );

    const response = await relay.fetch(request);

    expect(globalThis.fetch.mock.calls[0][0]).toBe(
      "https://cloud.smsindiahub.in/vendorsms/pushsms.aspx?msisdn=919123456789",
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe('{"ErrorCode":"000"}');
  });

  it("returns a safe 502 if the upstream request fails", async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new Error("private upstream details"));
    const response = await relay.fetch(new Request(
      "https://sms-relay.example.workers.dev/vendorsms/pushsms.aspx",
      { headers: { "CF-Connecting-IP": "2a02:4780:63:a388::1" } },
    ));

    expect(response.status).toBe(502);
    expect(await response.text()).toBe("Relay could not reach SMS India Hub");
  });
});
