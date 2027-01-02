"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PlatformLicensingClient = exports.PlatformApiError = void 0;
exports.assertSafePlatformUrl = assertSafePlatformUrl;
class PlatformApiError extends Error {
    statusCode;
    isNetworkError;
    constructor(message, statusCode, isNetworkError = false) {
        super(message);
        this.statusCode = statusCode;
        this.isNetworkError = isNetworkError;
        this.name = 'PlatformApiError';
    }
}
exports.PlatformApiError = PlatformApiError;
function assertSafePlatformUrl(rawUrl, isProduction) {
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    const parsed = new URL(trimmed);
    const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    if (isProduction && parsed.protocol !== 'https:' && !isLoopback) {
        throw new Error('Platform URL must use HTTPS in production');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Invalid platform URL protocol');
    }
    return parsed.origin;
}
class PlatformLicensingClient {
    timeoutMs;
    fetchImpl = fetch;
    constructor(timeoutMs = 5000) {
        this.timeoutMs = timeoutMs;
    }
    setFetchForTesting(fetchFn) {
        this.fetchImpl = fetchFn;
    }
    async request(baseUrl, method, path, options) {
        const safeOrigin = assertSafePlatformUrl(baseUrl, process.env.NODE_ENV === 'production');
        const url = `${safeOrigin}/api/v1${path}`;
        const maxAttempts = options?.retryTransient ? 2 : 1;
        let lastErr;
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            try {
                const res = await this.fetchImpl(url, {
                    method,
                    headers: {
                        'content-type': 'application/json',
                        ...(options?.token ? { authorization: `Bearer ${options.token}` } : {}),
                    },
                    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
                const text = await res.text();
                let parsed = null;
                try {
                    parsed = text ? JSON.parse(text) : null;
                }
                catch {
                    parsed = null;
                }
                if (!res.ok) {
                    const msg = Array.isArray(parsed?.message)
                        ? parsed.message.join(', ')
                        : typeof parsed?.message === 'string'
                            ? parsed.message
                            : `Platform request failed (${res.status})`;
                    const err = new PlatformApiError(msg, res.status, false);
                    if (res.status >= 500 && attempt < maxAttempts) {
                        lastErr = err;
                        continue;
                    }
                    throw err;
                }
                return parsed;
            }
            catch (err) {
                if (err instanceof PlatformApiError) {
                    throw err;
                }
                const netErr = new PlatformApiError(err instanceof Error && err.name === 'TimeoutError'
                    ? 'Platform request timed out'
                    : 'Unable to reach platform licensing server', 0, true);
                if (attempt < maxAttempts) {
                    lastErr = netErr;
                    continue;
                }
                throw netErr;
            }
        }
        throw lastErr;
    }
    login(baseUrl, email, password) {
        return this.request(baseUrl, 'POST', '/auth/login', {
            body: { email, password },
            retryTransient: false,
        });
    }
    listOrganizations(baseUrl, accessToken) {
        return this.request(baseUrl, 'GET', '/organizations', { token: accessToken, retryTransient: true });
    }
    fetchPublicKeys(baseUrl) {
        return this.request(baseUrl, 'GET', '/licenses/public-keys', { retryTransient: true });
    }
    registerDevice(baseUrl, accessToken, organizationId, payload) {
        return this.request(baseUrl, 'POST', `/organizations/${encodeURIComponent(organizationId)}/devices`, { token: accessToken, body: payload, retryTransient: true });
    }
    activateDevice(baseUrl, accessToken, organizationId, deviceId) {
        return this.request(baseUrl, 'POST', `/organizations/${encodeURIComponent(organizationId)}/devices/${encodeURIComponent(deviceId)}/activate`, { token: accessToken, retryTransient: false });
    }
    deactivateDevice(baseUrl, accessToken, organizationId, deviceId, reason) {
        return this.request(baseUrl, 'POST', `/organizations/${encodeURIComponent(organizationId)}/devices/${encodeURIComponent(deviceId)}/deactivate`, { token: accessToken, body: { reason }, retryTransient: false });
    }
    validateLicense(baseUrl, accessToken, payload) {
        return this.request(baseUrl, 'POST', '/licenses/validate', {
            token: accessToken,
            body: payload,
            retryTransient: true,
        });
    }
    refreshLicense(baseUrl, accessToken, payload) {
        return this.request(baseUrl, 'POST', '/licenses/refresh', {
            token: accessToken,
            body: payload,
            retryTransient: true,
        });
    }
}
exports.PlatformLicensingClient = PlatformLicensingClient;
