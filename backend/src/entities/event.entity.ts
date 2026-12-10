import {
  Column, CreateDateColumn, Entity, JoinColumn, JoinTable, ManyToMany, ManyToOne,
  PrimaryGeneratedColumn, Relation, UpdateDateColumn,
} from 'typeorm';
import { EventSeries } from './event-series.entity';
import { ExternalContact } from './external-contact.entity';
import { User } from './user.entity';

@Entity('events')
export class CalendarEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 300 })
  title!: string;

  @Column({ type: 'text', default: '' })
  description!: string;

  @Column({ type: 'varchar', length: 300, default: '' })
  location!: string;

  @Column({ name: 'start_at', type: 'timestamptz' })
  startAt!: Date;

  @Column({ name: 'end_at', type: 'timestamptz' })
  endAt!: Date;

  @Column({ name: 'all_day', type: 'boolean', default: false })
  allDay!: boolean;

  @Column({ type: 'varchar', length: 20, default: 'accent' })
  color!: string;

  @Column({ name: 'reminder_minutes', type: 'int', nullable: true })
  reminderMinutes!: number | null;

  @Column({ name: 'reminder_sent_at', type: 'timestamptz', nullable: true })
  reminderSentAt!: Date | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdById!: string | null;

  @ManyToOne(() => User, { eager: true, nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  createdBy!: Relation<User> | null;

  @ManyToMany(() => User, { eager: true })
  @JoinTable({
    name: 'event_participants',
    joinColumn: { name: 'event_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'user_id', referencedColumnName: 'id' },
  })
  participants!: Relation<User>[];

  @ManyToMany(() => ExternalContact, { eager: true })
  @JoinTable({
    name: 'event_external_contacts',
    joinColumn: { name: 'event_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'contact_id', referencedColumnName: 'id' },
  })
  externalContacts!: Relation<ExternalContact>[];

  @Column({ name: 'series_id', type: 'uuid', nullable: true })
  seriesId!: string | null;

  @ManyToOne(() => EventSeries, { eager: true, nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'series_id' })
  series!: Relation<EventSeries> | null;

  /** Inicio que la regla le asignó a esta ocurrencia (no cambia aunque se mueva). */
  @Column({ name: 'original_start_at', type: 'timestamptz', nullable: true })
  originalStartAt!: Date | null;

  /** true cuando esta ocurrencia se editó por separado de la serie. */
  @Column({ name: 'is_exception', type: 'boolean', default: false })
  isException!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
