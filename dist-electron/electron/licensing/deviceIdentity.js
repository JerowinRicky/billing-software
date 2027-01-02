"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadOrCreateDeviceIdentity = loadOrCreateDeviceIdentity;
const node_crypto_1 = require("node:crypto");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
function loadOrCreateDeviceIdentity(userDataDir) {
    const filePath = node_path_1.default.join(userDataDir, 'device-identity.json');
    try {
        if (node_fs_1.default.existsSync(filePath)) {
            const raw = node_fs_1.default.readFileSync(filePath, 'utf8');
            const parsed = JSON.parse(raw);
            if (typeof parsed.installationId === 'string' &&
                parsed.installationId.length >= 32 &&
                typeof parsed.devicePublicId === 'string' &&
                parsed.devicePublicId.length >= 16) {
                return {
                    installationId: parsed.installationId,
                    devicePublicId: parsed.devicePublicId,
                    createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
                };
            }
        }
    }
    catch {
        // Regenerate only if file is unreadable or corrupt.
    }
    const identity = {
        installationId: (0, node_crypto_1.randomUUID)(),
        devicePublicId: `vfd_${(0, node_crypto_1.randomBytes)(16).toString('hex')}`,
        createdAt: new Date().toISOString(),
    };
    node_fs_1.default.mkdirSync(userDataDir, { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    node_fs_1.default.writeFileSync(tmpPath, JSON.stringify(identity, null, 2), 'utf8');
    node_fs_1.default.renameSync(tmpPath, filePath);
    return identity;
}
