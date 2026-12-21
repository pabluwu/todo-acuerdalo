import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type Role = 'admin' | 'user' | 'marketing';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  @Column({ type: 'varchar', length: 200, unique: true })
  email!: string;

  @Column({ name: 'password_hash', type: 'varchar', length: 100 })
  passwordHash!: string;

  @Column({ type: 'varchar', length: 10, default: 'user' })
  role!: Role;

  @Column({ name: 'is_active', type: 'boolean', default: false })
  isActive!: boolean;

  /** Usuario bot (p. ej. Claude vía MCP): no recibe notificaciones ni cuenta como revisor. */
  @Column({ name: 'is_bot', type: 'boolean', default: false })
  isBot!: boolean;

  @Column({ name: 'copy_emails', type: 'text', array: true, default: '{}' })
  copyEmails!: string[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

export function publicUser(u: User) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, copyEmails: u.copyEmails ?? [], createdAt: u.createdAt };
}
