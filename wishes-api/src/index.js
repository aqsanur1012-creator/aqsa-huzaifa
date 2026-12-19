const MAX_NAME = 100;
const MAX_MESSAGE = 2000;

function getOrigins(env) {
	return String(env.ALLOWED_ORIGIN || "")
		.split(",")
		.map((o) => o.trim())
		.filter(Boolean);
}

function corsHeaders(request, env) {
	const origin = request.headers.get("Origin");
	const headers = {
		Vary: "Origin",
		"Access-Control-Allow-Methods": "POST, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type",
		"Access-Control-Max-Age": "86400",
	};
	if (origin && getOrigins(env).includes(origin)) {
		headers["Access-Control-Allow-Origin"] = origin;
	}
	return headers;
}

function json(request, env, body, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			...corsHeaders(request, env),
		},
	});
}

function escapeHtml(s) {
	return String(s)
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

export default {
	async fetch(request, env, ctx) {
		const origin = request.headers.get("Origin");
		const allowed = getOrigins(env);

		// Preflight
		if (request.method === "OPTIONS") {
			if (origin && !allowed.includes(origin)) {
				return new Response(null, { status: 403, headers: { Vary: "Origin" } });
			}
			return new Response(null, { status: 204, headers: corsHeaders(request, env) });
		}

		if (request.method !== "POST") {
			return json(request, env, { ok: false, error: "Method not allowed" }, 405);
		}

		if (origin && !allowed.includes(origin)) {
			return json(request, env, { ok: false, error: "Origin not allowed" }, 403);
		}

		let data;
		try {
			data = await request.json();
		} catch {
			return json(request, env, { ok: false, error: "Invalid JSON" }, 400);
		}

		const name = String(data?.name ?? "").trim();
		const message = String(data?.message ?? "").trim();
		const honey = String(data?.website ?? "").trim();

		// Honeypot: silently accept bots.
		if (honey) {
			return json(request, env, { ok: true });
		}

		if (!name || !message) {
			return json(request, env, { ok: false, error: "Name and message are required" }, 400);
		}
		if (name.length > MAX_NAME || message.length > MAX_MESSAGE) {
			return json(request, env, { ok: false, error: "Input too long" }, 400);
		}

		// Save to D1 (best effort).
		if (env.DB) {
			try {
				await env.DB.prepare("INSERT INTO wishes (name, message) VALUES (?, ?)")
					.bind(name, message)
					.run();
			} catch (err) {
				console.error("D1 insert failed", err);
			}
		}

		const apiKey = env.RESEND_API_KEY;
		const to = env.EMAIL || env.MY_EMAIL || env.TO_EMAIL || env.RECIPIENT_EMAIL;
		const from = env.RESEND_FROM || env.FROM_EMAIL || "Wedding Wishes <onboarding@resend.dev>";

		if (!apiKey || !to) {
			console.error("Missing RESEND_API_KEY or recipient email secret");
			return json(request, env, { ok: false, error: "Server not configured" }, 500);
		}

		const res = await fetch("https://api.resend.com/emails", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				from,
				to: [to],
				subject: `New wish from ${name}`,
				text: `Name: ${name}\n\nMessage:\n${message}`,
				html: `<p><strong>Name:</strong> ${escapeHtml(name)}</p><p><strong>Message:</strong></p><p>${escapeHtml(message).replaceAll("\n", "<br>")}</p>`,
			}),
		});

		if (!res.ok) {
			const details = await res.text().catch(() => "");
			console.error("Resend error", res.status, details);
			return json(request, env, { ok: false, error: "Failed to send email" }, 502);
		}

		return json(request, env, { ok: true });
	},
};
