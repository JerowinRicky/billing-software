import fs from 'node:fs';
import path from 'node:path';

export interface PersistedLicenseRecord {
  platformBaseUrl: string;
  organizationId: string | null;
  deviceId: string | null;
  licenseToken: string | null;
  accessToken: string | null;
  lastValidatedUtcSeconds: number | null;
  publicKeys: Record<string, string>;
  activeKid: string | null;
}

export interface SecretProtector {
  isAvailable(): boolean;
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}

export function createElectronSafeStorageProtector(): SecretProtector {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { safeStorage } = require('electron') as typeof import('electron');
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function') {
      return {
        isAvailable: () => safeStorage.isEncryptionAvailable(),
        encrypt: (plain: string) => safeStorage.encryptString(plain).toString('base64'),
        decrypt: (cipher: string) => safeStorage.decryptString(Buffer.from(cipher, 'base64')),
      };
    }
  } catch {
    // Headless Node test context without Electron safeStorage.
  }
  return {
    isAvailable: () => false,
    encrypt: (plain: string) => plain,
    decrypt: (cipher: string) => cipher,
  };
}

interface StoredDiskShape {
  encrypted: boolean;
  payload: string;
}

export class LicenseTokenStore {
  private readonly filePath: string;
  private readonly protector: SecretProtector;
  private readonly allowPlaintextFallback: boolean;

  constructor(
    userDataDir: string,
    protector?: SecretProtector,
    options?: { allowPlaintextFallback?: boolean },
  ) {
    this.filePath = path.join(userDataDir, 'license-store.json');
    this.protector = protector ?? createElectronSafeStorageProtector();
    this.allowPlaintextFallback =
      options?.allowPlaintextFallback ?? process.env.NODE_ENV === 'test';
  }

  load(): PersistedLicenseRecord {
    const empty: PersistedLicenseRecord = {
      platformBaseUrl: 'http://127.0.0.1:4000',
      organizationId: null,
      deviceId: null,
      licenseToken: null,
      accessToken: null,
      lastValidatedUtcSeconds: null,
      publicKeys: {},
      activeKid: null,
    };

    try {
      if (!fs.existsSync(this.filePath)) {
        return empty;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const disk = JSON.parse(raw) as StoredDiskShape;
      const jsonStr = disk.encrypted ? this.protector.decrypt(disk.payload) : disk.payload;
      const parsed = JSON.parse(jsonStr) as Partial<PersistedLicenseRecord>;
      return {
        platformBaseUrl:
          typeof parsed.platformBaseUrl === 'string' && parsed.platformBaseUrl
            ? parsed.platformBaseUrl
            : empty.platformBaseUrl,
        organizationId: typeof parsed.organizationId === 'string' ? parsed.organizationId : null,
        deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : null,
        licenseToken: typeof parsed.licenseToken === 'string' ? parsed.licenseToken : null,
        accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : null,
        lastValidatedUtcSeconds:
          typeof parsed.lastValidatedUtcSeconds === 'number'
            ? parsed.lastValidatedUtcSeconds
            : null,
        publicKeys:
          parsed.publicKeys && typeof parsed.publicKeys === 'object' ? parsed.publicKeys : {},
        activeKid: typeof parsed.activeKid === 'string' ? parsed.activeKid : null,
      };
    } catch {
      return empty;
    }
  }

  save(record: PersistedLicenseRecord): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const serialized = JSON.stringify(record);
    const useEncryption = this.protector.isAvailable();
    const containsSensitiveTokens = Boolean(record.licenseToken || record.accessToken);
    if (!useEncryption && containsSensitiveTokens && !this.allowPlaintextFallback) {
      throw new Error(
        'OS credential encryption (safeStorage) is unavailable; refusing to store plaintext tokens',
      );
    }
    const disk: StoredDiskShape = {
      encrypted: useEncryption,
      payload: useEncryption ? this.protector.encrypt(serialized) : serialized,
    };
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(disk, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }
}
