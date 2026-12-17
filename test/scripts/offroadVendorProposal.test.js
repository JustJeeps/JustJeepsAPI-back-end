const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const { main } = require('../../scripts/offroad-vendor-proposal');

const item = (vendor, jjPrefix, competitorSku) => ({ vendor, jjPrefix, competitorSku, price: 10, handle: 'jeep-wrangler-aftermarket-performance-upgrade-parts' });

function fixture(t, payload) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offroad-vendors-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const snapshot = path.join(dir, 'snap.json.gz');
	fs.writeFileSync(snapshot, zlib.gzipSync(JSON.stringify(payload)));
	const catalog = path.join(dir, 'products.json');
	fs.writeFileSync(catalog, JSON.stringify([
		...['YA-D44', 'YA-D30', 'YP-C8', 'YP-C9'].map((s) => ({ sku: `YUK-${s}`, searchable_sku: s, status: 1, jj_prefix: 'YUK' })),
		{ sku: 'RKJ-CE-9034', searchable_sku: 'CE-9034', status: 1, jj_prefix: 'RKJ' },
		{ sku: 'RC-1234', searchable_sku: '1234', status: 1, jj_prefix: 'RC' },
	]));
	return { dir, snapshot, catalog, out: path.join(dir, 'out') };
}

test('vendors with 3 matches are proposed with their prefix, fewer go to review, the table is checked, left-out vendors are listed', (t) => {
	const { snapshot, catalog, out } = fixture(t, {
		source: 'offroad',
		items: [
			item('Yukon Gear & Axle', 'YUK', 'YUKYA-D44'), item('Yukon Gear & Axle', 'YUK', 'YUKYA-D30'), item('Yukon Gear & Axle', 'YUK', 'YUKYP-C8'), item('Yukon Gear & Axle', 'YUK', 'YUKZZZ'),
			item('RockJock', 'RKJ', 'RKJCE-9034'),
			item('Rough Country', 'RC', '1234'),
		],
		mixedStats: [{ unassignedVendors: { ICON: 3, 'PRP Seats': 1 } }, { unassignedVendors: { ICON: 2 } }],
	});
	const lines = [];
	const original = console.log;
	console.log = (m) => lines.push(m);
	try {
		main(['node', 'x', '--snapshot', snapshot, '--catalog', catalog, '--out', out]);
	} finally {
		console.log = original;
	}
	const csv = fs.readFileSync(path.join(out, 'vendor-proposal.csv'), 'utf8');
	assert.match(csv, /YUKON GEAR & AXLE,YUK,4,0,3,YUK,4,add/);
	assert.match(csv, /ROCKJOCK,RKJ,1,0,0,,1,leave out/, 'one listing is not enough to learn a prefix');
	assert.match(csv, /ROUGH COUNTRY,RC,1,1,1,,1,in table/);
	assert.strictEqual(fs.readFileSync(path.join(out, 'vendors-proposal.txt'), 'utf8'), '\t"YUKON GEAR & AXLE": { jjPrefix: "YUK", skuPrefixes: ["YUK"] }, // 3 of 4\n');
	assert.strictEqual(fs.readFileSync(path.join(out, 'unassigned-vendors.csv'), 'utf8').trim(), 'Vendor,Products\nICON,5\nPRP Seats,1');
	assert.match(lines[0], /add 1 \(3 matches\), review 0, leave out 1, in table 1, conflicts 0; 2 vendors left out/);
});

test('a snapshot without mixed collections is refused', (t) => {
	const { snapshot, catalog, out } = fixture(t, { source: 'offroad', items: [] });
	assert.throws(() => main(['node', 'x', '--snapshot', snapshot, '--catalog', catalog, '--out', out]), /no mixed collections/);
});

test('a vendor name with quotes, backslashes or a line break stays inside its string literal', (t) => {
	const nasty = "EVIL' } ); process.exit(1); //\\\n'";
	const items = ['YA-D44', 'YA-D30', 'YP-C8'].map((s) => item(nasty, 'YUK', `YUK${s}`));
	const { snapshot, catalog, out } = fixture(t, { source: 'offroad', items, mixedStats: [] });
	const original = console.log;
	console.log = () => {};
	try {
		main(['node', 'x', '--snapshot', snapshot, '--catalog', catalog, '--out', out]);
	} finally {
		console.log = original;
	}
	const line = fs.readFileSync(path.join(out, 'vendors-proposal.txt'), 'utf8');
	const parsed = new Function(`return {${line}};`)();
	assert.deepStrictEqual(Object.keys(parsed), [nasty.trim().toUpperCase()]);
	assert.strictEqual(line.trim().split('\n').length, 1);
});
