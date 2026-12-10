import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE "public"."enum_page_experiment_runs_state" AS ENUM('active', 'paused', 'finished');
    CREATE TYPE "public"."enum_page_run_observations_kind" AS ENUM('exposure', 'conversion');

    CREATE TABLE "page_experiment_runs" (
      "id" serial PRIMARY KEY NOT NULL,
      "run_i_d" varchar NOT NULL,
      "root" varchar NOT NULL,
      "state" "enum_page_experiment_runs_state" NOT NULL,
      "revision" numeric NOT NULL,
      "snapshot" jsonb NOT NULL,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );

    CREATE TABLE "page_experiment_runs_rels" (
      "id" serial PRIMARY KEY NOT NULL,
      "order" integer,
      "parent_id" integer NOT NULL,
      "path" varchar NOT NULL,
      "pages_id" integer
    );

    CREATE TABLE "page_run_observations" (
      "id" serial PRIMARY KEY NOT NULL,
      "key" varchar NOT NULL,
      "run_i_d" varchar NOT NULL,
      "variant" varchar NOT NULL,
      "page" varchar NOT NULL,
      "visitor" varchar NOT NULL,
      "kind" "enum_page_run_observations_kind" NOT NULL,
      "goal" varchar NOT NULL,
      "tenant" varchar NOT NULL,
      "location" varchar NOT NULL,
      "delivery" varchar,
      "retry_at" timestamp(3) with time zone,
      "destination_identity" varchar,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );

    ALTER TABLE "payload_locked_documents_rels"
      ADD COLUMN "page_experiment_runs_id" integer,
      ADD COLUMN "page_run_observations_id" integer;

    ALTER TABLE "page_experiment_runs_rels"
      ADD CONSTRAINT "page_experiment_runs_rels_parent_fk"
        FOREIGN KEY ("parent_id") REFERENCES "public"."page_experiment_runs"("id") ON DELETE cascade ON UPDATE no action,
      ADD CONSTRAINT "page_experiment_runs_rels_pages_fk"
        FOREIGN KEY ("pages_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;

    ALTER TABLE "payload_locked_documents_rels"
      ADD CONSTRAINT "payload_locked_documents_rels_page_experiment_runs_fk"
        FOREIGN KEY ("page_experiment_runs_id") REFERENCES "public"."page_experiment_runs"("id") ON DELETE cascade ON UPDATE no action,
      ADD CONSTRAINT "payload_locked_documents_rels_page_run_observations_fk"
        FOREIGN KEY ("page_run_observations_id") REFERENCES "public"."page_run_observations"("id") ON DELETE cascade ON UPDATE no action;

    CREATE UNIQUE INDEX "page_experiment_runs_run_i_d_idx" ON "page_experiment_runs" USING btree ("run_i_d");
    CREATE INDEX "page_experiment_runs_root_idx" ON "page_experiment_runs" USING btree ("root");
    CREATE INDEX "page_experiment_runs_state_idx" ON "page_experiment_runs" USING btree ("state");
    CREATE INDEX "page_experiment_runs_updated_at_idx" ON "page_experiment_runs" USING btree ("updated_at");
    CREATE INDEX "page_experiment_runs_created_at_idx" ON "page_experiment_runs" USING btree ("created_at");
    CREATE INDEX "page_experiment_runs_rels_order_idx" ON "page_experiment_runs_rels" USING btree ("order");
    CREATE INDEX "page_experiment_runs_rels_parent_idx" ON "page_experiment_runs_rels" USING btree ("parent_id");
    CREATE INDEX "page_experiment_runs_rels_path_idx" ON "page_experiment_runs_rels" USING btree ("path");
    CREATE INDEX "page_experiment_runs_rels_pages_id_idx" ON "page_experiment_runs_rels" USING btree ("pages_id");
    CREATE UNIQUE INDEX "page_run_observations_key_idx" ON "page_run_observations" USING btree ("key");
    CREATE INDEX "page_run_observations_run_i_d_idx" ON "page_run_observations" USING btree ("run_i_d");
    CREATE INDEX "visitor_runID_kind_idx" ON "page_run_observations" USING btree ("visitor", "run_i_d", "kind");
    CREATE INDEX "runID_variant_kind_idx" ON "page_run_observations" USING btree ("run_i_d", "variant", "kind");
    CREATE INDEX "page_run_observations_updated_at_idx" ON "page_run_observations" USING btree ("updated_at");
    CREATE INDEX "page_run_observations_created_at_idx" ON "page_run_observations" USING btree ("created_at");
    CREATE INDEX "page_run_observations_delivery_retryAt_idx" ON "page_run_observations" USING btree ("delivery", "retry_at");
    CREATE INDEX "payload_locked_documents_rels_page_experiment_runs_id_idx" ON "payload_locked_documents_rels" USING btree ("page_experiment_runs_id");
    CREATE INDEX "payload_locked_documents_rels_page_run_observations_id_idx" ON "payload_locked_documents_rels" USING btree ("page_run_observations_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "page_experiment_runs_rels" DISABLE ROW LEVEL SECURITY;
    ALTER TABLE "page_experiment_runs" DISABLE ROW LEVEL SECURITY;
    ALTER TABLE "page_run_observations" DISABLE ROW LEVEL SECURITY;

    DROP TABLE "page_experiment_runs_rels" CASCADE;
    DROP TABLE "page_experiment_runs" CASCADE;
    DROP TABLE "page_run_observations" CASCADE;

    ALTER TABLE "payload_locked_documents_rels"
      DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_page_experiment_runs_fk",
      DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_page_run_observations_fk";
    DROP INDEX IF EXISTS "payload_locked_documents_rels_page_experiment_runs_id_idx";
    DROP INDEX IF EXISTS "payload_locked_documents_rels_page_run_observations_id_idx";
    ALTER TABLE "payload_locked_documents_rels"
      DROP COLUMN "page_experiment_runs_id",
      DROP COLUMN "page_run_observations_id";

    DROP TYPE "public"."enum_page_experiment_runs_state";
    DROP TYPE "public"."enum_page_run_observations_kind";
  `)
}
