const { BlockList, isIP } = require('node:net');

/**
 * Cloudflare edge ranges, from https://www.cloudflare.com/ips/ (checked 2026-12-03).
 * They change rarely; refresh this list if Cloudflare announces new ranges.
 */
const CLOUDFLARE_IPV4_RANGES = [
	'173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
	'141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
	'197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
	'104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];

const CLOUDFLARE_IPV6_RANGES = [
	'2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32',
	'2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

function buildCloudflareBlockList() {
	const list = new BlockList();
	const add = (cidr, type) => {
		const [network, prefix] = cidr.split('/');
		list.addSubnet(network, Number(prefix), type);
	};
	CLOUDFLARE_IPV4_RANGES.forEach((cidr) => add(cidr, 'ipv4'));
	CLOUDFLARE_IPV6_RANGES.forEach((cidr) => add(cidr, 'ipv6'));
	return list;
}

const cloudflareEdges = buildCloudflareBlockList();

/** True when `ip` is a literal IP address inside Cloudflare's published edge ranges. */
function isCloudflareIp(ip) {
	const version = isIP(ip);
	if (version === 0) return false;
	return cloudflareEdges.check(ip, version === 4 ? 'ipv4' : 'ipv6');
}

/**
 * Express `trust proxy` function.
 *
 * Hop 0 is the TCP peer: kamal-proxy, which appends the address that connected to it
 * to X-Forwarded-For. When that address is a Cloudflare edge, Cloudflare has appended
 * the visitor just before it, so we trust the edge too and req.ip becomes the visitor.
 * Anything else (a client-written entry, even one that looks like a Cloudflare IP but
 * sits left of a non-Cloudflare hop) stops the walk, so XFF cannot be used to spoof.
 */
function trustProxy(addr, hop) {
	return hop === 0 || isCloudflareIp(addr);
}

module.exports = { trustProxy, isCloudflareIp };
