const test = require('node:test');
const assert = require('node:assert');
const proxyaddr = require('proxy-addr');

const { trustProxy, isCloudflareIp } = require('../../utils/trustProxy');

// What Express computes as req.ip for a socket peer + X-Forwarded-For header.
function clientIp(socketPeer, xff) {
	const req = { connection: { remoteAddress: socketPeer }, headers: xff ? { 'x-forwarded-for': xff } : {} };
	return proxyaddr(req, trustProxy);
}

const KAMAL_PROXY = '172.18.0.2';

test('direct to origin: req.ip is the address kamal-proxy saw (right-most XFF)', () => {
	assert.strictEqual(clientIp(KAMAL_PROXY, '198.51.100.66'), '198.51.100.66');
});

test('direct to origin: client-written XFF entries cannot spoof the IP', () => {
	assert.strictEqual(clientIp(KAMAL_PROXY, '1.2.3.4, 198.51.100.66'), '198.51.100.66');
});

test('direct to origin: a Cloudflare IP written by the client is not trusted', () => {
	assert.strictEqual(clientIp(KAMAL_PROXY, '1.2.3.4, 173.245.48.7, 198.51.100.66'), '198.51.100.66');
});

test('through Cloudflare (IPv4 edge): req.ip is the visitor Cloudflare appended', () => {
	assert.strictEqual(clientIp(KAMAL_PROXY, '203.0.113.9, 173.245.48.7'), '203.0.113.9');
});

test('through Cloudflare (IPv6 edge): req.ip is the visitor', () => {
	assert.strictEqual(clientIp(KAMAL_PROXY, '2001:db8::42, 2606:4700:10::6816:1'), '2001:db8::42');
});

test('through Cloudflare: spoofed entries left of the visitor are ignored', () => {
	assert.strictEqual(clientIp(KAMAL_PROXY, '6.6.6.6, 203.0.113.9, 173.245.48.7'), '203.0.113.9');
});

test('isCloudflareIp matches published ranges only', () => {
	assert.strictEqual(isCloudflareIp('104.16.0.1'), true);
	assert.strictEqual(isCloudflareIp('2a06:98c0::1'), true);
	assert.strictEqual(isCloudflareIp('8.8.8.8'), false);
	assert.strictEqual(isCloudflareIp('not-an-ip'), false);
});
