export class PlatformApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly isNetworkError = false,
  ) {
    super(message);
    this.name = 'PlatformApiError';
  }
}

export type FetchLike = typeof fetch;

export function assertSafePlatformUrl(rawUrl: string, isProduction: boolean): string {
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

export class PlatformLicensingClient {
  private fetchImpl: FetchLike = fetch;

  constructor(private readonly timeoutMs = 5000) {}

  setFetchForTesting(fetchFn: FetchLike): void {
    this.fetchImpl = fetchFn;
  }

  private async request<T>(
    baseUrl: string,
    method: 'GET' | 'POST',
    path: string,
    options?: {
      token?: string;
      body?: unknown;
      retryTransient?: boolean;
    },
  ): Promise<T> {
    const safeOrigin = assertSafePlatformUrl(baseUrl, process.env.NODE_ENV === 'production');
    const url = `${safeOrigin}/api/v1${path}`;
    const maxAttempts = options?.retryTransient ? 2 : 1;

    let lastErr: unknown;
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
        let parsed: any = null;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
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

        return parsed as T;
      } catch (err) {
        if (err instanceof PlatformApiError) {
          throw err;
        }
        const netErr = new PlatformApiError(
          err instanceof Error && err.name === 'TimeoutError'
            ? 'Platform request timed out'
            : 'Unable to reach platform licensing server',
          0,
          true,
        );
        if (attempt < maxAttempts) {
          lastErr = netErr;
          continue;
        }
        throw netErr;
      }
    }

    throw lastErr;
  }

  login(baseUrl: string, email: string, password: string) {
    return this.request<{
      accessToken: string;
      refreshToken: string;
      user: { id: string; email: string };
    }>(baseUrl, 'POST', '/auth/login', {
      body: { email, password },
      retryTransient: false,
    });
  }

  listOrganizations(baseUrl: string, accessToken: string) {
    return this.request<Array<{ id: string; name: string; roleCode: string }>>(
      baseUrl,
      'GET',
      '/organizations',
      { token: accessToken, retryTransient: true },
    );
  }

  fetchPublicKeys(baseUrl: string) {
    return this.request<{ activeKid: string; keys: Record<string, string> }>(
      baseUrl,
      'GET',
      '/licenses/public-keys',
      { retryTransient: true },
    );
  }

  registerDevice(
    baseUrl: string,
    accessToken: string,
    organizationId: string,
    payload: {
      installationId: string;
      devicePublicId: string;
      deviceName: string;
      osPlatform: string;
      osVersion?: string;
      appVersion: string;
    },
  ) {
    return this.request<{ id: string; activationStatus: string }>(
      baseUrl,
      'POST',
      `/organizations/${encodeURIComponent(organizationId)}/devices`,
      { token: accessToken, body: payload, retryTransient: true },
    );
  }

  activateDevice(
    baseUrl: string,
    accessToken: string,
    organizationId: string,
    deviceId: string,
  ) {
    return this.request<{
      activationId: string;
      deviceId: string;
      organizationId: string;
      subscriptionId: string;
      status: string;
      licenseToken: string;
      kid: string;
      expiresAt: string;
      offlineGraceUntil: string;
    }>(
      baseUrl,
      'POST',
      `/organizations/${encodeURIComponent(organizationId)}/devices/${encodeURIComponent(deviceId)}/activate`,
      { token: accessToken, retryTransient: false },
    );
  }

  deactivateDevice(
    baseUrl: string,
    accessToken: string,
    organizationId: string,
    deviceId: string,
    reason?: string,
  ) {
    return this.request<{ status: string }>(
      baseUrl,
      'POST',
      `/organizations/${encodeURIComponent(organizationId)}/devices/${encodeURIComponent(deviceId)}/deactivate`,
      { token: accessToken, body: { reason }, retryTransient: false },
    );
  }

  validateLicense(
    baseUrl: string,
    accessToken: string,
    payload: {
      organizationId: string;
      deviceId: string;
      token?: string;
      appVersion: string;
      clientClockUtc: string;
    },
  ) {
    return this.request<{
      valid: boolean;
      licenseToken: string;
      kid: string;
      entitlementVersion: number;
      expiresAt: string;
      offlineGraceUntil: string;
    }>(baseUrl, 'POST', '/licenses/validate', {
      token: accessToken,
      body: payload,
      retryTransient: true,
    });
  }

  refreshLicense(
    baseUrl: string,
    accessToken: string,
    payload: { token: string; appVersion: string; clientClockUtc: string },
  ) {
    return this.request<{
      valid: boolean;
      licenseToken: string;
      kid: string;
      entitlementVersion: number;
      expiresAt: string;
      offlineGraceUntil: string;
    }>(baseUrl, 'POST', '/licenses/refresh', {
      token: accessToken,
      body: payload,
      retryTransient: true,
    });
  }
}
