import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_block_experiments_state" AS ENUM('draft', 'active', 'paused', 'finished');
  CREATE TYPE "public"."enum_block_experiments_goal" AS ENUM('booking-click');
  CREATE TABLE "pages_blocks_ab_placement" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"experiment_id" integer,
  	"origin" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "pages_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"block_experiments_id" integer
  );
  
  CREATE TABLE "_pages_v_blocks_ab_placement" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"experiment_id" integer,
  	"origin" varchar,
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "_pages_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"block_experiments_id" integer
  );
  
  CREATE TABLE "block_experiments_blocks_copy" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"body" varchar NOT NULL,
  	"block_name" varchar
  );
  
  CREATE TABLE "block_experiments_blocks_feature" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"article_id" integer NOT NULL,
  	"block_name" varchar
  );
  
  CREATE TABLE "block_experiments_blocks_booking" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"label" varchar NOT NULL,
  	"block_name" varchar
  );
  
  CREATE TABLE "block_experiments_variants" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"label" varchar NOT NULL,
  	"weight" numeric NOT NULL
  );
  
  CREATE TABLE "block_experiments" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"tenant" varchar NOT NULL,
  	"location" varchar NOT NULL,
  	"state" "enum_block_experiments_state" DEFAULT 'draft' NOT NULL,
  	"goal" "enum_block_experiments_goal" DEFAULT 'booking-click' NOT NULL,
  	"started_at" timestamp(3) with time zone,
  	"ended_at" timestamp(3) with time zone,
  	"winner" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "block_observations" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"key" varchar NOT NULL,
  	"experiment_id" integer NOT NULL,
  	"kind" varchar NOT NULL,
  	"variant" varchar NOT NULL,
  	"page" varchar NOT NULL,
  	"occurrence" varchar NOT NULL,
  	"tenant" varchar NOT NULL,
  	"location" varchar NOT NULL,
  	"goal" varchar NOT NULL,
  	"visitor" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "block_experiments_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "block_observations_id" integer;
  ALTER TABLE "pages_blocks_ab_placement" ADD CONSTRAINT "pages_blocks_ab_placement_experiment_id_block_experiments_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."block_experiments"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pages_blocks_ab_placement" ADD CONSTRAINT "pages_blocks_ab_placement_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_rels" ADD CONSTRAINT "pages_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pages_rels" ADD CONSTRAINT "pages_rels_block_experiments_fk" FOREIGN KEY ("block_experiments_id") REFERENCES "public"."block_experiments"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_ab_placement" ADD CONSTRAINT "_pages_v_blocks_ab_placement_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_blocks_ab_placement" ADD CONSTRAINT "_pages_v_blocks_ab_placement_experiment_id_block_ex_576b0235_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."block_experiments"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pages_v_rels" ADD CONSTRAINT "_pages_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pages_v_rels" ADD CONSTRAINT "_pages_v_rels_block_experiments_fk" FOREIGN KEY ("block_experiments_id") REFERENCES "public"."block_experiments"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "block_experiments_blocks_copy" ADD CONSTRAINT "block_experiments_blocks_copy_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."block_experiments"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "block_experiments_blocks_feature" ADD CONSTRAINT "block_experiments_blocks_feature_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "block_experiments_blocks_feature" ADD CONSTRAINT "block_experiments_blocks_feature_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."block_experiments"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "block_experiments_blocks_booking" ADD CONSTRAINT "block_experiments_blocks_booking_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."block_experiments"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "block_experiments_variants" ADD CONSTRAINT "block_experiments_variants_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."block_experiments"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "block_observations" ADD CONSTRAINT "block_observations_experiment_id_block_experiments_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."block_experiments"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "pages_blocks_ab_placement_order_idx" ON "pages_blocks_ab_placement" USING btree ("_order");
  CREATE INDEX "pages_blocks_ab_placement_parent_id_idx" ON "pages_blocks_ab_placement" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_ab_placement_path_idx" ON "pages_blocks_ab_placement" USING btree ("_path");
  CREATE INDEX "pages_blocks_ab_placement_experiment_idx" ON "pages_blocks_ab_placement" USING btree ("experiment_id");
  CREATE INDEX "pages_rels_order_idx" ON "pages_rels" USING btree ("order");
  CREATE INDEX "pages_rels_parent_idx" ON "pages_rels" USING btree ("parent_id");
  CREATE INDEX "pages_rels_path_idx" ON "pages_rels" USING btree ("path");
  CREATE INDEX "pages_rels_block_experiments_id_idx" ON "pages_rels" USING btree ("block_experiments_id");
  CREATE INDEX "_pages_v_blocks_ab_placement_order_idx" ON "_pages_v_blocks_ab_placement" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_ab_placement_parent_id_idx" ON "_pages_v_blocks_ab_placement" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_ab_placement_path_idx" ON "_pages_v_blocks_ab_placement" USING btree ("_path");
  CREATE INDEX "_pages_v_blocks_ab_placement_experiment_idx" ON "_pages_v_blocks_ab_placement" USING btree ("experiment_id");
  CREATE INDEX "_pages_v_rels_order_idx" ON "_pages_v_rels" USING btree ("order");
  CREATE INDEX "_pages_v_rels_parent_idx" ON "_pages_v_rels" USING btree ("parent_id");
  CREATE INDEX "_pages_v_rels_path_idx" ON "_pages_v_rels" USING btree ("path");
  CREATE INDEX "_pages_v_rels_block_experiments_id_idx" ON "_pages_v_rels" USING btree ("block_experiments_id");
  CREATE INDEX "block_experiments_blocks_copy_order_idx" ON "block_experiments_blocks_copy" USING btree ("_order");
  CREATE INDEX "block_experiments_blocks_copy_parent_id_idx" ON "block_experiments_blocks_copy" USING btree ("_parent_id");
  CREATE INDEX "block_experiments_blocks_copy_path_idx" ON "block_experiments_blocks_copy" USING btree ("_path");
  CREATE INDEX "block_experiments_blocks_feature_order_idx" ON "block_experiments_blocks_feature" USING btree ("_order");
  CREATE INDEX "block_experiments_blocks_feature_parent_id_idx" ON "block_experiments_blocks_feature" USING btree ("_parent_id");
  CREATE INDEX "block_experiments_blocks_feature_path_idx" ON "block_experiments_blocks_feature" USING btree ("_path");
  CREATE INDEX "block_experiments_blocks_feature_article_idx" ON "block_experiments_blocks_feature" USING btree ("article_id");
  CREATE INDEX "block_experiments_blocks_booking_order_idx" ON "block_experiments_blocks_booking" USING btree ("_order");
  CREATE INDEX "block_experiments_blocks_booking_parent_id_idx" ON "block_experiments_blocks_booking" USING btree ("_parent_id");
  CREATE INDEX "block_experiments_blocks_booking_path_idx" ON "block_experiments_blocks_booking" USING btree ("_path");
  CREATE INDEX "block_experiments_variants_order_idx" ON "block_experiments_variants" USING btree ("_order");
  CREATE INDEX "block_experiments_variants_parent_id_idx" ON "block_experiments_variants" USING btree ("_parent_id");
  CREATE INDEX "block_experiments_updated_at_idx" ON "block_experiments" USING btree ("updated_at");
  CREATE INDEX "block_experiments_created_at_idx" ON "block_experiments" USING btree ("created_at");
  CREATE UNIQUE INDEX "block_observations_key_idx" ON "block_observations" USING btree ("key");
  CREATE INDEX "block_observations_experiment_idx" ON "block_observations" USING btree ("experiment_id");
  CREATE INDEX "block_observations_updated_at_idx" ON "block_observations" USING btree ("updated_at");
  CREATE INDEX "block_observations_created_at_idx" ON "block_observations" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_block_experiments_fk" FOREIGN KEY ("block_experiments_id") REFERENCES "public"."block_experiments"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_block_observations_fk" FOREIGN KEY ("block_observations_id") REFERENCES "public"."block_observations"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_block_experiments_id_idx" ON "payload_locked_documents_rels" USING btree ("block_experiments_id");
  CREATE INDEX "payload_locked_documents_rels_block_observations_id_idx" ON "payload_locked_documents_rels" USING btree ("block_observations_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "pages_blocks_ab_placement" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "pages_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_pages_v_blocks_ab_placement" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_pages_v_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "block_experiments_blocks_copy" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "block_experiments_blocks_feature" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "block_experiments_blocks_booking" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "block_experiments_variants" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "block_experiments" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "block_observations" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "pages_blocks_ab_placement" CASCADE;
  DROP TABLE "pages_rels" CASCADE;
  DROP TABLE "_pages_v_blocks_ab_placement" CASCADE;
  DROP TABLE "_pages_v_rels" CASCADE;
  DROP TABLE "block_experiments_blocks_copy" CASCADE;
  DROP TABLE "block_experiments_blocks_feature" CASCADE;
  DROP TABLE "block_experiments_blocks_booking" CASCADE;
  DROP TABLE "block_experiments_variants" CASCADE;
  DROP TABLE "block_experiments" CASCADE;
  DROP TABLE "block_observations" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_block_experiments_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_block_observations_fk";
  
  DROP INDEX "payload_locked_documents_rels_block_experiments_id_idx";
  DROP INDEX "payload_locked_documents_rels_block_observations_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "block_experiments_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "block_observations_id";
  DROP TYPE "public"."enum_block_experiments_state";
  DROP TYPE "public"."enum_block_experiments_goal";`)
}
