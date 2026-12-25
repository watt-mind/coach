# Subscription operations (Stripe + Apple + Google via RevenueCat)

Coach Watts is the authorization source of truth. RevenueCat normalizes commerce events, but mobile customer info alone never unlocks server-paid features. Provider rows project back to the legacy `User.subscription*` fields so existing gates keep their behavior during migration.

## Product mapping

Maintain one comma-separated mapping on the server:

- `SUBSCRIPTION_SUPPORTER_PRODUCT_IDS`: all Stripe product IDs and Apple/Google Supporter product IDs.
- `SUBSCRIPTION_PRO_PRODUCT_IDS`: all Stripe product IDs and Apple/Google Pro product IDs.

A tier comes only from a configured product or price id (`STRIPE_*_PRODUCT_ID`, `STRIPE_*_PRICE_ID` and the two lists above), or from the subscription as it was recorded before; never from a product's name. The live Stripe products, current and retired, are also built in (`LIVE_STRIPE_PRODUCT_IDS` in `server/utils/subscription-tier.ts`), so a missing variable cannot end a plan. The Stripe account is shared: a subscription with an unknown product that was never recorded is logged, gets the audit action `STRIPE_PRODUCT_MAPPING_FAILED` and changes nothing; its events still succeed, so that Stripe does not switch the endpoint off. Before selling a new Stripe product, add its id to the settings. If it was sold too early, configure it and run `cw:cli subscriptions sync --fix`; the athlete's billing page also syncs when it opens.

A Google product can be listed with or without its base plan (`product` or `product:basePlan`). Both use one provider row, whose `externalId` leaves the base plan out. When several base plans are listed, the row shows one that still gives access. Older rows with the base plan in their id are closed by the next event or reconcile.

RevenueCat entitlement identifiers are exactly `supporter` and `pro`. Unknown products fail closed and emit `REVENUECAT_PRODUCT_MAPPING_FAILED`; add the store product to the correct mapping before retrying the event. The mobile build receives matching public product-ID lists only to label offerings. Prices and localized terms always come from the store SDK.

## Configuration and ownership

Backend-only values: `REVENUECAT_SECRET_API_KEY`, `REVENUECAT_STRIPE_APP_PUBLIC_API_KEY`, and `REVENUECAT_WEBHOOK_AUTHORIZATION`. Store private keys/service accounts live in RevenueCat or the store consoles. Mobile may contain only the platform public SDK keys.

Use `https://coachwatts.com/api/webhooks/revenuecat` as the production webhook and configure the exact authorization header value stored in `REVENUECAT_WEBHOOK_AUTHORIZATION`. Production should leave `REVENUECAT_ACCEPT_SANDBOX=false`; use a separate non-production deployment/configuration for sandbox events.

The Official Mobile App uses `profile:read` for `GET /api/subscriptions/me` and `profile:write` for `POST /api/subscriptions/reconcile`.

## Health and reconciliation

Monitor webhook response rates, `SubscriptionLifecycleEvent` lag, and audit actions prefixed `REVENUECAT_`. Retries reuse the same RevenueCat event ID and are idempotent. An event whose handling was interrupted is taken over by a delivery at least two minutes later; until then deliveries get a 409. Older events are recorded as stale but cannot replace newer provider state. One exception: when an older purchase or renewal names another Google base plan than the newer end or cancellation we hold, the webhook reconciles the user with RevenueCat, and fails, to be delivered again, if RevenueCat cannot be reached or does not list the product. `PRODUCT_CHANGE` is only recorded: it names the old plan, and the new one arrives with a purchase or renewal event.

After deployment, run `pnpm backfill:provider-subscriptions` once to seed provider rows from existing Stripe user fields. Set the Stripe key of the same environment, so that it can also mark and list the plans from the old Stripe account. Then import active Stripe subscriptions to RevenueCat using the Stripe app public API key and compare active user/provider counts before enabling acquisition.

For customer lookup, start with the stable Coach Watts user UUID in RevenueCat and `ProviderSubscription.userId`. A foreground reconcile fetches that RevenueCat customer and recomputes the canonical tier. It keeps a store plan that RevenueCat does not list, and logs it.

The worker task `reconcile-expired-store-plans-cron` does the same every six hours for store plans that are still active a day after their end. Only a plan that RevenueCat lists as expired or refunded ends there; one it does not list stays, is logged and counts as failed, because RevenueCat also answers with an empty customer when the key belongs to another project. The task needs `REVENUECAT_SECRET_API_KEY` and the product lists in the worker's environment, under these names or Nuxt's (`NUXT_REVENUE_CAT_SECRET_API_KEY`, `NUXT_SUBSCRIPTION_PRO_PRODUCT_IDS`), and is skipped without the key.

## Support actions

- Collision: never cancel automatically. The highest valid tier is granted; help the athlete manage the unwanted provider and verify the next webhook/reconcile.
- Cancellation: keep access through the paid entitlement end.
- Plan change in Stripe: a higher tier and a switch from monthly to yearly billing are charged at once, less the unused time. Other changes are credited or charged on the next invoice. The server refuses a change that is charged at once (409 `CHARGE_NOT_CONFIRMED`) unless the request says that the athlete confirmed the charge, for example from a page that was open during a release.
- Failed store renewal: access lasts until the end of the store's grace period, when there is one.
- Lifetime access: checkout is refused. A Stripe plan bought before keeps running and is charged until it is canceled in the billing portal, which stays available for it. Revoking lifetime access returns to a plan that is still paid. Granting it on the admin page first marks a plan from the old Stripe account, so that it can return too. `cw:cli users contributor add` does not ask Stripe: run `cw:cli subscriptions sync --fix --email <email>` before it.
- Old Stripe account: an active paid plan whose customer or subscription the current Stripe account does not know (`resource_missing`) was bought in the account used before, and is kept without an end date until another plan is paid. Its provider row has `rawStatus` `OLD_STRIPE_ACCOUNT_KEPT`. A customer deleted, or a subscription ended, in the current account still ends the plan. `cw:cli subscriptions sync` and the backfill list the user ids; the CLI only marks them with `--fix`. The rule is in `server/utils/old-stripe-plan.ts`.
- Stripe refund: a full refund of the payment for the current period ends access until Stripe shows a paid invoice again. Partial refunds, refunds of earlier periods and refunds of only an upgrade charge change nothing; after refunding an upgrade, also change the plan back in Stripe. A refund after a switch from monthly to yearly billing does not end the yearly plan by itself: cancel the subscription in Stripe by hand, or change it back to monthly. The subscription keeps renewing, so also cancel it in Stripe when the athlete should not be charged again. The Stripe webhook endpoint must send every event the app handles: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `charge.refunded`, `invoice.payment_failed` and `invoice.payment_succeeded`.
- Refund/revocation: confirm the provider event, then verify remaining valid providers still determine the highest tier.
- Restore/transfer: authenticate the target Coach account first, restore in the app, and verify the canonical summary after reconciliation.
- Rollback: set both server and mobile native-subscription acquisition flags false. Existing subscribers and webhook processing remain active.

Watt Mind Kft. owns Apple/Google merchant agreements, catalog pricing, refunds, and store review. Engineering owns mappings, webhook health, reconciliation, and diagnostics. Support owns identity/collision triage and escalates provider-side refunds to the merchant owner.
