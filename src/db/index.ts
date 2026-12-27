import { createDb } from "@kornorg/app-tools";
import { env } from "@/env";
import * as schema from "./schema";

/**
 * The driver follows the connection string: Neon's serverless HTTP driver for `*.neon.tech`,
 * node-postgres for anything else (local Postgres). Same code in both, only `DATABASE_URL`
 * changes (docs/adr/0011-local-postgres-neon-dual-driver.md). In Lambda a TCP pool is refused
 * at boot (ADR-0023).
 */
export const db = createDb({ url: env.DATABASE_URL, schema });
