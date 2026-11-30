/* Pure matching rules between Keystone FTP rows and Product.keystone_code.
 *
 * The FTP VCPNs are uppercase (I24EVO1103). Product codes are built from
 * vendors_prefix.js and once carried lowercase prefixes (i24, i43), which an
 * exact Map lookup silently dropped: INJEN and ICON never got a Keystone cost.
 * Every key and every probe goes through normalizeKeystoneCode so case can
 * never hide a brand again.
 */

/** @param {unknown} code @returns {string} */
function normalizeKeystoneCode(code) {
  if (code === null || code === undefined) return "";
  return String(code).trim().toUpperCase();
}

/**
 * Revolution Gear: Keystone uses RGAEV..., some products were generated as RGAREV...
 * @param {string} code @returns {string[]}
 */
function getEquivalentKeystoneCodes(code) {
  const normalized = normalizeKeystoneCode(code);
  if (normalized.startsWith("RGAEV")) return [normalized, `RGAR${normalized.slice(3)}`];
  if (normalized.startsWith("RGAREV")) return [normalized, `RGA${normalized.slice(4)}`];
  return [normalized];
}

/** On a keystone_code collision, prefer the SKU that does NOT end with "-". */
function preferSku(currentSku, candidateSku) {
  if (!currentSku) return candidateSku;
  if (currentSku.endsWith("-") && !candidateSku.endsWith("-")) return candidateSku;
  return currentSku;
}

/**
 * @param {Array<{ sku: string, keystone_code: string | null }>} products
 * @returns {{ codeToSku: Map<string, string>, collisionsResolved: number }}
 */
function buildKeystoneCodeIndex(products) {
  const codeToSku = new Map();
  let collisionsResolved = 0;
  for (const p of products) {
    const code = normalizeKeystoneCode(p.keystone_code);
    if (!code) continue;
    const current = codeToSku.get(code);
    const chosen = preferSku(current, p.sku);
    if (current && chosen !== current) collisionsResolved++;
    codeToSku.set(code, chosen);
  }
  return { codeToSku, collisionsResolved };
}

function findFirst(codeToSku, code) {
  for (const candidate of getEquivalentKeystoneCodes(code)) {
    const sku = codeToSku.get(candidate);
    if (sku) return sku;
  }
  return null;
}

/**
 * Matches a feed row to a Product: VCPN equivalents first, then the
 * VendorCode + ManufacturerPartNo fallback.
 * @returns {string | null}
 */
function matchSku(codeToSku, vcpn, vendorCode, manufacturerPartNo) {
  const byVcpn = findFirst(codeToSku, vcpn);
  if (byVcpn) return byVcpn;
  if (!vendorCode || !manufacturerPartNo) return null;
  const fallback = `${vendorCode}${manufacturerPartNo}`;
  if (normalizeKeystoneCode(fallback) === normalizeKeystoneCode(vcpn)) return null;
  return findFirst(codeToSku, fallback);
}

module.exports = {
  normalizeKeystoneCode,
  getEquivalentKeystoneCodes,
  preferSku,
  buildKeystoneCodeIndex,
  matchSku,
};
