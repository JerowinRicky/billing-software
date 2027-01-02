const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, generateKeyPairSync } = require('node:crypto');

const PLATFORM_ROOT = 'C:\\Projects\\vyaparflow-platform';
const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl.includes('vyaparflow_platform_test')) {
  throw new Error('E2E test requires DATABASE_URL pointing to vyaparflow_platform_test');
}

// Configure platform env before importing Nest AppModule
const pair = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
process.env.NODE_ENV = 'test';
process.env.LICENSE_SIGNING_KEY_ID = 'v1';
process.env.LICENSE_SIGNING_PRIVATE_KEY = pair.privateKey;
process.env.LICENSE_SIGNING_PUBLIC_KEY = pair.publicKey;
process.env.RAZORPAY_MODE = 'test';
process.env.RAZORPAY_KEY_ID = 'rzp_test_placeholder_key';
process.env.RAZORPAY_KEY_SECRET = 'test_razorpay_key_secret_placeholder';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_razorpay_webhook_secret_placeholder';

const { ValidationPipe } = require(path.join(PLATFORM_ROOT, 'node_modules/@nestjs/common'));
const { NestFactory } = require(path.join(PLATFORM_ROOT, 'node_modules/@nestjs/core'));
const { AppModule } = require(path.join(PLATFORM_ROOT, 'dist/app.module'));
const { PrismaService } = require(path.join(PLATFORM_ROOT, 'dist/prisma/prisma.service'));
const { LocalTestEmailProvider } = require(
  path.join(PLATFORM_ROOT, 'dist/modules/auth/email.provider'),
);
const { AllExceptionsFilter } = require(
  path.join(PLATFORM_ROOT, 'dist/common/filters/all-exceptions.filter'),
);

const { DesktopLicensingManager } = require('../dist-electron/electron/licensing/licensingManager');
const { LicenseTokenStore } = require('../dist-electron/electron/licensing/tokenStore');
const { DatabaseManager } = require('../dist-electron/electron/db/database');

test('E2E: Desktop Licensing <-> Live Platform Backend', async () => {
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter(false));
  await app.listen(0);

  const baseUrl = await app.getUrl();
  const prisma = app.get(PrismaService);
  const emailProvider = app.get(LocalTestEmailProvider);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-e2e-'));
  let db;

  const email = `e2e-desk-${randomUUID().slice(0, 8)}@example.com`;
  let userId = null;
  let orgId = null;

  try {
    db = await DatabaseManager.create(userDataDir);

    // Register, verify email, login & create org + free subscription on platform
    const reg = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'StrongPass@123', fullName: 'E2E Desktop' }),
    }).then((r) => r.json());
    userId = reg.userId;

    const vTok = emailProvider.getLatestTokenFor(email, 'email_verification');
    await fetch(`${baseUrl}/api/v1/auth/verify-email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: vTok }),
    });

    const login = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'StrongPass@123' }),
    }).then((r) => r.json());

    const org = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${login.accessToken}`,
      },
      body: JSON.stringify({ name: 'E2E Desktop Org' }),
    }).then((r) => r.json());
    orgId = org.id;

    const plans = await fetch(`${baseUrl}/api/v1/plans`).then((r) => r.json());
    const freePlan = plans.find((p) => p.code === 'free_monthly');

    await fetch(`${baseUrl}/api/v1/organizations/${orgId}/subscriptions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${login.accessToken}`,
      },
      body: JSON.stringify({ planId: freePlan.id, mode: 'free' }),
    });

    // 1-3: Desktop registers, activates, and verifies Ed25519 token
    const testStore = () => new LicenseTokenStore(userDataDir, undefined, { allowPlaintextFallback: true });
    const mgr1 = new DesktopLicensingManager(userDataDir, { store: testStore() });
    const activeStatus = await mgr1.activate({
      platformBaseUrl: baseUrl,
      email,
      password: 'StrongPass@123',
    });
    assert.equal(activeStatus.activationStatus, 'active');
    assert.equal(activeStatus.validationMode, 'online_fresh');
    assert.equal(activeStatus.planCode, 'free_monthly');
    assert.equal(activeStatus.canWriteAccounting, true);
    const installId = activeStatus.installationId;
    const deviceId = activeStatus.deviceId;

    // 4-6: Restart DesktopLicensingManager -> device identity & active license persist
    const mgr2 = new DesktopLicensingManager(userDataDir, { store: testStore() });
    assert.equal(mgr2.getIdentity().installationId, installId);
    const restarted = await mgr2.initialize();
    assert.equal(restarted.deviceId, deviceId);
    assert.equal(restarted.validationMode, 'online_fresh');

    // 7-9: Simulate backend unavailability -> offline grace / local verification still works
    await app.close();
    const mgrOffline = new DesktopLicensingManager(userDataDir, { store: testStore() });
    const offlineStatus = await mgrOffline.initialize();
    assert.equal(offlineStatus.activationStatus, 'active');
    assert.equal(offlineStatus.canWriteAccounting, true);

    // 10-12: Re-boot backend, refresh license, then deactivate device
    const app2 = await NestFactory.create(AppModule, { logger: false });
    app2.setGlobalPrefix('api/v1');
    app2.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app2.listen(new URL(baseUrl).port);

    try {
      const refreshed = await mgrOffline.refreshOnline();
      assert.equal(refreshed.validationMode, 'online_fresh');

      const deactivated = await mgrOffline.deactivate('E2E test cleanup');
      assert.equal(deactivated.activationStatus, 'inactive');
      assert.equal(deactivated.validationMode, 'unlicensed');

      // Local SQLite accounting database remains completely intact
      assert.ok(db.getActiveCompany());
    } finally {
      await app2.close();
    }
  } finally {
    db?.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    if (orgId) {
      await prisma.licenseValidationLog.deleteMany({ where: { device: { organizationId: orgId } } });
      await prisma.licenseToken.deleteMany({ where: { subscription: { organizationId: orgId } } });
      await prisma.deviceActivation.deleteMany({ where: { subscription: { organizationId: orgId } } });
      await prisma.device.deleteMany({ where: { organizationId: orgId } });
      await prisma.subscriptionEvent.deleteMany({ where: { subscription: { organizationId: orgId } } });
      await prisma.subscriptionItem.deleteMany({ where: { subscription: { organizationId: orgId } } });
      await prisma.subscription.deleteMany({ where: { organizationId: orgId } });
      await prisma.auditLog.deleteMany({ where: { organizationId: orgId } });
      await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } });
      await prisma.organization.deleteMany({ where: { id: orgId } });
    }
    await prisma.loginAttempt.deleteMany({ where: { email } });
    if (userId) {
      await prisma.auditLog.deleteMany({ where: { actorUserId: userId } });
      await prisma.refreshToken.deleteMany({ where: { userId } });
      await prisma.emailVerificationToken.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect().catch(() => {});
  }
});
