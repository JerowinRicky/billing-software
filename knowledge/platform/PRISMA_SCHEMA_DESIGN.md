# VyaparFlow Platform — Prisma Schema Design

The authoritative Prisma schema is located at `C:\Projects\vyaparflow-platform\prisma\schema.prisma` and uses PostgreSQL (`provider = "postgresql"`), `UUID` primary keys (`@db.Uuid`), `BigInt` minor currency units, and explicit enums:

- `UserStatus`: `active`, `suspended`, `deleted`
- `RoleScope`: `organization`, `platform_admin`
- `MemberStatus`: `invited`, `active`, `removed`
- `BillingCycle`: `monthly`, `annual`, `lifetime`
- `SubscriptionStatus`: `trialing`, `active`, `past_due`, `grace_period`, `cancelled`, `expired`
- `SubscriptionItemType`: `base_plan`, `extra_device`, `extra_user`
- `DiscountType`: `percent`, `fixed_minor`
- `PaymentOrderStatus`: `created`, `attempted`, `paid`, `failed`, `cancelled`
- `PaymentStatus`: `captured`, `failed`, `refunded`, `partially_refunded`
- `RefundStatus`: `pending`, `processed`, `failed`
- `PlatformInvoiceStatus`: `issued`, `paid`, `void`
- `DeviceActivationStatus`: `active`, `deactivated`, `revoked`
- `LicenseValidationOutcome`: `valid`, `expired`, `revoked`, `limit_exceeded`, `invalid`

See `C:\Projects\vyaparflow-platform\prisma\schema.prisma` for the full schema pushed to PostgreSQL database `vyaparflow_platform`.
