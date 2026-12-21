// HTTP reads of a competitor store that is not a Shopify collection (DD-027):
// one HTML page or one JSON document per call, no retry and no pacing here
// (see ../shopify/requester.js). Same rules as the Shopify client: a 429 and a
// challenge page are told apart and never parsed or bypassed, and every
// failure is an Error with a store-prefixed code, the HTTP status and whether
// a retry makes sense. Pure apart from the injected fetch.

const { classifyResponse } = require('../shopify/challenge');

function makeError(code, message, extra = {}) {
	const error = new Error(`${code}: ${message}`);
	error.code = code;
	Object.assign(error, { retryable: false, status: null, retryAfterMs: null }, extra);
	return error;
}

function createPageClient({ fetch, baseUrl, userAgent, timeoutMs = 30000, profile }) {
	const { code } = profile;

	async function request(pathname, { expectJson }) {
		const url = `${baseUrl}${pathname}`;
		const headers = { 'user-agent': userAgent, accept: expectJson ? 'application/json' : 'text/html' };
		let res;
		let bodyText;
		try {
			res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
			bodyText = await res.text();
		} catch (err) {
			throw makeError(code('FETCH_FAILED'), `${url}: ${err.message}`, { retryable: true });
		}
		const verdict = classifyResponse({ status: res.status, headers: res.headers, bodyText, expectJson });
		if (verdict.kind === 'rate-limited') {
			throw makeError(code('RATE_LIMITED'), `${url} answered HTTP 429`, { status: 429, retryable: true, retryAfterMs: verdict.retryAfterMs });
		}
		if (verdict.kind === 'challenge') throw makeError(code('CHALLENGED'), `${url}: ${verdict.reason}`, { status: res.status });
		if (verdict.kind === 'error') {
			if (res.status === 404) return { status: 404, bodyText: '' };
			throw makeError(code('HTTP_ERROR'), `${url} answered HTTP ${res.status}`, { status: res.status, retryable: res.status >= 500 });
		}
		return { status: res.status, bodyText };
	}

	// A 404 is an answer, not a failure: a product that left the store. The
	// caller decides (null body).
	async function getHtml(pathname) {
		const { status, bodyText } = await request(pathname, { expectJson: false });
		return status === 404 ? null : bodyText;
	}

	async function getJson(pathname) {
		const { status, bodyText } = await request(pathname, { expectJson: true });
		if (status === 404) return null;
		try {
			return JSON.parse(bodyText);
		} catch (err) {
			throw makeError(code('BAD_BODY'), `${baseUrl}${pathname}: body is not JSON (${err.message})`, { status });
		}
	}

	return { getHtml, getJson };
}

module.exports = { createPageClient };
