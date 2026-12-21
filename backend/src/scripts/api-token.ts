import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { hashApiToken, API_TOKEN_PREFIX } from '../common/guards';
import { EntitiesModule } from '../database/entities.module';
import { typeOrmConfig } from '../database/typeorm.config';
import { ApiToken } from '../entities/api-token.entity';
import { publicUser, User } from '../entities/user.entity';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({ inject: [ConfigService], useFactory: typeOrmConfig }),
    EntitiesModule,
    AuditModule,
  ],
})
class ScriptModule {}

const ACTOR = { id: null, email: 'cli:api-token' };
const USAGE = `Uso:
  npm run api-token -- create-bot <correo> <nombre>
  npm run api-token -- create <correo> <nombre-token>
  npm run api-token -- list
  npm run api-token -- revoke <prefijo>`;

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!['create-bot', 'create', 'list', 'revoke'].includes(cmd ?? '')) fail(USAGE);
  const app = await NestFactory.createApplicationContext(ScriptModule, { logger: ['error', 'warn'] });
  try {
    const users = app.get<Repository<User>>(getRepositoryToken(User));
    const tokens = app.get<Repository<ApiToken>>(getRepositoryToken(ApiToken));
    const audit = app.get(AuditService);

    if (cmd === 'create-bot') {
      const email = args[0]?.trim().toLowerCase();
      const name = args.slice(1).join(' ').trim();
      if (!email || !name) fail(USAGE);
      const existing = await users.findOne({ where: { email } });
      const before = existing ? publicUser(existing) : null;
      // contraseña aleatoria y desconocida: el bot solo entra con token de API
      const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
      const user = existing ?? users.create({ email, passwordHash });
      user.name = name;
      user.role = 'user';
      user.isActive = true;
      user.isBot = true;
      const saved = await users.save(user);
      await audit.log(ACTOR, 'user.create_bot', 'user', saved.id, before, publicUser(saved));
      console.log(`OK: usuario bot ${saved.email} (${saved.name}) ${existing ? 'actualizado' : 'creado'}`);
    } else if (cmd === 'create') {
      const email = args[0]?.trim().toLowerCase();
      const name = args.slice(1).join(' ').trim();
      if (!email || !name) fail(USAGE);
      const user = await users.findOne({ where: { email } });
      if (!user) fail(`No existe ningún usuario con el correo ${email}`);
      const token = API_TOKEN_PREFIX + randomBytes(32).toString('base64url');
      const saved = await tokens.save(
        tokens.create({ userId: user.id, name: name.slice(0, 100), tokenHash: hashApiToken(token), prefix: token.slice(0, 12), lastUsedAt: null, revokedAt: null }),
      );
      await audit.log(ACTOR, 'api_token.create', 'api_token', saved.id, null, { name: saved.name, prefix: saved.prefix, userId: user.id });
      console.log(`OK: token "${saved.name}" creado para ${user.email}\n`);
      console.log(token);
      console.log('\n⚠ Guárdalo ahora: no se volverá a mostrar.');
    } else if (cmd === 'list') {
      const rows = await tokens.find({ relations: { user: true }, order: { createdAt: 'DESC' } });
      console.table(
        rows.map((t) => ({
          prefijo: t.prefix,
          nombre: t.name,
          usuario: t.user?.email,
          creado: t.createdAt.toISOString(),
          ultimo_uso: t.lastUsedAt?.toISOString() ?? '-',
          revocado: t.revokedAt ? t.revokedAt.toISOString() : 'no',
        })),
      );
    } else if (cmd === 'revoke') {
      const prefix = args[0]?.trim();
      if (!prefix) fail(USAGE);
      const matches = await tokens.find({ where: { prefix } });
      if (matches.length === 0) fail(`No existe ningún token con el prefijo ${prefix}`);
      let n = 0;
      for (const t of matches) {
        if (t.revokedAt) continue;
        t.revokedAt = new Date();
        await tokens.save(t);
        await audit.log(ACTOR, 'api_token.revoke', 'api_token', t.id, null, { name: t.name, prefix: t.prefix });
        n++;
      }
      console.log(n ? `OK: ${n} token(s) revocado(s)` : 'Ese token ya estaba revocado');
    }
  } finally {
    await app.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
