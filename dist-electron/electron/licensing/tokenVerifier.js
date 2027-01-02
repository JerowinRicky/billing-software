"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifySignedLicenseToken = verifySignedLicenseToken;
exports.evaluateLocalLicenseToken = evaluateLocalLicenseToken;
const node_crypto_1 = require("node:crypto");
const CLOCK_ROLLBACK_TOLERANCE_SECONDS = 300;
function verifySignedLicenseToken(token, publicKeys, expected) {
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') {
        throw new Error('Malformed license token');
    }
    let header;
    let payload;
    try {
        header = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        payload = JSON.parse(Buffer.from(parts[2], 'base64url').toString('utf8'));
    }
    catch {
        throw new Error('Malformed license token JSON');
    }
    if (header.alg !== 'EdDSA' || header.ver !== 1 || !header.kid) {
        throw new Error('Unsupported license token header');
    }
    const pem = publicKeys[header.kid];
    if (!pem) {
        throw new Error(`Unknown signing key ID '${header.kid}'`);
    }
    const pubKey = (0, node_crypto_1.createPublicKey)(pem);
    const signingInput = `${parts[0]}.${parts[1]}.${parts[2]}`;
    const sigBuf = Buffer.from(parts[3], 'base64url');
    const sigValid = (0, node_crypto_1.verify)(null, Buffer.from(signingInput, 'utf8'), pubKey, sigBuf);
    if (!sigValid) {
        throw new Error('Invalid Ed25519 license signature');
    }
    const expectedIssuer = expected.issuer ?? 'vyaparflow-platform';
    const expectedAudience = expected.audience ?? 'vyaparflow-desktop';
    if (payload.iss !== expectedIssuer || payload.aud !== expectedAudience) {
        throw new Error('License token issuer or audience mismatch');
    }
    if (expected.deviceId && payload.deviceId !== expected.deviceId) {
        throw new Error('License token deviceId mismatch');
    }
    if (expected.organizationId && payload.orgId !== expected.organizationId) {
        throw new Error('License token organizationId mismatch');
    }
    return { header, payload };
}
function evaluateLocalLicenseToken(params) {
    if (!params.token) {
        return { valid: false, mode: 'unlicensed', reason: 'No license token cached' };
    }
    let payload;
    try {
        const verified = verifySignedLicenseToken(params.token, params.publicKeys, {
            deviceId: params.deviceId,
            organizationId: params.organizationId,
        });
        payload = verified.payload;
    }
    catch (err) {
        return {
            valid: false,
            mode: 'revoked',
            reason: err instanceof Error ? err.message : 'Invalid license token',
        };
    }
    const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
    if (params.lastValidatedUtcSeconds !== null &&
        nowSec < params.lastValidatedUtcSeconds - CLOCK_ROLLBACK_TOLERANCE_SECONDS) {
        return {
            valid: false,
            mode: 'clock_rollback_detected',
            reason: 'System clock rollback detected; reconnect online to validate license',
            payload,
        };
    }
    if (payload.status === 'suspended') {
        return {
            valid: false,
            mode: 'suspended',
            reason: 'Subscription is suspended',
            payload,
        };
    }
    if (payload.status === 'cancelled' || payload.status === 'revoked') {
        return {
            valid: false,
            mode: 'revoked',
            reason: `Subscription is ${payload.status}`,
            payload,
        };
    }
    if (payload.status !== 'active' && payload.status !== 'trialing') {
        return {
            valid: false,
            mode: 'expired',
            reason: `Subscription status is '${payload.status}'`,
            payload,
        };
    }
    if (nowSec <= payload.exp) {
        return { valid: true, mode: 'online_fresh', payload };
    }
    if (nowSec <= payload.offlineGraceUntil) {
        return {
            valid: true,
            mode: 'offline_grace',
            reason: 'Running in offline grace period; reconnect soon to refresh license',
            payload,
        };
    }
    return {
        valid: false,
        mode: 'expired',
        reason: 'Offline grace period has expired; please reconnect online',
        payload,
    };
}
