import { auth } from "@/auth/server";
import { webEnv } from "@/env/web";
import { toNextJsHandler } from "better-auth/next-js";
import { NextResponse } from "next/server";

const handlers = toNextJsHandler(auth);

// Only the local/desktop build (no Postgres) may degrade to "signed out".
// With a real database configured, failures must surface exactly as before.
function hasConfiguredDatabase() {
	const url = webEnv.DATABASE_URL;

	return Boolean(url) && !/localhost|127\.0\.0\.1|placeholder/i.test(url);
}

function isSessionRequest(request: Request) {
	return new URL(request.url).pathname.endsWith("/get-session");
}

// Self-hosted and desktop builds have no database, so better-auth can fail.
// Session reads should look like "signed out" instead of a 500 the UI cannot
// render; every other auth call reports that accounts are unavailable.
async function withAuthFallback(
	request: Request,
	handler: (request: Request) => Promise<Response>,
) {
	try {
		const response = await handler(request);
		if (response.status < 500 || hasConfiguredDatabase()) return response;
	} catch (error) {
		if (hasConfiguredDatabase()) throw error;

		console.error("Auth request failed:", error);
	}

	if (isSessionRequest(request)) {
		return NextResponse.json(null);
	}

	return NextResponse.json(
		{ error: "Accounts are not available in this build" },
		{ status: 503 },
	);
}

export function GET(request: Request) {
	return withAuthFallback(request, handlers.GET);
}

export function POST(request: Request) {
	return withAuthFallback(request, handlers.POST);
}
