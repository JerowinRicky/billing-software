"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LicenseTokenStore = void 0;
exports.createElectronSafeStorageProtector = createElectronSafeStorageProtector;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
function createElectronSafeStorageProtector() {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { safeStorage } = require('electron');
        if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function') {
            return {
                isAvailable: () => safeStorage.isEncryptionAvailable(),
                encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
                decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher, 'base64')),
            };
        }
    }
    catch {
        // Headless Node test context without Electron safeStorage.
    }
    return {
        isAvailable: () => false,
        encrypt: (plain) => plain,
        decrypt: (cipher) => cipher,
    };
}
class LicenseTokenStore {
    filePath;
    protector;
    allowPlaintextFallback;
    constructor(userDataDir, protector, options) {
        this.filePath = node_path_1.default.join(userDataDir, 'license-store.json');
        this.protector = protector ?? createElectronSafeStorageProtector();
        this.allowPlaintextFallback =
            options?.allowPlaintextFallback ?? process.env.NODE_ENV === 'test';
    }
    load() {
        const empty = {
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
            if (!node_fs_1.default.existsSync(this.filePath)) {
                return empty;
            }
            const raw = node_fs_1.default.readFileSync(this.filePath, 'utf8');
            const disk = JSON.parse(raw);
            const jsonStr = disk.encrypted ? this.protector.decrypt(disk.payload) : disk.payload;
            const parsed = JSON.parse(jsonStr);
            return {
                platformBaseUrl: typeof parsed.platformBaseUrl === 'string' && parsed.platformBaseUrl
                    ? parsed.platformBaseUrl
                    : empty.platformBaseUrl,
                organizationId: typeof parsed.organizationId === 'string' ? parsed.organizationId : null,
                deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : null,
                licenseToken: typeof parsed.licenseToken === 'string' ? parsed.licenseToken : null,
                accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : null,
                lastValidatedUtcSeconds: typeof parsed.lastValidatedUtcSeconds === 'number'
                    ? parsed.lastValidatedUtcSeconds
                    : null,
                publicKeys: parsed.publicKeys && typeof parsed.publicKeys === 'object' ? parsed.publicKeys : {},
                activeKid: typeof parsed.activeKid === 'string' ? parsed.activeKid : null,
            };
        }
        catch {
            return empty;
        }
    }
    save(record) {
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(this.filePath), { recursive: true });
        const serialized = JSON.stringify(record);
        const useEncryption = this.protector.isAvailable();
        const containsSensitiveTokens = Boolean(record.licenseToken || record.accessToken);
        if (!useEncryption && containsSensitiveTokens && !this.allowPlaintextFallback) {
            throw new Error('OS credential encryption (safeStorage) is unavailable; refusing to store plaintext tokens');
        }
        const disk = {
            encrypted: useEncryption,
            payload: useEncryption ? this.protector.encrypt(serialized) : serialized,
        };
        const tmpPath = `${this.filePath}.tmp`;
        node_fs_1.default.writeFileSync(tmpPath, JSON.stringify(disk, null, 2), 'utf8');
        node_fs_1.default.renameSync(tmpPath, this.filePath);
    }
}
exports.LicenseTokenStore = LicenseTokenStore;
