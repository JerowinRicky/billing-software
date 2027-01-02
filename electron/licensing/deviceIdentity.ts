import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface DeviceIdentity {
  installationId: string;
  devicePublicId: string;
  createdAt: string;
}

export function loadOrCreateDeviceIdentity(userDataDir: string): DeviceIdentity {
  const filePath = path.join(userDataDir, 'device-identity.json');
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DeviceIdentity>;
      if (
        typeof parsed.installationId === 'string' &&
        parsed.installationId.length >= 32 &&
        typeof parsed.devicePublicId === 'string' &&
        parsed.devicePublicId.length >= 16
      ) {
        return {
          installationId: parsed.installationId,
          devicePublicId: parsed.devicePublicId,
          createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
        };
      }
    }
  } catch {
    // Regenerate only if file is unreadable or corrupt.
  }

  const identity: DeviceIdentity = {
    installationId: randomUUID(),
    devicePublicId: `vfd_${randomBytes(16).toString('hex')}`,
    createdAt: new Date().toISOString(),
  };

  fs.mkdirSync(userDataDir, { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(identity, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
  return identity;
}
