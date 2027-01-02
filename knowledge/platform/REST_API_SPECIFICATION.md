# VyaparFlow Platform — REST API Specification (`/api/v1`)

**Base URL:** `https://api.vyaparflow.local/api/v1` | **Content-Type:** `application/json` | **Auth:** `Authorization: Bearer <JWT>`

## 1. Authentication (`/auth`)
- `POST /auth/register` — `{ email, password, fullName, phone? }` -> `201 { user, accessToken, refreshToken }`
- `POST /auth/login` — `{ email, password }` -> `200 { user, accessToken, refreshToken }`
- `POST /auth/logout` — `{ refreshToken }` -> `204` (revokes refresh token family)
- `POST /auth/refresh` — `{ refreshToken }` -> `200 { accessToken, refreshToken }` (rotates token)
- `POST /auth/forgot-password` — `{ email }` -> `202 { message }`
- `POST /auth/reset-password` — `{ token, newPassword }` -> `200 { message }`
- `POST /auth/verify-email` — `{ token }` -> `200 { verified: true }`

## 2. Organizations (`/organizations`)
- `POST /organizations` — `{ name, gstin?, stateCode? }` -> `201 { id, name, slug, ownerUserId }`
- `GET /organizations` — returns user's organizations & roles
- `PATCH /organizations/:orgId` — `{ name?, gstin?, billingEmail?, billingAddress? }` -> `200`
- `POST /organizations/:orgId/members/invite` — `{ email, roleCode }` -> `201`
- `DELETE /organizations/:orgId/members/:memberId` — `204`

## 3. Subscriptions (`/subscriptions`)
- `GET /subscriptions/plans` — lists active plans & `plan_features`
- `GET /organizations/:orgId/subscription` — current subscription + entitlements
- `POST /organizations/:orgId/subscriptions` — `{ planCode, couponCode? }` -> `201`
- `POST /organizations/:orgId/subscriptions/:subId/upgrade` — `{ targetPlanCode }` -> `200`
- `POST /organizations/:orgId/subscriptions/:subId/downgrade` — `{ targetPlanCode }` -> `200`
- `POST /organizations/:orgId/subscriptions/:subId/cancel` — `{ cancelAtPeriodEnd }` -> `200`
- `POST /organizations/:orgId/subscriptions/:subId/renew` — `200`

## 4. Licensing (`/licensing`)
- `POST /licensing/activate` — `{ organizationId, subscriptionId, deviceFingerprintHash, deviceName, osPlatform, osVersion, appVersion }` -> `200 { activationId, licenseToken }`
- `POST /licensing/validate` — `{ licenseToken, deviceFingerprintHash, clientClockUtc, appVersion }` -> `200 { valid, refreshedLicenseToken?, serverUtc }`
- `POST /licensing/deactivate` — `{ activationId }` -> `200 { status: "deactivated" }`
- `GET /organizations/:orgId/devices` — lists registered devices & activation statuses

## 5. Payments (`/payments`)
- `POST /payments/orders` — `{ organizationId, subscriptionId?, planCode, idempotencyKey }` -> `201 { orderId, provider, providerOrderId, amountMinor, currency }`
- `POST /payments/verify` — `{ orderId, providerPaymentId, providerSignature }` -> `200 { verified, paymentStatus, subscriptionStatus }`
- `GET /organizations/:orgId/payments` — paginated payment & invoice history
- `POST /payments/:paymentId/refund` — `{ amountMinor, reason }` -> `201 { refundId, status }`
- `POST /payments/webhooks/:provider` — raw body + signature header (idempotent via `provider + event_id`)

## 6. Administration (`/admin`)
- `POST /admin/plans` / `PATCH /admin/plans/:planId`
- `GET /admin/users`, `PATCH /admin/users/:userId/status`
- `GET /admin/organizations`, `GET /admin/subscriptions`, `POST /admin/subscriptions/:subId/override`
- `GET /admin/payments`, `GET /admin/audit-logs`
