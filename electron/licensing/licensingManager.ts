import os from 'node:os';
import type { ActivateDesktopLicenseInput, DesktopLicenseStatus } from '../../shared/licensing';
import { DeviceIdentity, loadOrCreateDeviceIdentity } from './deviceIdentity';
import { PlatformApiError, PlatformLicensingClient } from './platformClient';
import { LicenseTokenStore, PersistedLicenseRecord } from './tokenStore';
import { evaluateLocalLicenseToken, verifySignedLicenseToken } from './tokenVerifier';

export class DesktopLicensingManager {
  private readonly identity: DeviceIdentity;
  private readonly store: LicenseTokenStore;
  private readonly client: PlatformLicensingClient;
  private readonly appVersion: string;
  private currentStatus: DesktopLicenseStatus;

  constructor(
    userDataDir: string,
    options?: {
      appVersion?: string;
      client?: PlatformLicensingClient;
      store?: LicenseTokenStore;
    },
  ) {
    this.identity = loadOrCreateDeviceIdentity(userDataDir);
    this.store = options?.store ?? new LicenseTokenStore(userDataDir);
    this.client = options?.client ?? new PlatformLicensingClient(5000);
    this.appVersion = options?.appVersion ?? '0.1.0';
    this.currentStatus = this.computeStatusFromDisk(this.store.load());
  }

  getClient(): PlatformLicensingClient {
    return this.client;
  }

  getIdentity(): DeviceIdentity {
    return this.identity;
  }

  getStatus(): DesktopLicenseStatus {
    return this.currentStatus;
  }

  assertWriteAllowed(): void {
    if (!this.currentStatus.canWriteAccounting) {
      throw new Error(
        this.currentStatus.warningMessage ||
          'Subscription is inactive or expired. Existing records remain readable and exportable.',
      );
    }
  }

  async initialize(): Promise<DesktopLicenseStatus> {
    const record = this.store.load();
    this.currentStatus = this.computeStatusFromDisk(record);

    if (record.accessToken && record.organizationId && record.deviceId && record.licenseToken) {
      try {
        await this.refreshOnline();
      } catch {
        // Keep local offline-grace evaluation if network is unavailable or times out.
      }
    }

    return this.currentStatus;
  }

  async activate(input: ActivateDesktopLicenseInput): Promise<DesktopLicenseStatus> {
    const baseUrl = input.platformBaseUrl.trim().replace(/\/+$/, '');
    const loginRes = await this.client.login(baseUrl, input.email.trim(), input.password);
    const keyBundle = await this.client.fetchPublicKeys(baseUrl);
    const orgs = await this.client.listOrganizations(baseUrl, loginRes.accessToken);
    if (!orgs.length) {
      throw new Error('No active organizations found for this account');
    }

    const targetOrg = input.organizationId
      ? orgs.find((o) => o.id === input.organizationId)
      : orgs[0];
    if (!targetOrg) {
      throw new Error('Selected organization was not found or is inaccessible');
    }

    const device = await this.client.registerDevice(baseUrl, loginRes.accessToken, targetOrg.id, {
      installationId: this.identity.installationId,
      devicePublicId: this.identity.devicePublicId,
      deviceName: input.deviceName?.trim() || os.hostname() || 'VyaparFlow Desktop',
      osPlatform: process.platform,
      osVersion: os.release(),
      appVersion: this.appVersion,
    });

    const activated = await this.client.activateDevice(
      baseUrl,
      loginRes.accessToken,
      targetOrg.id,
      device.id,
    );

    // Cryptographically verify returned token locally before persisting.
    verifySignedLicenseToken(activated.licenseToken, keyBundle.keys, {
      deviceId: device.id,
      organizationId: targetOrg.id,
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const nextRecord: PersistedLicenseRecord = {
      platformBaseUrl: baseUrl,
      organizationId: targetOrg.id,
      deviceId: device.id,
      licenseToken: activated.licenseToken,
      accessToken: loginRes.accessToken,
      lastValidatedUtcSeconds: nowSec,
      publicKeys: keyBundle.keys,
      activeKid: keyBundle.activeKid,
    };

    this.store.save(nextRecord);
    this.currentStatus = this.computeStatusFromDisk(nextRecord);
    return this.currentStatus;
  }

  async refreshOnline(): Promise<DesktopLicenseStatus> {
    const record = this.store.load();
    if (!record.accessToken || !record.organizationId || !record.deviceId) {
      this.currentStatus = this.computeStatusFromDisk(record);
      return this.currentStatus;
    }

    try {
      const keyBundle = await this.client.fetchPublicKeys(record.platformBaseUrl);
      const mergedKeys = { ...record.publicKeys, ...keyBundle.keys };

      const res = record.licenseToken
        ? await this.client.refreshLicense(record.platformBaseUrl, record.accessToken, {
            token: record.licenseToken,
            appVersion: this.appVersion,
            clientClockUtc: new Date().toISOString(),
          })
        : await this.client.validateLicense(record.platformBaseUrl, record.accessToken, {
            organizationId: record.organizationId,
            deviceId: record.deviceId,
            appVersion: this.appVersion,
            clientClockUtc: new Date().toISOString(),
          });

      verifySignedLicenseToken(res.licenseToken, mergedKeys, {
        deviceId: record.deviceId,
        organizationId: record.organizationId,
      });

      const nowSec = Math.floor(Date.now() / 1000);
      const updated: PersistedLicenseRecord = {
        ...record,
        licenseToken: res.licenseToken,
        publicKeys: mergedKeys,
        activeKid: keyBundle.activeKid,
        lastValidatedUtcSeconds: Math.max(record.lastValidatedUtcSeconds ?? 0, nowSec),
      };
      this.store.save(updated);
      this.currentStatus = this.computeStatusFromDisk(updated);
      return this.currentStatus;
    } catch (err) {
      if (err instanceof PlatformApiError && (err.statusCode === 401 || err.statusCode === 403)) {
        const msg = err.message.toLowerCase();
        const mode: DesktopLicenseStatus['validationMode'] = msg.includes('suspend')
          ? 'suspended'
          : msg.includes('expir')
            ? 'expired'
            : 'revoked';
        this.currentStatus = {
          ...this.computeStatusFromDisk(record),
          activationStatus: mode === 'revoked' ? 'revoked' : 'inactive',
          validationMode: mode,
          canWriteAccounting: false,
          warningMessage: err.message,
        };
        return this.currentStatus;
      }
      this.currentStatus = this.computeStatusFromDisk(record);
      return this.currentStatus;
    }
  }

  async deactivate(reason?: string): Promise<DesktopLicenseStatus> {
    const record = this.store.load();
    if (record.accessToken && record.organizationId && record.deviceId) {
      await this.client.deactivateDevice(
        record.platformBaseUrl,
        record.accessToken,
        record.organizationId,
        record.deviceId,
        reason,
      );
    }

    const cleared: PersistedLicenseRecord = {
      ...record,
      licenseToken: null,
      accessToken: null,
    };
    this.store.save(cleared);
    this.currentStatus = this.computeStatusFromDisk(cleared);
    return this.currentStatus;
  }

  private computeStatusFromDisk(record: PersistedLicenseRecord): DesktopLicenseStatus {
    const evalResult = evaluateLocalLicenseToken({
      token: record.licenseToken,
      publicKeys: record.publicKeys,
      deviceId: record.deviceId,
      organizationId: record.organizationId,
      lastValidatedUtcSeconds: record.lastValidatedUtcSeconds,
    });

    const payload = evalResult.payload;
    const isUnlicensed = evalResult.mode === 'unlicensed';
    const canWrite = isUnlicensed || evalResult.valid;

    return {
      installationId: this.identity.installationId,
      deviceId: record.deviceId,
      organizationId: record.organizationId,
      platformBaseUrl: record.platformBaseUrl,
      activationStatus: evalResult.valid
        ? 'active'
        : evalResult.mode === 'revoked'
          ? 'revoked'
          : record.deviceId
            ? 'inactive'
            : 'unregistered',
      validationMode: evalResult.mode,
      planCode: payload?.planCode ?? null,
      subscriptionStatus: payload?.status ?? null,
      entitlementVersion: payload?.entitlementVersion ?? null,
      expiresAt: payload ? new Date(payload.exp * 1000).toISOString() : null,
      offlineGraceUntil: payload ? new Date(payload.offlineGraceUntil * 1000).toISOString() : null,
      lastValidatedAt: record.lastValidatedUtcSeconds
        ? new Date(record.lastValidatedUtcSeconds * 1000).toISOString()
        : null,
      limits: payload?.limits ?? {
        deviceLimit: 0,
        userLimit: 0,
        companyLimit: 0,
        storageLimitMb: 0,
      },
      features: payload?.features ?? {},
      canWriteAccounting: canWrite,
      warningMessage: evalResult.reason ?? null,
    };
  }
}
