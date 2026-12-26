-- lastSource can change with any daily metric. Check the last ownership event
-- and the last quality write independently, in the order they were stored.
UPDATE "Wellness" AS w
SET "sleepQuality" = GREATEST(1, ROUND(w."sleepQuality" / 10.0)::integer)
WHERE w."sleepQuality" BETWEEN 11 AND 100
  AND (
    SELECT
      (array_agg(
        CASE WHEN entry ? 'sleepSource' THEN entry->>'sleepSource'
             WHEN NOT (entry @> '{"athleteEntry":true}') THEN entry->>'source' END
        ORDER BY n DESC
      ) FILTER (WHERE entry ? 'sleepSource' OR entry->>'changes' = 'created'
        OR entry->'changes' ?| ARRAY['sleepSecs','sleepHours']))[1] = 'fitbit'
      AND
      (array_agg(
        entry->>'source' = 'fitbit' AND NOT (entry @> '{"athleteEntry":true}')
          AND (entry->>'changes' = 'created'
               OR entry #>> '{changes,sleepQuality,new}' = w."sleepQuality"::text)
        ORDER BY n DESC
      ) FILTER (WHERE entry->>'changes' = 'created' OR entry->'changes' ? 'sleepQuality'
        OR entry->'changedFields' ? 'sleepQuality'))[1]
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(w.history) = 'array' THEN w.history ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS writes(entry, n)
  );
