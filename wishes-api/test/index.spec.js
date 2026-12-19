import {
	env,
	createExecutionContext,
	waitOnExecutionContext,
	SELF,
} from "cloudflare:test";
import { describe, it, expect, vi, afterEach } from "vitest";
import worker from "../src";

const ORIGIN = "https://huzaifaaqsapartytime.com";

function post(body, { origin = ORIGIN } = {}) {
	return new Request("https://wishes-api.example/", {
		method: "POST",
		headers: { "Content-Type": "application/json", Origin: origin },
		body: JSON.stringify(body),
	});
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("wishes-api", () => {
	it("answers CORS preflight for allowed origin", async () => {
		const request = new Request("https://wishes-api.example/", {
			method: "OPTIONS",
			headers: {
				Origin: ORIGIN,
				"Access-Control-Request-Method": "POST",
				"Access-Control-Request-Headers": "content-type",
			},
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(204);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
		expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
		expect(response.headers.get("Access-Control-Allow-Headers")).toContain("Content-Type");
	});

	it("rejects preflight from unknown origin", async () => {
		const request = new Request("https://wishes-api.example/", {
			method: "OPTIONS",
			headers: { Origin: "https://evil.example" },
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(403);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
	});

	it("rejects missing fields", async () => {
		const request = post({ name: "", message: "" });
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(400);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
	});

	it("silently accepts honeypot", async () => {
		const request = post({ name: "a", message: "b", website: "spam" });
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(200);
	});

	it("sends email via Resend and returns CORS headers", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "123" }), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const testEnv = { ...env, RESEND_API_KEY: "re_test", EMAIL: "me@example.com" };
		const request = post({ name: "Ali", message: "Mubarak ho!" });
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, testEnv, ctx);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(200);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe("https://api.resend.com/emails");
		expect(init.headers.Authorization).toBe("Bearer re_test");
		const sent = JSON.parse(init.body);
		expect(sent.to).toEqual(["me@example.com"]);
		expect(sent.subject).toContain("Ali");
	});

	it("still works through SELF with CORS", async () => {
		const response = await SELF.fetch("https://wishes-api.example/", {
			method: "OPTIONS",
			headers: { Origin: ORIGIN },
		});
		expect(response.status).toBe(204);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
	});
});
