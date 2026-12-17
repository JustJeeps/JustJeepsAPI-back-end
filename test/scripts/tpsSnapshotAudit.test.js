// The Truck Part Superstore snapshot audit end to end (REQ-164, DD-025): the
// real script over a gzipped fake snapshot and a fake catalog in a temporary
// folder, against the real tps_* mapping (stubbed here, since the first deploy
// maps no brand). No network, no database.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const VENDORS_PREFIX = require.resolve('../../prisma/seeds/hard-code_data/vendors_prefix');
const AUDIT = require.resolve('../../scripts/tps-snapshot-audit');

function withMapping(t, rows) {
	const saved = require.cache[VENDORS_PREFIX];
	require.cache[VENDORS_PREFIX] = { id: VENDORS_PREFIX, filename: VENDORS_PREFIX, loaded: true, exports: rows };
	delete require.cache[AUDIT];
	t.after(() => {
		if (saved) require.cache[VENDORS_PREFIX] = saved; else delete require.cache[VENDORS_PREFIX];
		delete require.cache[AUDIT];
	});
	return require(AUDIT);
}

function folder(t) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tps-audit-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function quiet(t) {
	const log = console.log;
	console.log = () => {};
	t.after(() => { console.log = log; });
}

const snapshot = (source = 'tps') => ({
	source,
	brandStats: [{ jjPrefix: 'WAR', handle: 'warn', status: 'ok', pages: 1, products: 3, items: 3, foreign: 0 }],
	items: [
		{ jjPrefix: 'WAR', competitorSku: 'DS_BCSQ_100970', price: 1, url: 'u1' },
		{ jjPrefix: 'WAR', competitorSku: 'DS_BCSX_101255', price: 1, url: 'u2' },
		{ jjPrefix: 'WAR', competitorSku: 'DS_BCSQ_999?', price: 1, url: 'u3' },
	],
});
const catalog = [
	{ sku: 'WAR-100970', searchable_sku: '100970', status: 1, jj_prefix: 'WAR' },
	{ sku: 'WAR-101255', searchable_sku: '101255', status: 1, jj_prefix: 'WAR' },
];

function files(dir, payload) {
	const snap = path.join(dir, 'tps-collect-x.json.gz');
	fs.writeFileSync(snap, zlib.gzipSync(JSON.stringify(payload)));
	const cat = path.join(dir, 'products.json');
	fs.writeFileSync(cat, JSON.stringify(catalog));
	return { snap, cat, out: path.join(dir, 'audit') };
}

test('the audit reads a gzipped snapshot, finds the unmapped ds_ code and proposes the final prefixes', (t) => {
	quiet(t);
	const { main } = withMapping(t, [{ jj_prefix: 'WAR', brand_name: 'WARN', tps_code: 'warn', tps_sku_prefixes: ['DS_BCSQ_'] }]);
	const { snap, cat, out } = files(folder(t), snapshot());
	main(['node', 'audit', '--snapshot', snap, '--catalog', cat, '--out', out]);
	const audit = fs.readFileSync(path.join(out, 'audit.csv'), 'utf8');
	assert.match(audit, /DS_BCSX_=1 \(not mapped\)/);
	assert.match(fs.readFileSync(path.join(out, 'unmapped-prefixes.csv'), 'utf8'), /DS_BCSX_/);
	assert.strictEqual(fs.readFileSync(path.join(out, 'proposal-with-prefixes.txt'), 'utf8'), 'WAR: tps_code: "warn", tps_sku_prefixes: ["DS_BCSQ_", "DS_BCSX_"]\n');
});

test('another store snapshot, no mapping or an unknown flag stop the audit', (t) => {
	quiet(t);
	const dir = folder(t);
	const { snap, cat, out } = files(dir, snapshot('mytruckpoint'));
	const mapped = withMapping(t, [{ jj_prefix: 'WAR', brand_name: 'WARN', tps_code: 'warn', tps_sku_prefixes: [] }]);
	assert.throws(() => mapped.main(['node', 'audit', '--snapshot', snap, '--catalog', cat, '--out', out]), /not a Truck Part Superstore snapshot/);
	assert.throws(() => mapped.main(['node', 'audit', '--snapshot', snap, '--catalog', cat, '--out', out, '--write']), /unknown argument --write/);
	const good = files(dir, snapshot());
	const none = withMapping(t, [{ jj_prefix: 'WAR', brand_name: 'WARN' }]);
	assert.throws(() => none.main(['node', 'audit', '--snapshot', good.snap, '--catalog', good.cat, '--out', good.out]), /no brand is mapped/);
});
