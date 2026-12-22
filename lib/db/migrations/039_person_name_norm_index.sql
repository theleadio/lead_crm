-- Duplicate check (dedupeCandidates in lib/sales/crm/people.ts) matches people by
-- regexp_replace(lower(full_name), ...). With no index on that expression Postgres read
-- every person for every check: 15,681 calls at 58 ms each on prod (22 Dec health check).
-- Same expression and same WHERE as the query, so the planner can use it.
CREATE INDEX IF NOT EXISTS person_name_norm_idx
  ON person ((regexp_replace(lower(full_name), '[[:space:].''’-]', '', 'g')))
  WHERE deleted_at IS NULL AND merged_into_id IS NULL;
