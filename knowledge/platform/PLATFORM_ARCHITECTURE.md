# VyaparFlow Platform Architecture (Phase 16.5.0)

**Platform Project Path:** `C:\Projects\vyaparflow-platform\`  
**Desktop Project Path:** `C:\Projects\billing\` (strictly decoupled; local SQLite per company remains authoritative for accounting)

---

## 1. Architectural Principles
1. **Strict Separation of Concerns:** VyaparFlow Desktop (`Electron + sql.js`) owns local accounting, inventory, GST, and backups. `vyaparflow-platform` owns accounts, organizations, subscriptions, payments, and device licensing.
2. **Modular Monolith (Not Microservices):** Single NestJS TypeScript application with clear domain modules (`auth`, `organizations`, `subscriptions`, `licensing`, `payments`, `admin`, `audit`) backed by PostgreSQL (`vyaparflow_platform`) and optional Redis for rate-limiting/token-revocation cache. Avoids distributed-transaction complexity while remaining cleanly extractable later.
3. **Zero Direct DB Access from Desktop:** Electron communicates exclusively via HTTPS REST API (`main` process only); it never connects to PostgreSQL.
4. **Non-Destructive Expiry:** Subscription expiry or license revocation never deletes, corrupts, or locks out local SQLite company data or backup/restore/export capabilities.

---

## 2. Technology Stack
| Layer | Choice | Rationale |
|---|---|---|
| **Runtime & Framework** | Node.js + TypeScript + NestJS | Modular DI, strong DTO validation (`class-validator`), OpenAPI/Swagger generation, shared TypeScript mental model with desktop |
| **Primary Database** | PostgreSQL 16+ | ACID transactions, `SELECT ... FOR UPDATE` concurrency control for device activation limits, native UUIDs, JSONB metadata, partial unique indexes |
| **ORM & Migrations** | Prisma ORM | Type-safe queries, declarative schema, reproducible SQL migrations |
| **Cache & Rate Limiting** | Redis (optional / single-node fallback in dev) | Sliding-window brute-force/API rate limiting and fast JTI/revocation lookup |
| **API & Docs** | REST + OpenAPI 3.1 (`@nestjs/swagger`) | Standard versioned `/api/v1/*` endpoints, machine-readable contract |
| **Crypto** | Argon2id (`argon2`), Ed25519 (`node:crypto`) | Memory-hard password hashing; compact, fast asymmetric offline license token signatures |

---

## 3. Target Project Structure (`C:\Projects\vyaparflow-platform\`)
```text
vyaparflow-platform/
├── package.json
├── tsconfig.json
├── .env.example
├── prisma/
│   └── schema.prisma
└── src/
    ├── main.ts
    ├── app.module.ts
    ├── common/          # guards, filters, rate-limit, audit interceptor
    └── modules/
        ├── auth/        # register, login, refresh rotation, reset, verify
        ├── organizations/
        ├── subscriptions/
        ├── licensing/   # device activation, Ed25519 token issuance, validation
        ├── payments/    # provider-agnostic orders, webhooks, refunds
        └── admin/       # plan management, org/sub/payment ops, audit logs
```

---

## 4. Open Decisions Before Implementation (Phase 16.5.1)
1. **Grace Period Duration:** Confirm exact offline grace window (recommended: `7 days` for paid plans, `0–3 days` for trials).
2. **Expiry Behavior:** Confirm whether expired subscriptions restrict *new* invoice creation while keeping reports, backup/restore, and CSV/PDF export enabled, or run read-only mode.
3. **Seat Enforcement Model:** Confirm whether `user_limit` counts active `organization_members` in cloud or also maps to local desktop operators.
4. **Payment Gateway Selection:** Confirm primary Indian gateway (`Razorpay` Subscriptions/Orders vs `Cashfree` / `PhonePe`) and GST tax rate (`18%` SAC `998314` / `998431`) on SaaS invoices.
5. **Redis Deployment:** Confirm whether Redis is mandatory in production or optional with PostgreSQL-backed rate limiting in single-node deployments.
