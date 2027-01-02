const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateKeyPairSync, sign: cryptoSign } = require('node:crypto');

const { loadOrCreateDeviceIdentity } = require('../dist-electron/electron/licensing/deviceIdentity');
const { LicenseTokenStore } = require('../dist-electron/electron/licensing/tokenStore');
const {
  verifySignedLicenseToken,
  evaluateLocalLicenseToken,
} = require('../dist-electron/electron/licensing/tokenVerifier');
const { PlatformLicensingClient } = require('../dist-electron/electron/licensing/platformClient');
const { DesktopLicensingManager } = require('../dist-electron/electron/licensing/licensingManager');
const { DatabaseManager } = require('../dist-electron/electron/db/database');

function signEd25519(privateKeyPem, kid, payload) {
  const header = { alg: 'EdDSA', typ: 'VFL+jwt', ver: 1, kid };
  const input = `v1.${Buffer.from(JSON.stringify(header)).toString('base64url')}.${Buffer.from(
    JSON.stringify(payload),
  ).toString('base64url')}`;
  const sig = cryptoSign(null, Buffer.from(input, 'utf8'), privateKeyPem).toString('base64url');
  return `${input}.${sig}`;
}

test('Device identity generates UUID on first run and persists across restarts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-id-'));
  try {
    const first = loadOrCreateDeviceIdentity(dir);
    assert.match(first.installationId, /^[0-9a-f-]{36}$/i);
    assert.ok(first.devicePublicId.startsWith('vfd_'));

    const second = loadOrCreateDeviceIdentity(dir);
    assert.equal(second.installationId, first.installationId);
    assert.equal(second.devicePublicId, first.devicePublicId);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Ed25519 verification, wrong-device, key rotation, offline grace & clock rollback', () => {
  const k1 = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const k2 = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const publicKeys = { v1: k1.publicKey, v2: k2.publicKey };
  const now = 1_800_000_000;

  const basePayload = {
    iss: 'vyaparflow-platform',
    aud: 'vyaparflow-desktop',
    jti: 'jti-1',
    orgId: 'org-1',
    deviceId: 'dev-1',
    subscriptionId: 'sub-1',
    planCode: 'basic_monthly',
    entitlementVersion: 1,
    status: 'active',
    iat: now,
    exp: now + 86400,
    offlineGraceUntil: now + 7 * 86400,
    limits: { deviceLimit: 2, userLimit: 3, companyLimit: 2, storageLimitMb: 1024 },
    features: { advanced_reports: true },
  };

  const tok1 = signEd25519(k1.privateKey, 'v1', basePayload);
  const tok2 = signEd25519(k2.privateKey, 'v2', { ...basePayload, entitlementVersion: 2 });

  // Valid signature & key rotation
  assert.equal(
    verifySignedLicenseToken(tok1, publicKeys, { deviceId: 'dev-1', organizationId: 'org-1' })
      .header.kid,
    'v1',
  );
  assert.equal(
    verifySignedLicenseToken(tok2, publicKeys, { deviceId: 'dev-1', organizationId: 'org-1' })
      .header.kid,
    'v2',
  );

  // Wrong device rejected
  assert.throws(
    () =>
      verifySignedLicenseToken(tok1, publicKeys, { deviceId: 'dev-other', organizationId: 'org-1' }),
    /deviceId/,
  );

  // Paid offline grace (7 days) & grace expiry
  assert.equal(
    evaluateLocalLicenseToken({
      token: tok1,
      publicKeys,
      deviceId: 'dev-1',
      organizationId: 'org-1',
      lastValidatedUtcSeconds: now,
      nowSeconds: now + 3 * 86400,
    }).mode,
    'offline_grace',
  );
  assert.equal(
    evaluateLocalLicenseToken({
      token: tok1,
      publicKeys,
      deviceId: 'dev-1',
      organizationId: 'org-1',
      lastValidatedUtcSeconds: now,
      nowSeconds: now + 8 * 86400,
    }).mode,
    'expired',
  );

  // Trial offline grace (2 days)
  const trialTok = signEd25519(k1.privateKey, 'v1', {
    ...basePayload,
    status: 'trialing',
    offlineGraceUntil: now + 2 * 86400,
  });
  assert.equal(
    evaluateLocalLicenseToken({
      token: trialTok,
      publicKeys,
      deviceId: 'dev-1',
      organizationId: 'org-1',
      lastValidatedUtcSeconds: now,
      nowSeconds: now + 86400 + 3600,
    }).mode,
    'offline_grace',
  );
  assert.equal(
    evaluateLocalLicenseToken({
      token: trialTok,
      publicKeys,
      deviceId: 'dev-1',
      organizationId: 'org-1',
      lastValidatedUtcSeconds: now,
      nowSeconds: now + 3 * 86400,
    }).mode,
    'expired',
  );

  // Clock rollback detection
  assert.equal(
    evaluateLocalLicenseToken({
      token: tok1,
      publicKeys,
      deviceId: 'dev-1',
      organizationId: 'org-1',
      lastValidatedUtcSeconds: now + 5000,
      nowSeconds: now + 100,
    }).mode,
    'clock_rollback_detected',
  );
});

test('DesktopLicensingManager handles backend timeout/unavailable, suspension & preserves SQLite DB', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-mgr-'));
  let db;
  try {
    db = await DatabaseManager.create(dir);
    const companyBefore = db.getActiveCompany();
    assert.ok(companyBefore);

    const k1 = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const now = Math.floor(Date.now() / 1000);
    const expiredTokenWithGrace = signEd25519(k1.privateKey, 'v1', {
      iss: 'vyaparflow-platform',
      aud: 'vyaparflow-desktop',
      jti: 'jti-grace',
      orgId: 'org-1',
      deviceId: 'dev-1',
      subscriptionId: 'sub-1',
      planCode: 'basic_monthly',
      entitlementVersion: 1,
      status: 'active',
      iat: now - 7200,
      exp: now - 60,
      offlineGraceUntil: now + 5 * 86400,
      limits: { deviceLimit: 2, userLimit: 3, companyLimit: 2, storageLimitMb: 1024 },
      features: { advanced_reports: true },
    });

    const store = new LicenseTokenStore(dir, undefined, { allowPlaintextFallback: true });
    store.save({
      platformBaseUrl: 'http://127.0.0.1:59999',
      organizationId: 'org-1',
      deviceId: 'dev-1',
      licenseToken: expiredTokenWithGrace,
      accessToken: 'jwt-1',
      lastValidatedUtcSeconds: now - 7200,
      publicKeys: { v1: k1.publicKey },
      activeKid: 'v1',
    });

    const client = new PlatformLicensingClient(200);
    client.setFetchForTesting(async () => {
      const err = new Error('Simulated timeout');
      err.name = 'TimeoutError';
      throw err;
    });

    const mgr = new DesktopLicensingManager(dir, { client, store });
    const status = await mgr.initialize();
    assert.equal(status.validationMode, 'offline_grace');
    assert.equal(status.canWriteAccounting, true);
    assert.equal(status.licenseToken, undefined); // Never leaked in status DTO

    // Simulate backend returning 403 suspended -> writes blocked, SQLite untouched
    client.setFetchForTesting(async (url) => {
      if (String(url).includes('/public-keys')) {
        return new Response(JSON.stringify({ activeKid: 'v1', keys: { v1: k1.publicKey } }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ message: 'Subscription is suspended' }), { status: 403 });
    });
    const susp = await mgr.refreshOnline();
    assert.equal(susp.validationMode, 'suspended');
    assert.equal(susp.canWriteAccounting, false);
    assert.throws(() => mgr.assertWriteAllowed());

    // Local SQLite company database remains intact and readable
    const companyAfter = db.getActiveCompany();
    assert.equal(companyAfter.id, companyBefore.id);
    assert.ok(db.listCompanies().length >= 1);

    // No plaintext fallback when encryption is unavailable and allowPlaintextFallback is false
    const strictStore = new LicenseTokenStore(
      dir,
      { isAvailable: () => false, encrypt: (s) => s, decrypt: (s) => s },
      { allowPlaintextFallback: false },
    );
    assert.throws(
      () =>
        strictStore.save({
          platformBaseUrl: 'https://api.vyaparflow.in',
          organizationId: 'org-1',
          deviceId: 'dev-1',
          licenseToken: 'v1.a.b.c',
          accessToken: 'jwt-secret',
          lastValidatedUtcSeconds: now,
          publicKeys: {},
          activeKid: 'v1',
        }),
      /safeStorage/,
    );

    // Corrupted license-store.json handled safely
    fs.writeFileSync(path.join(dir, 'license-store.json'), '{corrupt-json', 'utf8');
    const recovered = strictStore.load();
    assert.equal(recovered.licenseToken, null);
  } finally {
    db?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
