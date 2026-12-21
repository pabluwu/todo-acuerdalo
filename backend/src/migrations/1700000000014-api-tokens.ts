import { MigrationInterface, QueryRunner } from 'typeorm';

export class ApiTokens1700000000014 implements MigrationInterface {
  name = 'ApiTokens1700000000014';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "users" ADD COLUMN "is_bot" boolean NOT NULL DEFAULT false`);
    await q.query(`CREATE TABLE "api_tokens" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "name" varchar(100) NOT NULL,
      "token_hash" char(64) NOT NULL UNIQUE,
      "prefix" varchar(12) NOT NULL,
      "last_used_at" timestamptz,
      "revoked_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    )`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "api_tokens"`);
    await q.query(`ALTER TABLE "users" DROP COLUMN "is_bot"`);
  }
}
