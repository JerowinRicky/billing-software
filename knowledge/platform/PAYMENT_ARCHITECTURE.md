# VyaparFlow Platform — Payment Architecture

## 1. Provider-Independent Gateway Abstraction
- Define an internal `PaymentProviderAdapter` interface (`createOrder`, `verifyPaymentSignature`, `verifyWebhookSignature`, `initiateRefund`) with a future `RazorpayAdapter` implementation.
- **Zero Client Trust:** Desktop/Web clients never assert payment success. Only server-side `POST /payments/verify` (HMAC-SHA256 signature verification) or verified `POST /payments/webhooks/:provider` can transition a `payment_order` to `paid` and activate/renew a `subscription`.

## 2. Order, Webhook Idempotency & Reconciliation
- **Order Creation:** `POST /payments/orders` requires a client `idempotencyKey` (`UNIQUE` in `payment_orders`), returning the existing order on retries.
- **Webhook Processing:** `POST /payments/webhooks/:provider` verifies the raw-body HMAC signature, inserts `(provider, event_id)` into `payment_webhooks` (`UNIQUE(provider, event_id)`), and processes inside a DB transaction. Duplicate webhooks return `200 OK` idempotently without re-applying credits or renewals.
- **Refunds & Credit Notes:** Refunds create `payment_refunds` + `platform_credit_notes`, update `payments.status` (`refunded` / `partially_refunded`), and emit `subscription_events`.
- **Failed Payments:** Transition subscription to `past_due` / `grace_period`, log `subscription_events`, and never delete local company data.
