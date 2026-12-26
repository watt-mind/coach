-- Require the original rating as well as Polar ownership of the night and the
-- last quality write. A normalized rating no longer equals the raw value.
UPDATE "Wellness" AS w
SET "sleepQuality" = w."sleepQuality" * 2
WHERE w."sleepQuality" BETWEEN 1 AND 5
  AND w."rawJson"->>'sleep_rating' = w."sleepQuality"::text
  AND (
    SELECT
      (array_agg(
        CASE WHEN entry ? 'sleepSource' THEN entry->>'sleepSource'
             WHEN NOT (entry @> '{"athleteEntry":true}') THEN entry->>'source' END
        ORDER BY n DESC
      ) FILTER (WHERE entry ? 'sleepSource' OR entry->>'changes' = 'created'
        OR entry->'changes' ?| ARRAY['sleepSecs','sleepHours']))[1] = 'polar'
      AND
      (array_agg(
        entry->>'source' = 'polar' AND NOT (entry @> '{"athleteEntry":true}')
          AND (entry->>'changes' = 'created'
               OR entry #>> '{changes,sleepQuality,new}' = w."sleepQuality"::text)
        ORDER BY n DESC
      ) FILTER (WHERE entry->>'changes' = 'created' OR entry->'changes' ? 'sleepQuality'
        OR entry->'changedFields' ? 'sleepQuality'))[1]
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(w.history) = 'array' THEN w.history ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS writes(entry, n)
  );
