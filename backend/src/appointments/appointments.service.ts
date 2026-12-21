import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Not, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { ContactsService } from '../contacts/contacts.service';
import { Appointment, AppointmentStatus } from '../entities/appointment.entity';
import { CalendarEvent } from '../entities/event.entity';
import { User } from '../entities/user.entity';
import { EventsService, notificationPayload } from '../events/events.service';
import { AppointmentQueryDto, CreatePublicAppointmentDto } from './appointments.dto';
import { AppointmentConfig, computeAvailability, earliestStart, generateSlots, readAppointmentConfig, windowBounds } from './availability';

/** Transiciones permitidas; `cancelada` es final. */
const TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  solicitada: ['aceptada', 'cancelada'],
  aceptada: ['cancelada'],
  cancelada: [],
};

/** Carga útil de los eventos `appointment.*`: los datos del cliente solo viajan hacia los correos de citas externas. */
export interface AppointmentNotifyEvent {
  appointment: {
    id: string;
    eventId: string | null;
    clientName: string;
    clientEmail: string;
    clientPhone: string;
    description: string;
    startAt: string;
    endAt: string;
    origin: Appointment['origin'];
  };
  /** Quien cambió el estado; nulo cuando la solicitud llega desde el sitio público. */
  actor: { id: string; name: string } | null;
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; driverError?: { code?: string } };
  return e?.code === '23505' || e?.driverError?.code === '23505';
}

@Injectable()
export class AppointmentsService {
  private cfg: AppointmentConfig;

  constructor(
    @InjectRepository(Appointment) private appointments: Repository<Appointment>,
    @InjectRepository(CalendarEvent) private events: Repository<CalendarEvent>,
    @InjectRepository(User) private users: Repository<User>,
    private dataSource: DataSource,
    private eventsService: EventsService,
    private contacts: ContactsService,
    private audit: AuditService,
    private emitter: EventEmitter2,
    config: ConfigService,
  ) {
    this.cfg = readAppointmentConfig((k) => config.get<string>(k));
  }

  present(a: Appointment) {
    return {
      id: a.id,
      eventId: a.eventId,
      clientName: a.clientName,
      clientEmail: a.clientEmail,
      clientPhone: a.clientPhone,
      description: a.description,
      startAt: new Date(a.startAt).toISOString(),
      endAt: new Date(a.endAt).toISOString(),
      status: a.status,
      origin: a.origin,
      statusChangedAt: a.statusChangedAt ? new Date(a.statusChangedAt).toISOString() : null,
      statusChangedById: a.statusChangedById,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    };
  }

  private notifyPayload(a: Appointment, actor: AuthUser | null, eventId = a.eventId): AppointmentNotifyEvent {
    return {
      appointment: {
        id: a.id,
        eventId,
        clientName: a.clientName,
        clientEmail: a.clientEmail,
        clientPhone: a.clientPhone,
        description: a.description,
        startAt: new Date(a.startAt).toISOString(),
        endAt: new Date(a.endAt).toISOString(),
        origin: a.origin,
      },
      actor: actor ? { id: actor.id, name: actor.name } : null,
    };
  }

  /** Bloques libres de la ventana, agrupados por día local. */
  async availability(now = new Date()) {
    const { days } = await this.computeFree(now);
    return days.map((d) => ({
      date: d.date,
      slots: d.slots.map((s) => ({ start: s.start.toISOString(), end: s.end.toISOString() })),
    }));
  }

  private async computeFree(now: Date) {
    const { from, to } = windowBounds(now, this.cfg);
    const [activeUsers, events, taken] = await Promise.all([
      // Marketing no atiende citas: ni participa en ellas ni su agenda bloquea horarios
      this.users.find({ where: { isActive: true, isBot: false, role: Not('marketing') } }),
      this.events
        .createQueryBuilder('e')
        .leftJoinAndSelect('e.participants', 'p')
        // mismo patrón de solapamiento que EventsService.list()
        .where('e.start_at < :to AND (e.end_at > :from OR (e.end_at = e.start_at AND e.start_at >= :from))', { from, to })
        .getMany(),
      this.appointments
        .createQueryBuilder('a')
        .where("a.status <> 'cancelada' AND a.start_at < :to AND a.end_at > :from", { from, to })
        .getMany(),
    ]);
    const days = computeAvailability(
      now,
      this.cfg,
      activeUsers.map((u) => u.id),
      events.map((e) => ({
        startAt: new Date(e.startAt),
        endAt: new Date(e.endAt),
        allDay: e.allDay,
        participantIds: (e.participants ?? []).map((p) => p.id),
      })),
      taken,
    );
    return { days, activeUsers };
  }

  /** Reserva desde el sitio público: crea el evento del calendario y la cita en una sola transacción. */
  async createPublic(dto: CreatePublicAppointmentDto, now = new Date()) {
    const start = new Date(dto.startAt);
    // ¿es un bloque generado? (alineado, día hábil, dentro de la ventana y no hoy)
    const isSlot = generateSlots(now, this.cfg).some((d) => d.slots.some((s) => s.start.getTime() === start.getTime()));
    if (!isSlot) throw new BadRequestException('El horario no corresponde a un bloque de atención');
    // es un bloque válido, pero empieza antes de la anticipación mínima
    if (start.getTime() < earliestStart(now, this.cfg).getTime()) {
      throw new ConflictException(`Las citas se agendan con al menos ${this.cfg.minNoticeHours} horas de anticipación`);
    }
    const { days, activeUsers } = await this.computeFree(now);
    const slot = days.flatMap((d) => d.slots).find((s) => s.start.getTime() === start.getTime());
    if (!slot) throw new ConflictException('El horario ya no está disponible');

    const name = dto.name.trim();
    const email = dto.email.trim();
    const [contact] = await this.contacts.resolve([{ name, email }], null);
    const description = [`Teléfono: ${dto.phone}`, `Correo: ${email}`, dto.description.trim() ? `Caso: ${dto.description.trim()}` : '']
      .filter(Boolean)
      .join('\n');

    let saved: Appointment;
    try {
      saved = await this.dataSource.transaction(async (manager) => {
        const event = await manager.save(
          CalendarEvent,
          manager.create(CalendarEvent, {
            title: `Cita: ${name}`,
            description,
            location: '',
            startAt: slot.start,
            endAt: slot.end,
            allDay: false,
            color: 'accent',
            reminderMinutes: null,
            reminderSentAt: null,
            createdById: null,
            createdBy: null,
            participants: activeUsers.map((u) => ({ id: u.id }) as User),
            externalContacts: [contact],
          }),
        );
        return manager.save(
          Appointment,
          manager.create(Appointment, {
            eventId: event.id,
            clientName: name,
            clientEmail: email,
            clientPhone: dto.phone,
            description: dto.description.trim(),
            startAt: slot.start,
            endAt: slot.end,
            status: 'solicitada',
            origin: 'external',
          }),
        );
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('El horario ya no está disponible');
      throw err;
    }

    const presented = this.present(saved);
    await this.audit.log(null, 'appointment.create', 'appointment', saved.id, null, presented);
    const event = await this.eventsService.getOrFail(saved.eventId!);
    this.emitter.emit('event.invited', {
      event: notificationPayload(event),
      actor: { id: '', name },
      newParticipants: (event.participants ?? []).map((u) => ({ id: u.id, name: u.name, email: u.email, isActive: u.isActive })),
    });
    this.emitter.emit('appointment.requested', this.notifyPayload(saved, null));
    return { id: saved.id, status: saved.status, startAt: presented.startAt, endAt: presented.endAt };
  }

  async list(q: AppointmentQueryDto) {
    const qb = this.appointments.createQueryBuilder('a');
    if (q.status) qb.andWhere('a.status = :status', { status: q.status });
    if (q.from) qb.andWhere('a.end_at > :from', { from: new Date(q.from) });
    if (q.to) qb.andWhere('a.start_at < :to', { to: new Date(q.to) });
    qb.orderBy('a.start_at', 'ASC');
    return (await qb.getMany()).map((a) => this.present(a));
  }

  private async getOrFail(id: string): Promise<Appointment> {
    const a = await this.appointments.findOne({ where: { id } });
    if (!a) throw new NotFoundException('Cita no encontrada');
    return a;
  }

  async get(id: string) {
    return this.present(await this.getOrFail(id));
  }

  async setStatus(id: string, status: AppointmentStatus, actor: AuthUser) {
    const a = await this.getOrFail(id);
    if (!TRANSITIONS[a.status].includes(status))
      throw new BadRequestException(`No se puede pasar una cita de ${a.status} a ${status}`);
    const before = this.present(a);
    const eventId = a.eventId;

    // el evento se elimina antes de que la cita guarde su estado: así los participantes reciben el CANCEL
    if (status === 'cancelada' && eventId) {
      try {
        await this.eventsService.remove(eventId, actor, { skipPermission: true });
      } catch (err) {
        // si el evento ya no existe (se borró a mano) igual se libera el bloque
        if (!(err instanceof NotFoundException)) throw err;
      }
      a.eventId = null;
    }
    a.status = status;
    a.statusChangedAt = new Date();
    a.statusChangedById = actor.id;
    const saved = await this.appointments.save(a);
    const after = this.present(saved);
    await this.audit.log(actor, `appointment.${status === 'aceptada' ? 'accept' : 'cancel'}`, 'appointment', id, before, after);
    // el UID del .ics del cliente es el del evento, que ya no está en la cita
    this.emitter.emit(status === 'aceptada' ? 'appointment.accepted' : 'appointment.cancelled', this.notifyPayload(saved, actor, eventId));
    return after;
  }
}
