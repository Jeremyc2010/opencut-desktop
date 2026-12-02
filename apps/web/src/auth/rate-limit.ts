import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { webEnv } from "@/env/web";

const redis = new Redis({
	url: webEnv.UPSTASH_REDIS_REST_URL,
	token: webEnv.UPSTASH_REDIS_REST_TOKEN,
});

export const baseRateLimit = new Ratelimit({
	redis,
	limiter: Ratelimit.slidingWindow(100, "1 m"), // 100 requests per minute
	analytics: true,
	prefix: "rate-limit",
});

// Local and desktop builds point at a Redis that does not exist. Only in that
// case may a limiter error be ignored: a configured limiter that fails must
// keep failing closed, or the hosted deployment would silently lose abuse
// protection.
function hasConfiguredRateLimit() {
	const url = webEnv.UPSTASH_REDIS_REST_URL;
	const token = webEnv.UPSTASH_REDIS_REST_TOKEN;

	return (
		Boolean(url) &&
		Boolean(token) &&
		!/localhost|127\.0\.0\.1|example_token|placeholder/i.test(
			`${url} ${token}`,
		)
	);
}

export async function checkRateLimit({ request }: { request: Request }) {
	const ip = request.headers.get("x-forwarded-for") ?? "anonymous";

	try {
		const { success } = await baseRateLimit.limit(ip);
		return { success, limited: !success };
	} catch (error) {
		if (hasConfiguredRateLimit()) throw error;

		console.warn("Rate limit not configured; allowing request.", error);
		return { success: true, limited: false };
	}
}
