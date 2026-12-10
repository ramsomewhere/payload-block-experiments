import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "block_experiments" ADD COLUMN "display_title" varchar;
   UPDATE "block_experiments" SET "display_title" = "name" || ' · ' || "state"::text;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "block_experiments" DROP COLUMN "display_title";`)
}
