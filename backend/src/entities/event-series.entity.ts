import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Regla de repetición de una serie de eventos. Cada repetición es una fila normal en `events`
 * (ocurrencias materializadas); la serie guarda la regla y el primer horario ("ancla").
 */
@Entity('event_series')
export class EventSeries {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 10 })
  freq!: 'daily' | 'weekly' | 'monthly';

  @Column({ type: 'int', default: 1 })
  interval!: number;

  /** 0 = domingo … 6 = sábado; solo para la frecuencia semanal. */
  @Column({ name: 'by_weekday', type: 'int', array: true, nullable: true })
  byWeekday!: number[] | null;

  /** Último día (fecha local, inclusive), 'YYYY-MM-DD'. */
  @Column({ type: 'date', nullable: true })
  until!: string | null;

  @Column({ type: 'int', nullable: true })
  count!: number | null;

  @Column({ name: 'all_day', type: 'boolean', default: false })
  allDay!: boolean;

  @Column({ name: 'anchor_start_at', type: 'timestamptz' })
  anchorStartAt!: Date;

  @Column({ name: 'anchor_end_at', type: 'timestamptz' })
  anchorEndAt!: Date;

  /** Inicios (originales) de las ocurrencias eliminadas: no se vuelven a generar y alimentan el EXDATE del .ics. */
  @Column({ name: 'deleted_starts', type: 'timestamptz', array: true, default: () => `'{}'` })
  deletedStarts!: Date[];

  @Column({ name: 'generated_until', type: 'timestamptz' })
  generatedUntil!: Date;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdById!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
