# Drexi 10 Offerwall — source and self-hosting notes

## Project layout

- `public/`: static portal, Offerwall, Developer Studio, Admin Studio, shared CSS and brand assets.
- `api/`: HTTP endpoints for the wall, developer workspace, advertiser campaigns, admin studio, partner postbacks and webhook delivery.
- `migrations/`: PostgreSQL schema and hardening migrations, applied in numeric order.
- `seed.sql`: demonstration inventory only. Replace all sample advertiser tracking URLs before real traffic.

## Important before self-hosting

This project currently runs on Hatchable. Several handlers import the Hatchable SDK (`db`, `auth`, scheduler/runtime helpers). A self-hosted deployment must replace those imports with your own PostgreSQL pool, session/authentication middleware, and scheduled-job runner. Do not expose owner/admin endpoints publicly without equivalent server-side authorization.

## Accounting and security invariants

1. Preserve the PostgreSQL conversion/reversal functions and their transaction boundaries and row locks.
2. Preserve unique conversion/idempotency constraints and campaign/offer budget and cap checks.
3. Keep the database-enforced minimum platform margin at 50% or higher.
4. Keep `ledger_entries` append-only. Do not add UPDATE/DELETE routes or relax its database trigger.
5. Keep developer API keys hashed at rest and validate signed user identity HMACs server-side with a short expiry.
6. Deliver developer callbacks from the durable webhook outbox with retries and HMAC signatures.
7. Keep partner secrets, developer API keys and user-identity signing secrets out of browser bundles and mobile clients.

## Configuration to supply

- PostgreSQL connection string and migration runner.
- Application session/authentication provider.
- Scheduler for `api/jobs/deliver-developer-webhooks.js`.
- HTTPS public origin.
- Real advertiser tracking endpoints and partner callback secrets.
- Developer HTTPS postback endpoints and secrets.

## Demo data warning

The seeded offers and their `example.com` tracking URLs are placeholders, not connected advertiser inventory. Do not advertise them as live offers or credit real rewards against them.

## Recommended release checklist

- Run migrations on a clean PostgreSQL database and verify all indexes, constraints and append-only triggers.
- Run duplicate-postback, concurrent-cap, reversal and webhook delivery integration tests against a disposable test database.
- Verify every API access tier, including public wall, developer-owned app settings and owner-only admin routes.
- Configure real HTTPS partners and complete end-to-end postback verification.
- Enable public project visibility only after reviewing the owner/admin route guards.
