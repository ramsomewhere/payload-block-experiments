import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Remove the legacy location dimension from the demo and plugin schema.
 * Tenant is nullable so the same package schema works for single-tenant hosts.
 * Goal keys are text rather than a Postgres enum: adding a goal is application
 * configuration, not a database migration.
 *
 * This migration intentionally drops legacy location values. It is not safely
 * reversible because a generic location value cannot be inferred afterwards.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "block_experiments" ALTER COLUMN "tenant" DROP NOT NULL;
    ALTER TABLE "block_observations" ALTER COLUMN "tenant" DROP NOT NULL;
    ALTER TABLE "page_run_observations" ALTER COLUMN "tenant" DROP NOT NULL;

    ALTER TABLE "block_experiments" DROP COLUMN IF EXISTS "location";
    ALTER TABLE "block_observations" DROP COLUMN IF EXISTS "location";
    ALTER TABLE "page_run_observations" DROP COLUMN IF EXISTS "location";

    ALTER TABLE "block_experiments" ALTER COLUMN "goal" DROP DEFAULT;
    ALTER TABLE "block_experiments"
      ALTER COLUMN "goal" TYPE varchar USING "goal"::text;
    DROP TYPE IF EXISTS "public"."enum_block_experiments_goal";

    ALTER TABLE "users" DROP COLUMN IF EXISTS "location";
    ALTER TABLE "pages" DROP COLUMN IF EXISTS "location";
    ALTER TABLE "_pages_v" DROP COLUMN IF EXISTS "version_location";

    UPDATE "page_experiment_runs"
      SET "snapshot" = "snapshot" - 'location'
      WHERE "snapshot" ? 'location';
  `)
}

export async function down(_args: MigrateDownArgs): Promise<void> {
  throw new Error(
    '20261210_000001_generic_scopes_and_goals is intentionally irreversible: ' +
    'location data was removed and conversion goals are now arbitrary text keys.',
  )
}
