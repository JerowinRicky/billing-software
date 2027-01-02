"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DesktopLicensingManager = void 0;
const node_os_1 = __importDefault(require("node:os"));
const deviceIdentity_1 = require("./deviceIdentity");
const platformClient_1 = require("./platformClient");
const tokenStore_1 = require("./tokenStore");
const tokenVerifier_1 = require("./tokenVerifier");
class DesktopLicensingManager {
    identity;
    store;
    client;
    appVersion;
    currentStatus;
    constructor(userDataDir, options) {
        this.identity = (0, deviceIdentity_1.loadOrCreateDeviceIdentity)(userDataDir);
        this.store = options?.store ?? new tokenStore_1.LicenseTokenStore(userDataDir);
        this.client = options?.client ?? new platformClient_1.PlatformLicensingClient(5000);
        this.appVersion = options?.appVersion ?? '0.1.0';
        this.currentStatus = this.computeStatusFromDisk(this.store.load());
    }
    getClient() {
        return this.client;
    }
    getIdentity() {
        return this.identity;
    }
    getStatus() {
        return this.currentStatus;
    }
    assertWriteAllowed() {
        if (!this.currentStatus.canWriteAccounting) {
            throw new Error(this.currentStatus.warningMessage ||
                'Subscription is inactive or expired. Existing records remain readable and exportable.');
        }
    }
    async initialize() {
        const record = this.store.load();
        this.currentStatus = this.computeStatusFromDisk(record);
        if (record.accessToken && record.organizationId && record.deviceId && record.licenseToken) {
            try {
                await this.refreshOnline();
            }
            catch {
                // Keep local offline-grace evaluation if network is unavailable or times out.
            }
        }
        return this.currentStatus;
    }
    async activate(input) {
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
            deviceName: input.deviceName?.trim() || node_os_1.default.hostname() || 'VyaparFlow Desktop',
            osPlatform: process.platform,
            osVersion: node_os_1.default.release(),
            appVersion: this.appVersion,
        });
        const activated = await this.client.activateDevice(baseUrl, loginRes.accessToken, targetOrg.id, device.id);
        // Cryptographically verify returned token locally before persisting.
        (0, tokenVerifier_1.verifySignedLicenseToken)(activated.licenseToken, keyBundle.keys, {
            deviceId: device.id,
            organizationId: targetOrg.id,
        });
        const nowSec = Math.floor(Date.now() / 1000);
        const nextRecord = {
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
    async refreshOnline() {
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
            (0, tokenVerifier_1.verifySignedLicenseToken)(res.licenseToken, mergedKeys, {
                deviceId: record.deviceId,
                organizationId: record.organizationId,
            });
            const nowSec = Math.floor(Date.now() / 1000);
            const updated = {
                ...record,
                licenseToken: res.licenseToken,
                publicKeys: mergedKeys,
                activeKid: keyBundle.activeKid,
                lastValidatedUtcSeconds: Math.max(record.lastValidatedUtcSeconds ?? 0, nowSec),
            };
            this.store.save(updated);
            this.currentStatus = this.computeStatusFromDisk(updated);
            return this.currentStatus;
        }
        catch (err) {
            if (err instanceof platformClient_1.PlatformApiError && (err.statusCode === 401 || err.statusCode === 403)) {
                const msg = err.message.toLowerCase();
                const mode = msg.includes('suspend')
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
    async deactivate(reason) {
        const record = this.store.load();
        if (record.accessToken && record.organizationId && record.deviceId) {
            await this.client.deactivateDevice(record.platformBaseUrl, record.accessToken, record.organizationId, record.deviceId, reason);
        }
        const cleared = {
            ...record,
            licenseToken: null,
            accessToken: null,
        };
        this.store.save(cleared);
        this.currentStatus = this.computeStatusFromDisk(cleared);
        return this.currentStatus;
    }
    computeStatusFromDisk(record) {
        const evalResult = (0, tokenVerifier_1.evaluateLocalLicenseToken)({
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
exports.DesktopLicensingManager = DesktopLicensingManager;
