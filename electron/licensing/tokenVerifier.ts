import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type { DesktopLicenseLimits } from '../../shared/licensing';

export interface VerifiedLicenseHeader {
  alg: 'EdDSA';
  typ: 'VFL+jwt';
  ver: 1;
  kid: string;
}

export interface VerifiedLicensePayload {
  iss: string;
  aud: string;
  jti: string;
  orgId: string;
  deviceId: string;
  subscriptionId: string;
  planCode: string;
  entitlementVersion: number;
  status: string;
  iat: number;
  exp: number;
  offlineGraceUntil: number;
  limits: DesktopLicenseLimits;
  features: Record<string, boolean>;
}

export interface LocalTokenEvaluation {
  valid: boolean;
  mode:
    | 'online_fresh'
    | 'offline_grace'
    | 'expired'
    | 'suspended'
    | 'revoked'
    | 'clock_rollback_detected'
    | 'unlicensed';
  reason?: string;
  payload?: VerifiedLicensePayload;
}

const CLOCK_ROLLBACK_TOLERANCE_SECONDS = 300;

export function verifySignedLicenseToken(
  token: string,
  publicKeys: Record<string, string>,
  expected: {
    issuer?: string;
    audience?: string;
    deviceId?: string | null;
    organizationId?: string | null;
  },
): { header: VerifiedLicenseHeader; payload: VerifiedLicensePayload } {
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Malformed license token');
  }

  let header: VerifiedLicenseHeader;
  let payload: VerifiedLicensePayload;
  try {
    header = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as VerifiedLicenseHeader;
    payload = JSON.parse(Buffer.from(parts[2], 'base64url').toString('utf8')) as VerifiedLicensePayload;
  } catch {
    throw new Error('Malformed license token JSON');
  }

  if (header.alg !== 'EdDSA' || header.ver !== 1 || !header.kid) {
    throw new Error('Unsupported license token header');
  }

  const pem = publicKeys[header.kid];
  if (!pem) {
    throw new Error(`Unknown signing key ID '${header.kid}'`);
  }

  const pubKey = createPublicKey(pem);
  const signingInput = `${parts[0]}.${parts[1]}.${parts[2]}`;
  const sigBuf = Buffer.from(parts[3], 'base64url');
  const sigValid = cryptoVerify(null, Buffer.from(signingInput, 'utf8'), pubKey, sigBuf);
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

export function evaluateLocalLicenseToken(params: {
  token: string | null;
  publicKeys: Record<string, string>;
  deviceId: string | null;
  organizationId: string | null;
  lastValidatedUtcSeconds: number | null;
  nowSeconds?: number;
}): LocalTokenEvaluation {
  if (!params.token) {
    return { valid: false, mode: 'unlicensed', reason: 'No license token cached' };
  }

  let payload: VerifiedLicensePayload;
  try {
    const verified = verifySignedLicenseToken(params.token, params.publicKeys, {
      deviceId: params.deviceId,
      organizationId: params.organizationId,
    });
    payload = verified.payload;
  } catch (err) {
    return {
      valid: false,
      mode: 'revoked',
      reason: err instanceof Error ? err.message : 'Invalid license token',
    };
  }

  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (
    params.lastValidatedUtcSeconds !== null &&
    nowSec < params.lastValidatedUtcSeconds - CLOCK_ROLLBACK_TOLERANCE_SECONDS
  ) {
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
