import { MigrationInterface, QueryRunner } from 'typeorm';

export class EventSeries1700000000013 implements MigrationInterface {
  name = 'EventSeries1700000000013';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "event_series" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "freq" varchar(10) NOT NULL CHECK ("freq" IN ('daily','weekly','monthly')),
      "interval" int NOT NULL DEFAULT 1 CHECK ("interval" BETWEEN 1 AND 52),
      "by_weekday" int[],
      "until" date,
      "count" int CHECK ("count" IS NULL OR "count" BETWEEN 1 AND 500),
      "all_day" boolean NOT NULL DEFAULT false,
      "anchor_start_at" timestamptz NOT NULL,
      "anchor_end_at" timestamptz NOT NULL,
      "deleted_starts" timestamptz[] NOT NULL DEFAULT '{}',
      "generated_until" timestamptz NOT NULL,
      "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "created_at" timestamptz NOT NULL DEFAULT now()
    )`);
    await q.query(`CREATE INDEX "idx_event_series_generated_until" ON "event_series" ("generated_until")`);
    await q.query(`ALTER TABLE "events" ADD COLUMN "series_id" uuid REFERENCES "event_series"("id") ON DELETE CASCADE`);
    await q.query(`ALTER TABLE "events" ADD COLUMN "original_start_at" timestamptz`);
    await q.query(`ALTER TABLE "events" ADD COLUMN "is_exception" boolean NOT NULL DEFAULT false`);
    await q.query(`CREATE INDEX "idx_events_series_start" ON "events" ("series_id", "start_at")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "idx_events_series_start"`);
    await q.query(`ALTER TABLE "events" DROP COLUMN "is_exception"`);
    await q.query(`ALTER TABLE "events" DROP COLUMN "original_start_at"`);
    await q.query(`ALTER TABLE "events" DROP COLUMN "series_id"`);
    await q.query(`DROP TABLE "event_series"`);
  }
}
