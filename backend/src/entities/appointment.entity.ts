import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type AppointmentStatus = 'solicitada' | 'aceptada' | 'cancelada';
export type AppointmentOrigin = 'external' | 'internal';

/**
 * Cita con un cliente. Al solicitarla se crea un evento en el calendario (`eventId`)
 * que ocupa el bloque; al cancelarla el evento se elimina y el bloque queda libre.
 */
@Entity('appointments')
export class Appointment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'event_id', type: 'uuid', nullable: true })
  eventId!: string | null;

  @Column({ name: 'client_name', type: 'varchar', length: 120 })
  clientName!: string;

  @Column({ name: 'client_email', type: 'varchar', length: 320 })
  clientEmail!: string;

  @Column({ name: 'client_phone', type: 'varchar', length: 30 })
  clientPhone!: string;

  @Column({ type: 'text', default: '' })
  description!: string;

  @Column({ name: 'start_at', type: 'timestamptz' })
  startAt!: Date;

  @Column({ name: 'end_at', type: 'timestamptz' })
  endAt!: Date;

  @Column({ type: 'varchar', length: 20, default: 'solicitada' })
  status!: AppointmentStatus;

  /** `external`: reservada desde el sitio público (el cliente recibe correos). `internal`: nunca escribe al cliente. */
  @Column({ type: 'varchar', length: 10, default: 'external' })
  origin!: AppointmentOrigin;

  @Column({ name: 'status_changed_at', type: 'timestamptz', nullable: true })
  statusChangedAt!: Date | null;

  @Column({ name: 'status_changed_by', type: 'uuid', nullable: true })
  statusChangedById!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
