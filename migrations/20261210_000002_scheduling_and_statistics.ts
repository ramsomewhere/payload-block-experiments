import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// Demo schema with both optional modules enabled. Consumers generate their own migrations.
export async function up({db}:MigrateUpArgs) {
  await db.execute(sql`
    ALTER TABLE page_run_observations ADD COLUMN source_event_i_d varchar;
    CREATE TABLE experiment_assignments (
      id serial PRIMARY KEY,
      key varchar NOT NULL UNIQUE,
      target varchar NOT NULL,
      tenant varchar,
      visitor varchar NOT NULL,
      variant varchar NOT NULL,
      device varchar NOT NULL,
      locale varchar NOT NULL,
      campaign varchar NOT NULL,
      updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
      created_at timestamp(3) with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX experiment_assignments_target_idx ON experiment_assignments(target,id);
    CREATE INDEX experiment_assignments_created_at_idx ON experiment_assignments(created_at);
    CREATE INDEX experiment_assignments_updated_at_idx ON experiment_assignments(updated_at);
    CREATE TABLE experiment_schedules (
      id serial PRIMARY KEY,
      key varchar NOT NULL UNIQUE,
      due_at timestamp(3) with time zone,
      details jsonb NOT NULL,
      updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
      created_at timestamp(3) with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX experiment_schedules_due_at_idx ON experiment_schedules(due_at);
    CREATE INDEX experiment_schedules_created_at_idx ON experiment_schedules(created_at);
    CREATE INDEX experiment_schedules_updated_at_idx ON experiment_schedules(updated_at);
    ALTER TABLE payload_locked_documents_rels
      ADD COLUMN experiment_assignments_id integer REFERENCES experiment_assignments(id) ON DELETE CASCADE,
      ADD COLUMN experiment_schedules_id integer REFERENCES experiment_schedules(id) ON DELETE CASCADE;
    CREATE INDEX locked_experiment_assignments_idx ON payload_locked_documents_rels(experiment_assignments_id);
    CREATE INDEX locked_experiment_schedules_idx ON payload_locked_documents_rels(experiment_schedules_id);
  `)
}
export async function down({db}:MigrateDownArgs) {
  await db.execute(sql`
    ALTER TABLE payload_locked_documents_rels DROP COLUMN experiment_assignments_id, DROP COLUMN experiment_schedules_id;
    DROP TABLE experiment_assignments;
    DROP TABLE experiment_schedules;
    ALTER TABLE page_run_observations DROP COLUMN source_event_i_d;
  `)
}
