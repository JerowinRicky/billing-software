export type LicenseActivationStatus =
  | 'unregistered'
  | 'active'
  | 'inactive'
  | 'revoked';

export type LicenseValidationMode =
  | 'online_fresh'
  | 'offline_grace'
  | 'unlicensed'
  | 'expired'
  | 'suspended'
  | 'revoked'
  | 'clock_rollback_detected';

export interface DesktopLicenseLimits {
  deviceLimit: number;
  userLimit: number;
  companyLimit: number;
  storageLimitMb: number;
}

export interface DesktopLicenseStatus {
  installationId: string;
  deviceId: string | null;
  organizationId: string | null;
  platformBaseUrl: string;
  activationStatus: LicenseActivationStatus;
  validationMode: LicenseValidationMode;
  planCode: string | null;
  subscriptionStatus: string | null;
  entitlementVersion: number | null;
  expiresAt: string | null;
  offlineGraceUntil: string | null;
  lastValidatedAt: string | null;
  limits: DesktopLicenseLimits;
  features: Record<string, boolean>;
  canWriteAccounting: boolean;
  warningMessage: string | null;
}

export interface ActivateDesktopLicenseInput {
  platformBaseUrl: string;
  email: string;
  password: string;
  organizationId?: string;
  deviceName?: string;
}
