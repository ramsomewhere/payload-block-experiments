import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_demo_requests_topic" AS ENUM('product', 'pricing');
  CREATE TABLE "demo_requests" (
    "id" serial PRIMARY KEY NOT NULL,
    "topic" "enum_demo_requests_topic" NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "demo_requests_id" integer;
  CREATE INDEX "demo_requests_updated_at_idx" ON "demo_requests" USING btree ("updated_at");
  CREATE INDEX "demo_requests_created_at_idx" ON "demo_requests" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_demo_requests_fk" FOREIGN KEY ("demo_requests_id") REFERENCES "public"."demo_requests"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_demo_requests_id_idx" ON "payload_locked_documents_rels" USING btree ("demo_requests_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "demo_requests" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "demo_requests" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_demo_requests_fk";

  DROP INDEX "payload_locked_documents_rels_demo_requests_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "demo_requests_id";
  DROP TYPE "public"."enum_demo_requests_topic";`)
}
