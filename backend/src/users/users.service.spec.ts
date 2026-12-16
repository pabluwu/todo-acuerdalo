import { BadRequestException } from '@nestjs/common';
import { UsersService } from './users.service';

const adminUser: any = { id: 'adm', email: 'adm@t.com', name: 'Admin', role: 'admin' };

function setup(role = 'admin') {
  const row: any = { id: 'adm', name: 'Admin', email: 'adm@t.com', role, isActive: true, copyEmails: [], createdAt: new Date() };
  const users: any = { findOne: jest.fn(async () => row), save: jest.fn(async (x) => x) };
  const audit: any = { log: jest.fn() };
  const svc = new UsersService(users, audit, { emit: jest.fn() } as any);
  return { svc, users, audit };
}

describe('UsersService.update: autoprotección del administrador', () => {
  it('no puede cambiarse a user ni a marketing, ni desactivarse', async () => {
    const { svc, users } = setup();
    for (const dto of [{ role: 'user' }, { role: 'marketing' }, { isActive: false }] as any[]) {
      await expect(svc.update('adm', dto, adminUser)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(users.save).not.toHaveBeenCalled();
  });

  it('puede confirmarse admin y asignar marketing a otra persona', async () => {
    const a = setup();
    await expect(a.svc.update('adm', { role: 'admin' }, adminUser)).resolves.toMatchObject({ role: 'admin' });
    const b = setup('user');
    await expect(b.svc.update('otra', { role: 'marketing' }, adminUser)).resolves.toMatchObject({ role: 'marketing' });
    expect(b.audit.log).toHaveBeenCalledWith(expect.anything(), 'user.role_change', 'user', 'otra', expect.anything(), expect.anything());
  });
});
