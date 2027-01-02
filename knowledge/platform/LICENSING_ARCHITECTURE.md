# VyaparFlow Platform — Licensing Architecture

## 1. Asymmetric Token Signing (Ed25519)
- **Algorithm:** Ed25519 (`node:crypto`) — compact, fast, deterministic signatures.
- **Key Separation:** Private signing key (`LICENSE_SIGNING_PRIVATE_KEY`) lives **only** in the backend secret manager (`vyaparflow-platform`). Only the **public verification key** is embedded in VyaparFlow Desktop (`Electron main` process).
- **Signed Entitlement Payload (`licenseToken`):**
  ```json
  {
    "jti": "uuid",
    "iss": "vyaparflow-platform",
    "sub": "organization_id",
    "subscriptionId": "uuid",
    "deviceId": "uuid",
    "deviceFingerprintHash": "sha256-hex",
    "planCode": "professional",
    "limits": { "devices": 3, "users": 5, "companies": 5, "storageMb": 2048 },
    "features": { "gstReports": true, "bulkItems": true, "importWizard": true },
    "iat": 1798800000,
    "exp": 1799404800,
    "offlineGraceUntil": 1800009600
  }
  ```

## 2. Device Activation & Concurrency
- Electron `main` computes a non-reversible `SHA-256(machineGuid + motherboard/cpu + appSalt)` fingerprint (`deviceFingerprintHash`).
- `POST /licensing/activate` runs inside a PostgreSQL transaction locking the subscription row (`SELECT ... FROM subscriptions WHERE id = $1 FOR UPDATE`), counting `active` rows in `device_activations`, and rejecting with `409 DEVICE_LIMIT_REACHED` if full.

## 3. Offline Grace & Clock Tampering
- Desktop verifies Ed25519 signature locally on startup.
- Online refresh attempts occur silently in the background when `now > iat + 24h`.
- If offline, desktop allows operation until `offlineGraceUntil` (e.g. `7 days` past `exp`), **and** stores a monotonic `lastSeenUtc` watermark locally so backward system-clock tampering (`now < lastSeenUtc - 5m`) immediately flags clock manipulation and requires online revalidation.
- Revoked `jti` / deactivated devices fail on next online `/licensing/validate` and clear the local token.
