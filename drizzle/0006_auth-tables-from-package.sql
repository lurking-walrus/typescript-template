-- No schema change: the sign-in tables now come from @kornorg/auth (ADR-0036) with the same
-- columns. This records that, for CI's check that a schema.ts change comes with a migration.
SELECT 1;
