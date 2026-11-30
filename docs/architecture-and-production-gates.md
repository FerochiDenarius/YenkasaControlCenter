# Yenkasa Control Center: Architecture and Production Gates

## Service boundaries

The initial service is a modular Hono Worker. Domain modules will remain isolated by responsibility (company/branch registration, subscriptions, devices/licences, payments, synchronization coordination, administration, audit and feedback integration) while sharing the edge runtime. Separate services should only be introduced when measured traffic, security boundaries or deployment needs justify them.

D1 stores licensing control-plane data only: organization identity and verification state, product subscriptions, branches, device credentials, signed licence metadata, payment references, verification summaries, administrator records and audit events. Student, inventory, sales, examination and other operational records stay in each product's own SQLite/cloud database and sync service. The licensing API will return authorization and synchronization health metadata, not proxy operational sync payloads.

All tenant reads and writes must derive tenant/product/device scope from an authenticated device or administrator identity. Client-supplied identifiers are selectors only and must be cross-checked in the same query/transaction. Composite foreign keys and unique constraints protect license/device/company/product relationships. Local/staging company registration writes only a PENDING identity and server-selected trial. Production registration is disabled until identity verification/approval exists, and device activation is not implemented.

## Scale design

- Keep read endpoints indexed, bounded and paginated. Use D1 `batch()` for atomic multi-row lifecycle changes and explicit idempotency keys/unique constraints for retries.
- Put retryable non-operational work (receipts, renewal notices, audit export, scheduled expiry reconciliation) on Cloudflare Queues with bounded batches, exponential backoff, idempotent consumers and a dead-letter queue. Do not enqueue customer operational data.
- Use Durable Objects only where strict serialization is required, such as a per-company branch/device activation guard or a strict global idempotency coordinator. They are not needed for every read.
- Cloudflare's Worker Rate Limiting binding protects coarse abuse by route/identity without writing a counter to the primary D1 database. Its counts are approximate and local to Cloudflare locations; database uniqueness, transactions and authorization remain the correctness controls.
- Keep D1 access behind repository functions so a future tenant-shard router can be added without rewriting HTTP handlers. A single D1 must first pass real activation/verification burst tests; it is single-threaded and queues concurrent queries. If queueing or quotas miss targets, move high-volume tenants to D1 shards or evaluate a different transactional store before onboarding more customers.
- Device sync remains in the relevant Yenkasa product cloud. A sync-coordination message may carry an opaque tenant/device identifier and status only.

## Security model to implement

- HTTPS-only API; production HSTS and restrictive JSON API security headers are enabled.
- Bound request sizes, validate every field, use parameterized SQL and return request-correlated generic errors. Logs contain request id, path and error class only; never payloads, secrets or customer records.
- Registration has an edge rate-limit binding, normalized country/registration uniqueness and an atomic D1 batch. The current approximate edge limit is not a global abuse-control substitute.
- Device credentials must be stored as hashes, rotate/revoke independently, and be bound to company/product/branch. Licence tokens will be Ed25519-signed by a dedicated licensing key stored only as a Cloudflare Secret; the existing industry-package signing key must never be reused.
- Admin access must require MFA, short-lived sessions, server-enforced roles and immutable-to-normal-admin audit events. No admin endpoint is enabled yet.
- Paystack webhooks must verify signatures and amount/currency/reference, then transition payment and subscription atomically using a unique provider reference.
- All API object lookups must constrain tenant and product together. Automated cross-tenant tests are a release gate.

## Cloudflare footprint and limits

Current resources are two D1 databases and two Workers (staging and production). No paid plan, Queue, Durable Object, R2 bucket, Access application, DNS route or custom domain has been activated.

As documented by Cloudflare on 2026-11-30, Workers Free includes 100,000 requests/day and 10 ms CPU per invocation. D1 Free allows 10 databases, 500 MB per database, 5 GB total account storage, 5 million rows read/day, 100,000 rows written/day, 50 D1 subrequests per Worker invocation and seven days of Time Travel. A D1 database is single-threaded and queues queries; this makes realistic burst tests essential. The Worker edge rate-limit binding is approximate and per location. (See [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) and [Rate Limiting API](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).)

Cloudflare Queues can provide asynchronous processing, but the current free queue retention is 24 hours and the maximum consumer batch is 100. R2 provides 10 GB-month storage, one million Class A operations and ten million Class B operations in its Standard free tier. These are candidate backup/queue resources only; they have not been created or tested. See [Queues limits](https://developers.cloudflare.com/queues/platform/limits/) and [R2 pricing](https://developers.cloudflare.com/r2/pricing/).

Time Travel is enabled by D1 and retains seven days on Free. This is a short point-in-time recovery window, not a tested independent backup. Production needs periodic encrypted exports to separately protected storage and a rehearsed restore before onboarding operational customers. A paid Workers tier currently starts at $5/month, but no upgrade is authorized or required by this code yet. See [Time Travel and backups](https://developers.cloudflare.com/d1/reference/time-travel/) and [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/).

## Current phase evidence and gates

Completed evidence so far:

- Production and staging D1 databases were created in Cloudflare; migrations `0001_initial.sql` and `0002_branch_limit_consistency.sql` applied successfully to both.
- Production Worker deployed and its public `/health` returned HTTP 200 with D1 connected. `/api/v1/plans` returned all four seeded plans and expected pesewa prices.
- Production registration now returns HTTP 503 until the identity verification/approval flow is ready. A live safety check confirmed this response and a direct production D1 query confirmed zero company rows.
- Staging Worker was deployed. Remote staging smoke tests passed company registration, atomic trial/branch creation, six-calendar-month trial calculation, duplicate normalized registration rejection and invalid input rejection.
- A direct staging D1 query verified the created synthetic record, pending verification status, trial dates and branch. A cross-product branch-limit insert was rejected by the database trigger.
- TypeScript, Wrangler production dry-run and local/staging smoke tests passed.
- Public plans/products are edge-cacheable for 30 seconds; staging responses showed `CF-Cache-Status: HIT`. Production was redeployed with the same cache policy and returned HTTPS 200 with the configured security headers.

Open production gates:

- k6 currently probes only `/api/v1/plans`: 50 VUs completed at p95 210 ms and 100 at p95 399 ms; both had 0% HTTP failures. At 200 VUs, warmed cached responses all completed but p95 was 724–842 ms, missing the 500 ms target. At 500 VUs 138/500 and at 1,000 VUs 631/1,000 attempts hit client TCP dial timeouts with no HTTP response. These higher-level runs are inconclusive about server capacity because this single Intel Mac was the load source. There is no maximum tested server capacity claim.
- Device activation/licence verification and synchronization APIs are not yet implemented, so the requested capacity tests for those actual operations remain blocked on implementation.
- The public production hostname is a temporary `workers.dev` URL. `license.yenkasa.xyz` has not been configured.
- Company verification/approval, authentication, device credential lifecycle, licence signing and refresh, administrator MFA/RBAC, payment integration and isolation tests are not implemented yet.
- No queue consumer, backup export, restoration rehearsal, alerting or SLO dashboard exists yet.
- No Windows/macOS desktop licence integration or offline enforcement has been tested.

Do not market or declare this service production-ready until these gates and the user's complete security, recovery, payment and staged load validation requirements have been satisfied.
