# VyaparFlow Platform — PostgreSQL Database Design

**Database Name:** `vyaparflow_platform`  
**Connection Target:** `postgresql://postgres:<password>@localhost:5432/vyaparflow_platform`  
**Conventions:** `UUID` primary keys (`gen_random_uuid()`), explicit `TIMESTAMPTZ` `created_at`/`updated_at`, integer minor currency units (`amount_minor BIGINT` + `currency CHAR(3)` e.g. `'INR'`), normalized 3NF tables with explicit `ENUM` types and foreign keys.

---

## 1. Entity Groups (32 Normalized Tables)

### A. Account Management (6 tables)
- `users`: `id`, `email` (unique citext/lowercase), `password_hash`, `is_email_verified`, `status` (`active|suspended|deleted`), `created_at`, `updated_at`
- `user_profiles`: `user_id` (PK/FK -> `users.id`), `full_name`, `phone`, `locale`, `timezone`, `avatar_url`, `updated_at`
- `organizations`: `id`, `name`, `slug` (unique), `gstin`, `state_code`, `billing_email`, `billing_address`, `owner_user_id` (FK -> `users.id`), `status`, `created_at`, `updated_at`
- `roles`: `id`, `scope` (`organization|platform_admin`), `code` (unique: `owner`, `admin`, `accountant`, `operator`, `super_admin`, `support`), `name`, `description`
- `permissions`: `id`, `code` (unique e.g. `sub:manage`, `device:activate`, `billing:read`), `description`
- `role_permissions`: `(role_id, permission_id)` PK
- `organization_members`: `id`, `organization_id` (FK), `user_id` (FK), `role_id` (FK), `status` (`invited|active|removed`), `invited_by`, `joined_at`, `created_at`, `updated_at` — `UNIQUE(organization_id, user_id)`

### B. Authentication & Security (5 tables)
- `refresh_tokens`: `id`, `user_id` (FK), `token_hash` (unique), `family_id`, `replaced_by_id`, `ip_address`, `user_agent`, `expires_at`, `revoked_at`, `created_at`
- `email_verification_tokens`: `id`, `user_id` (FK), `token_hash` (unique), `expires_at`, `used_at`, `created_at`
- `password_reset_tokens`: `id`, `user_id` (FK), `token_hash` (unique), `expires_at`, `used_at`, `created_at`
- `login_attempts`: `id`, `email`, `user_id` (nullable FK), `ip_address`, `success`, `failure_reason`, `created_at`
- `audit_logs`: `id`, `actor_user_id` (nullable FK), `organization_id` (nullable FK), `action`, `entity_type`, `entity_id`, `metadata_json`, `ip_address`, `created_at`

### C. Subscription Management (7 tables)
- `plans`: `id`, `code` (unique: `free`, `basic`, `professional`, `enterprise`), `name`, `billing_cycle` (`monthly|annual|lifetime`), `price_minor` (BIGINT, configurable/null until finalized), `currency`, `trial_days`, `device_limit`, `user_limit`, `company_limit`, `storage_limit_mb`, `is_active`, `created_at`, `updated_at`
- `plan_features`: `id`, `plan_id` (FK), `feature_key`, `value_json`, `UNIQUE(plan_id, feature_key)`
- `subscription_coupons`: `id`, `code` (unique), `discount_type` (`percent|fixed_minor`), `discount_value`, `currency`, `max_redemptions`, `valid_from`, `valid_until`, `is_active`, `created_at`
- `subscriptions`: `id`, `organization_id` (FK), `plan_id` (FK), `status` (`trialing|active|past_due|grace_period|cancelled|expired`), `current_period_start`, `current_period_end`, `trial_ends_at`, `cancel_at_period_end`, `cancelled_at`, `created_at`, `updated_at`
- `subscription_items`: `id`, `subscription_id` (FK), `item_type` (`base_plan|extra_device|extra_user`), `quantity`, `unit_price_minor`, `currency`, `created_at`, `updated_at`
- `subscription_discounts`: `id`, `subscription_id` (FK), `coupon_id` (FK), `applied_amount_minor`, `currency`, `created_at`
- `subscription_events`: `id`, `subscription_id` (FK), `event_type`, `from_status`, `to_status`, `metadata_json`, `created_at`

### D. Payment Management (6 tables)
- `payment_orders`: `id`, `organization_id` (FK), `subscription_id` (nullable FK), `provider` (`razorpay|manual|other`), `provider_order_id` (unique per provider), `amount_minor`, `currency`, `status` (`created|attempted|paid|failed|cancelled`), `idempotency_key` (unique), `metadata_json`, `created_at`, `updated_at`
- `payments`: `id`, `payment_order_id` (FK), `organization_id` (FK), `provider_payment_id` (unique), `amount_minor`, `currency`, `method`, `status` (`captured|failed|refunded|partially_refunded`), `paid_at`, `created_at`
- `payment_refunds`: `id`, `payment_id` (FK), `provider_refund_id` (unique), `amount_minor`, `currency`, `reason`, `status` (`pending|processed|failed`), `created_at`, `updated_at`
- `payment_webhooks`: `id`, `provider`, `event_id` (unique per provider), `event_type`, `signature_valid`, `payload_json`, `processed_at`, `processing_error`, `created_at`
- `platform_invoices`: `id`, `invoice_number` (unique), `organization_id` (FK), `subscription_id` (nullable FK), `payment_id` (nullable FK), `subtotal_minor`, `tax_minor`, `total_minor`, `currency`, `status` (`issued|paid|void`), `issued_at`, `created_at`
- `platform_credit_notes`: `id`, `credit_note_number` (unique), `invoice_id` (FK -> `platform_invoices.id`), `refund_id` (nullable FK), `amount_minor`, `currency`, `reason`, `issued_at`, `created_at`

### E. Device & Licensing (4 tables)
- `devices`: `id`, `organization_id` (FK), `device_fingerprint_hash`, `device_name`, `os_platform`, `os_version`, `app_version`, `last_seen_at`, `created_at`, `updated_at` — `UNIQUE(organization_id, device_fingerprint_hash)`
- `device_activations`: `id`, `subscription_id` (FK), `device_id` (FK), `status` (`active|deactivated|revoked`), `activated_at`, `deactivated_at`, `revoked_reason`, `created_at` — partial unique `UNIQUE(subscription_id, device_id) WHERE status = 'active'`
- `license_tokens`: `id`, `jti` (unique UUID), `subscription_id` (FK), `device_id` (FK), `issued_at`, `expires_at`, `offline_grace_until`, `revoked_at`, `created_at`
- `license_validation_logs`: `id`, `device_id` (nullable FK), `subscription_id` (nullable FK), `jti`, `outcome` (`valid|expired|revoked|limit_exceeded|invalid`), `app_version`, `client_clock_utc`, `ip_address`, `created_at`

### F. Administration (2 tables)
- `admin_audit_logs`: `id`, `admin_user_id` (FK -> `users.id`), `action`, `target_type`, `target_id`, `reason`, `diff_json`, `ip_address`, `created_at`
- `system_settings`: `key` (PK), `value_json`, `updated_by` (nullable FK -> `users.id`), `updated_at`

---

## 2. Key Relationship & Concurrency Rules
- `users` ↔ `organizations`: Many-to-many via `organization_members` (with `roles`).
- `organizations` → `subscriptions`: One-to-many (supports historical subscriptions + active plan).
- `subscriptions` → `device_activations`: One-to-many; activation acquires a row lock (`SELECT ... FROM subscriptions WHERE id = $1 FOR UPDATE`) before counting `active` activations against `plans.device_limit`.
