import { MigrationInterface, QueryRunner } from 'typeorm';

export class Appointments1700000000012 implements MigrationInterface {
  name = 'Appointments1700000000012';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "appointments" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "event_id" uuid REFERENCES "events"("id") ON DELETE SET NULL,
      "client_name" varchar(120) NOT NULL,
      "client_email" varchar(320) NOT NULL,
      "client_phone" varchar(30) NOT NULL,
      "description" text NOT NULL DEFAULT '',
      "start_at" timestamptz NOT NULL,
      "end_at" timestamptz NOT NULL,
      "status" varchar(20) NOT NULL DEFAULT 'solicitada' CHECK ("status" IN ('solicitada','aceptada','cancelada')),
      "origin" varchar(10) NOT NULL DEFAULT 'external' CHECK ("origin" IN ('external','internal')),
      "status_changed_at" timestamptz,
      "status_changed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    )`);
    // un bloque solo admite una cita activa: evita la doble reserva por carrera
    await q.query(`CREATE UNIQUE INDEX "uq_appointments_active_slot" ON "appointments" ("start_at") WHERE "status" <> 'cancelada'`);
    await q.query(`CREATE INDEX "idx_appointments_status_start" ON "appointments" ("status", "start_at")`);
    await q.query(`CREATE INDEX "idx_appointments_event" ON "appointments" ("event_id")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "appointments"`);
  }
}
