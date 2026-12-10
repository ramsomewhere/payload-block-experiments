import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_block_experiments_audience_device" AS ENUM('any', 'mobile', 'desktop');
  CREATE TYPE "public"."enum_block_experiments_audience_group_half" AS ENUM('first', 'second');
  ALTER TYPE "public"."enum_block_experiments_goal" ADD VALUE 'demo-requested';
  ALTER TABLE "block_experiments" ADD COLUMN "window_days" numeric DEFAULT 7;
  ALTER TABLE "block_experiments" ADD COLUMN "audience_participation" numeric DEFAULT 100;
  ALTER TABLE "block_experiments" ADD COLUMN "audience_device" "enum_block_experiments_audience_device" DEFAULT 'any';
  ALTER TABLE "block_experiments" ADD COLUMN "audience_locale" varchar;
  ALTER TABLE "block_experiments" ADD COLUMN "audience_campaign" varchar;
  ALTER TABLE "block_experiments" ADD COLUMN "audience_avoid_page_test" boolean DEFAULT false;
  ALTER TABLE "block_experiments" ADD COLUMN "audience_exclusion_group" varchar;
  ALTER TABLE "block_experiments" ADD COLUMN "audience_group_half" "enum_block_experiments_audience_group_half" DEFAULT 'first';
  ALTER TABLE "block_experiments" ADD COLUMN "served_variant" varchar;
  ALTER TABLE "block_experiments" ADD COLUMN "releases" jsonb;
  ALTER TABLE "block_observations" ADD COLUMN "delivery" varchar;
  ALTER TABLE "block_observations" ADD COLUMN "retry_at" timestamp(3) with time zone;
  ALTER TABLE "block_observations" ADD COLUMN "destination_identity" varchar;
  ALTER TABLE "block_observations" ADD COLUMN "source_event_i_d" varchar;
  CREATE INDEX "block_experiments_audience_audience_exclusion_group_idx" ON "block_experiments" USING btree ("audience_exclusion_group");
  CREATE INDEX "block_observations_source_event_i_d_idx" ON "block_observations" USING btree ("source_event_i_d");
  CREATE INDEX "visitor_tenant_goal_kind_createdAt_idx" ON "block_observations" USING btree ("visitor","tenant","goal","kind","created_at");
  CREATE INDEX "delivery_retryAt_idx" ON "block_observations" USING btree ("delivery","retry_at");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "block_experiments" ALTER COLUMN "goal" SET DATA TYPE text;
  ALTER TABLE "block_experiments" ALTER COLUMN "goal" SET DEFAULT 'booking-click'::text;
  DROP TYPE "public"."enum_block_experiments_goal";
  CREATE TYPE "public"."enum_block_experiments_goal" AS ENUM('booking-click');
  ALTER TABLE "block_experiments" ALTER COLUMN "goal" SET DEFAULT 'booking-click'::"public"."enum_block_experiments_goal";
  ALTER TABLE "block_experiments" ALTER COLUMN "goal" SET DATA TYPE "public"."enum_block_experiments_goal" USING "goal"::"public"."enum_block_experiments_goal";
  DROP INDEX "block_experiments_audience_audience_exclusion_group_idx";
  DROP INDEX "block_observations_source_event_i_d_idx";
  DROP INDEX "visitor_tenant_goal_kind_createdAt_idx";
  DROP INDEX "delivery_retryAt_idx";
  ALTER TABLE "block_experiments" DROP COLUMN "window_days";
  ALTER TABLE "block_experiments" DROP COLUMN "audience_participation";
  ALTER TABLE "block_experiments" DROP COLUMN "audience_device";
  ALTER TABLE "block_experiments" DROP COLUMN "audience_locale";
  ALTER TABLE "block_experiments" DROP COLUMN "audience_campaign";
  ALTER TABLE "block_experiments" DROP COLUMN "audience_avoid_page_test";
  ALTER TABLE "block_experiments" DROP COLUMN "audience_exclusion_group";
  ALTER TABLE "block_experiments" DROP COLUMN "audience_group_half";
  ALTER TABLE "block_experiments" DROP COLUMN "served_variant";
  ALTER TABLE "block_experiments" DROP COLUMN "releases";
  ALTER TABLE "block_observations" DROP COLUMN "delivery";
  ALTER TABLE "block_observations" DROP COLUMN "retry_at";
  ALTER TABLE "block_observations" DROP COLUMN "destination_identity";
  ALTER TABLE "block_observations" DROP COLUMN "source_event_i_d";
  DROP TYPE "public"."enum_block_experiments_audience_device";
  DROP TYPE "public"."enum_block_experiments_audience_group_half";`)
}
