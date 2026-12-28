-- Google turned the Fitbit API off on 2 November 2026. Tells whoever still has Fitbit connected.
INSERT INTO "UserNotification" ("id", "userId", "title", "message", "icon", "link", "updatedAt")
SELECT
  gen_random_uuid()::text,
  "userId",
  'Fitbit no longer syncs',
  'Google turned off the Fitbit connection on November 2, 2026, so no new data arrives. Everything synced before stays in your account.',
  'i-ph-link-break-bold',
  '/settings/apps',
  CURRENT_TIMESTAMP
FROM "Integration"
WHERE "provider" = 'fitbit';
