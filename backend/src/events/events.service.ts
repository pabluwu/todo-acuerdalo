import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { In, LessThan, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { ContactsService, presentContact } from '../contacts/contacts.service';
import { ExternalContact } from '../entities/external-contact.entity';
import { CalendarEvent } from '../entities/event.entity';
import { EventSeries } from '../entities/event-series.entity';
import { User } from '../entities/user.entity';
import { detectEventChanges, EventSnapshot, newlyAdded, rangeOverlaps, snapshotEvent } from './event-changes';
import { Change } from '../tasks/task-changes';
import { ConflictQueryDto, CreateEventDto, EventQueryDto, EventScope, MoveEventDto, UpdateEventDto } from './events.dto';
import {
  DAY_MS, dayKeyToDate, describeRule, expandRule, localDayKey, MAX_OCCURRENCES, normalizeRule, Occurrence, RecurrenceRule,
  sameRule, SeriesNotice, shiftWeekdays, withLocalDay,
} from './recurrence';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseIds(csv: string | undefined, what: string): string[] {
  if (!csv) return [];
  const ids = csv.split(',').map((s) => s.trim()).filter(Boolean);
  if (ids.some((i) => !UUID_RE.test(i))) throw new BadRequestException(`Identificadores de ${what} inválidos`);
  return [...new Set(ids)];
}

function parseRange(startAt: string, endAt: string): { start: Date; end: Date } {
  const start = new Date(startAt);
  const end = new Date(endAt);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) throw new BadRequestException('Fecha inválida');
  if (end.getTime() < start.getTime()) throw new BadRequestException('La hora de fin no puede ser anterior al inicio');
  return { start, end };
}

type Person = { id: string; name: string; email: string; isActive: boolean };
const person = (u: User): Person => ({ id: u.id, name: u.name, email: u.email, isActive: u.isActive });

export function seriesNotice(series: EventSeries, scope: SeriesNotice['scope'], recurrenceId?: Date): SeriesNotice {
  return {
    id: series.id,
    scope,
    rule: ruleOf(series),
    anchorStartAt: new Date(series.anchorStartAt).toISOString(),
    anchorEndAt: new Date(series.anchorEndAt).toISOString(),
    exdates: (series.deletedStarts ?? []).map((d) => new Date(d).toISOString()),
    ...(scope === 'occurrence' && recurrenceId ? { recurrenceId: recurrenceId.toISOString() } : {}),
  };
}

export function ruleOf(s: EventSeries): RecurrenceRule {
  return {
    freq: s.freq,
    interval: s.interval,
    byWeekday: s.freq === 'weekly' ? [...(s.byWeekday ?? [])] : null,
    until: s.until ?? null,
    count: s.count ?? null,
  };
}

/**
 * Carga útil de los eventos de dominio. Contiene solo usuarios internos:
 * los contactos externos no viajan nunca hacia las notificaciones.
 * Si el evento es parte de una serie, `series` indica cómo armar el .ics: de la serie entera
 * (`scope: 'series'`) o de esa sola ocurrencia (por defecto). `opts.series: null` fuerza un evento suelto.
 */
export function notificationPayload(e: CalendarEvent, opts: { series?: EventSeries | null; scope?: SeriesNotice['scope'] } = {}) {
  const series = opts.series !== undefined ? opts.series : e.series;
  return {
    id: e.id,
    title: e.title,
    description: e.description ?? '',
    location: e.location ?? '',
    startAt: new Date(e.startAt).toISOString(),
    endAt: new Date(e.endAt).toISOString(),
    allDay: e.allDay,
    participants: (e.participants ?? []).map(person),
    createdBy: e.createdBy ? person(e.createdBy) : null,
    ...(series ? { series: seriesNotice(series, opts.scope ?? 'occurrence', new Date(e.originalStartAt ?? e.startAt)) } : {}),
  };
}

const iso = (d: Date) => new Date(d).toISOString();
const originalOf = (e: CalendarEvent) => new Date(e.originalStartAt ?? e.startAt);

@Injectable()
export class EventsService {
  constructor(
    @InjectRepository(CalendarEvent) private events: Repository<CalendarEvent>,
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(ExternalContact) private extContacts: Repository<ExternalContact>,
    private contacts: ContactsService,
    private audit: AuditService,
    private emitter: EventEmitter2,
    @InjectRepository(EventSeries) private series: Repository<EventSeries>,
    config: ConfigService,
  ) {
    this.tz = config.get('APP_TIMEZONE', 'America/Santiago');
  }

  private readonly tz: string;

  present(e: CalendarEvent) {
    return {
      id: e.id,
      title: e.title,
      description: e.description,
      location: e.location,
      startAt: new Date(e.startAt).toISOString(),
      endAt: new Date(e.endAt).toISOString(),
      allDay: e.allDay,
      color: e.color,
      reminderMinutes: e.reminderMinutes,
      createdBy: e.createdBy ? { id: e.createdBy.id, name: e.createdBy.name } : null,
      participants: [...(e.participants ?? [])]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((u) => ({ id: u.id, name: u.name, email: u.email })),
      externalContacts: [...(e.externalContacts ?? [])]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(presentContact),
      seriesId: e.seriesId ?? null,
      recurrence: e.series ? ruleOf(e.series) : null,
      isException: e.isException ?? false,
      originalStartAt: e.originalStartAt ? iso(e.originalStartAt) : null,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
    };
  }

  /** Marketing solo ve su propio calendario y no los contactos externos; el resto de las respuestas no cambia. */
  private isMarketing(actor: AuthUser) {
    return actor.role === 'marketing';
  }

  private forActor<T extends { externalContacts: unknown[] }>(presented: T, actor: AuthUser): T {
    return this.isMarketing(actor) ? { ...presented, externalContacts: [] } : presented;
  }

  async list(q: EventQueryDto, actor: AuthUser) {
    const { start: from, end: to } = parseRange(q.from, q.to);
    const marketing = this.isMarketing(actor);
    let userIds = parseIds(q.userIds, 'usuarios');
    if (q.mine === 'true' || marketing) userIds = [actor.id];
    const contactIds = marketing ? [] : parseIds(q.contactIds, 'contactos');

    const qb = this.events
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.participants', 'p')
      .leftJoinAndSelect('e.externalContacts', 'c')
      .leftJoinAndSelect('e.createdBy', 'cb')
      .leftJoinAndSelect('e.series', 's')
      // solapamiento con el rango; los eventos de duración cero cuentan si caen dentro
      .where('e.start_at < :to AND (e.end_at > :from OR (e.end_at = e.start_at AND e.start_at >= :from))', { from, to });
    if (userIds.length) {
      qb.andWhere(
        '(e.id IN (SELECT ep.event_id FROM event_participants ep WHERE ep.user_id IN (:...uids)) OR e.created_by IN (:...uids))',
        { uids: userIds },
      );
    }
    if (contactIds.length) {
      qb.andWhere('e.id IN (SELECT ec.event_id FROM event_external_contacts ec WHERE ec.contact_id IN (:...cids))', {
        cids: contactIds,
      });
    }
    qb.orderBy('e.start_at', 'ASC').addOrderBy('e.created_at', 'ASC');
    return (await qb.getMany()).map((e) => this.forActor(this.present(e), actor));
  }

  /** Reuniones de un cliente: eventos que incluyen su contacto vinculado, las más recientes primero. */
  async listForClient(clientId: string) {
    const contact = await this.extContacts.findOne({ where: { clientId } });
    if (!contact) return { contact: null, events: [] };
    const rows = await this.events
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.participants', 'p')
      .leftJoinAndSelect('e.externalContacts', 'c')
      .leftJoinAndSelect('e.createdBy', 'cb')
      .leftJoinAndSelect('e.series', 's')
      .where('e.id IN (SELECT ec.event_id FROM event_external_contacts ec WHERE ec.contact_id = :cid)', { cid: contact.id })
      .orderBy('e.start_at', 'DESC')
      .getMany();
    return { contact: presentContact(contact), events: rows.map((e) => this.present(e)) };
  }

  async get(id: string, actor: AuthUser) {
    const event = await this.getOrFail(id);
    // mismo mensaje que si no existiera, para no revelar eventos ajenos
    if (this.isMarketing(actor) && !this.involves(event, actor.id)) throw new NotFoundException('Evento no encontrado');
    return this.forActor(this.present(event), actor);
  }

  private involves(e: Pick<CalendarEvent, 'createdById' | 'participants'>, userId: string) {
    return e.createdById === userId || (e.participants ?? []).some((p) => p.id === userId);
  }

  async getOrFail(id: string): Promise<CalendarEvent> {
    const event = await this.events.findOne({ where: { id } });
    if (!event) throw new NotFoundException('Evento no encontrado');
    return event;
  }

  /** Solo el creador o un administrador pueden modificar o eliminar un evento. */
  assertCanEdit(event: Pick<CalendarEvent, 'createdById'>, actor: AuthUser) {
    if (event.createdById !== actor.id && actor.role !== 'admin')
      throw new ForbiddenException('Solo el creador o un administrador puede modificar este evento');
  }

  private async loadParticipants(ids: string[]): Promise<User[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const users = await this.users.find({ where: { id: In(unique), isActive: true } });
    if (users.length !== unique.length) throw new BadRequestException('Algún participante no existe o no está activo');
    return users;
  }

  private tx<T>(fn: (r: { events: Repository<CalendarEvent>; series: Repository<EventSeries> }) => Promise<T>): Promise<T> {
    return this.events.manager.transaction((m) => fn({ events: m.getRepository(CalendarEvent), series: m.getRepository(EventSeries) }));
  }

  private horizon(from: Date): Date {
    const d = new Date(from);
    d.setUTCMonth(d.getUTCMonth() + 12);
    return d;
  }

  /** Días locales que la regla no debe volver a generar: ocurrencias borradas y las ya movidas (excepciones). */
  private skipDays(series: EventSeries, rows: CalendarEvent[]): Set<number> {
    const days = new Set<number>();
    for (const d of series.deletedStarts ?? []) days.add(localDayKey(new Date(d), this.tz, series.allDay));
    for (const r of rows) if (r.isException) days.add(localDayKey(originalOf(r), this.tz, series.allDay));
    return days;
  }

  private makeRows(repo: Repository<CalendarEvent>, tpl: CalendarEvent, occs: Occurrence[], series: EventSeries): CalendarEvent[] {
    return occs.map((o) =>
      repo.create({
        title: tpl.title,
        description: tpl.description ?? '',
        location: tpl.location ?? '',
        startAt: o.startAt,
        endAt: o.endAt,
        allDay: tpl.allDay,
        color: tpl.color,
        reminderMinutes: tpl.reminderMinutes ?? null,
        reminderSentAt: null,
        createdById: tpl.createdById,
        createdBy: tpl.createdById ? ({ id: tpl.createdById } as User) : null,
        participants: [...(tpl.participants ?? [])],
        externalContacts: [...(tpl.externalContacts ?? [])],
        seriesId: series.id,
        series,
        originalStartAt: o.startAt,
        isException: false,
      }),
    );
  }

  private describe(rule: RecurrenceRule | null, anchor: Date, allDay: boolean): string {
    return rule ? describeRule(rule, anchor, this.tz, allDay) : 'No se repite';
  }

  private ruleChange(from: RecurrenceRule | null, to: RecurrenceRule | null, anchorFrom: Date, anchorTo: Date, allDay: boolean, suffix = ''): Change {
    return {
      field: 'recurrence',
      label: 'Repetición',
      from: this.describe(from, anchorFrom, allDay),
      to: this.describe(to, anchorTo, allDay) + suffix,
    };
  }

  async create(dto: CreateEventDto, actor: AuthUser) {
    const { start, end } = parseRange(dto.startAt, dto.endAt);
    const participants = await this.loadParticipants(dto.participantIds ?? []);
    const externals = await this.contacts.resolve(this.isMarketing(actor) ? [] : dto.externalContacts ?? [], actor);
    const allDay = dto.allDay ?? false;
    const base = {
      title: dto.title.trim(),
      description: dto.description ?? '',
      location: dto.location?.trim() ?? '',
      startAt: start,
      endAt: end,
      allDay,
      color: dto.color ?? 'accent',
      reminderMinutes: dto.reminderMinutes ?? null,
      reminderSentAt: null,
      createdById: actor.id,
      createdBy: { id: actor.id } as User,
      participants,
      externalContacts: externals,
    };
    let firstId: string;
    let series: EventSeries | null = null;
    let occurrences = 1;
    if (dto.recurrence) {
      const rule = normalizeRule(dto.recurrence, start, this.tz, allDay);
      const created = await this.tx(async (r) => {
        const horizon = this.horizon(new Date(Math.max(Date.now(), start.getTime())));
        const occs = expandRule(rule, { startAt: start, endAt: end }, { tz: this.tz, allDay, limit: horizon });
        const sr = await r.series.save(
          r.series.create({
            freq: rule.freq, interval: rule.interval, byWeekday: rule.byWeekday ?? null, until: rule.until ?? null, count: rule.count ?? null,
            allDay, anchorStartAt: start, anchorEndAt: end, deletedStarts: [],
            generatedUntil: occs.length >= MAX_OCCURRENCES ? occs[occs.length - 1].startAt : horizon,
            createdById: actor.id,
          }),
        );
        const rows = await r.events.save(this.makeRows(r.events, r.events.create(base), occs, sr));
        return { sr, rows };
      });
      series = created.sr;
      occurrences = created.rows.length;
      firstId = created.rows[0].id;
    } else {
      firstId = (await this.events.save(this.events.create({ ...base, seriesId: null, originalStartAt: null, isException: false }))).id;
    }
    const event = await this.getOrFail(firstId);
    const presented = this.present(event);
    await this.audit.log(actor, 'event.create', 'event', event.id, null, series ? { ...presented, seriesOccurrences: occurrences } : presented);
    if (participants.length > 0) {
      this.emitter.emit('event.invited', {
        event: notificationPayload(event, series ? { series, scope: 'series' } : {}),
        actor: { id: actor.id, name: actor.name },
        newParticipants: participants.map(person),
      });
    }
    return this.forActor(presented, actor);
  }

  /**
   * `scope` solo importa en eventos de una serie: `this` (solo esta), `following` (esta y las siguientes)
   * o `all` (toda la serie). En un evento suelto se ignora.
   */
  async update(id: string, dto: UpdateEventDto, actor: AuthUser, scope: EventScope = 'this') {
    // Marketing no ve los contactos externos: ignorarlos antes de cualquier rama evita borrar los existentes
    const safe = this.isMarketing(actor) ? { ...dto, externalContacts: undefined } : dto;
    return this.forActor(await this.updateEvent(id, safe, actor, scope), actor);
  }

  private async updateEvent(id: string, dto: UpdateEventDto, actor: AuthUser, scope: EventScope) {
    const event = await this.getOrFail(id);
    this.assertCanEdit(event, actor);
    // un evento suelto que recibe una regla se convierte en la primera reunión de una serie (scope no aplica)
    if (!event.seriesId && dto.recurrence) return this.convertToSeries(event, dto, actor);
    if (!event.seriesId || !event.series || scope === 'this') return this.apply(event, dto, actor, 'event.update');
    // dejar de repetir toda la serie equivale a cortarla desde esta ocurrencia
    let effective: EventScope = scope === 'all' && dto.recurrence === null ? 'following' : scope;
    if (effective === 'following' && dto.recurrence !== null && (await this.isFirstOccurrence(event))) effective = 'all';
    return effective === 'all' ? this.updateAll(event, dto, actor) : this.updateFollowing(event, dto, actor);
  }

  /** Arrastrar en el calendario: siempre afecta solo a esa reunión. */
  async move(id: string, dto: MoveEventDto, actor: AuthUser) {
    const event = await this.getOrFail(id);
    this.assertCanEdit(event, actor);
    return this.forActor(await this.apply(event, { startAt: dto.startAt, endAt: dto.endAt, allDay: dto.allDay }, actor, 'event.move'), actor);
  }

  private async isFirstOccurrence(event: CalendarEvent): Promise<boolean> {
    const rows = await this.events.find({ where: { seriesId: event.seriesId! } });
    const o = originalOf(event).getTime();
    return rows.every((r) => r.id === event.id || originalOf(r).getTime() >= o);
  }

  private async apply(event: CalendarEvent, dto: UpdateEventDto, actor: AuthUser, action: 'event.update' | 'event.move') {
    const before: EventSnapshot = snapshotEvent(event);
    const beforePresented = this.present(event);

    const { start, end } = parseRange(dto.startAt ?? event.startAt.toISOString(), dto.endAt ?? event.endAt.toISOString());
    const startChanged = start.getTime() !== new Date(event.startAt).getTime();
    event.startAt = start;
    event.endAt = end;
    if (dto.title !== undefined) event.title = dto.title.trim();
    if (dto.description !== undefined) event.description = dto.description;
    if (dto.location !== undefined) event.location = dto.location.trim();
    if (dto.allDay !== undefined) event.allDay = dto.allDay;
    if (dto.color !== undefined) event.color = dto.color;
    let reminderChanged = false;
    if (dto.reminderMinutes !== undefined && dto.reminderMinutes !== event.reminderMinutes) {
      event.reminderMinutes = dto.reminderMinutes;
      reminderChanged = true;
    }
    // mover el inicio o cambiar el recordatorio lo vuelve a armar
    if (startChanged || reminderChanged) event.reminderSentAt = null;
    if (dto.participantIds !== undefined) event.participants = await this.loadParticipants(dto.participantIds);
    if (dto.externalContacts !== undefined) event.externalContacts = await this.contacts.resolve(dto.externalContacts, actor);
    // editar una sola ocurrencia la separa de la regla
    if (event.seriesId) event.isException = true;

    await this.events.save(event);
    const updated = await this.getOrFail(event.id);
    const changes = detectEventChanges(before, snapshotEvent(updated), 'UTC');
    const added = newlyAdded(before, updated.participants);
    const presented = this.present(updated);
    await this.audit.log(actor, action, 'event', event.id, beforePresented, presented);

    const a = { id: actor.id, name: actor.name };
    if (added.length > 0) {
      this.emitter.emit('event.invited', { event: notificationPayload(updated), actor: a, newParticipants: added.map(person) });
    }
    if (changes.length > 0) {
      this.emitter.emit('event.changed', {
        event: notificationPayload(updated),
        before,
        actor: a,
        excludeUserIds: added.map((u) => u.id),
      });
    }
    return presented;
  }

  /** Copia de la ocurrencia con los cambios del DTO aplicados (sin tocar la original). */
  private merged(
    event: CalendarEvent, dto: UpdateEventDto, range: { start: Date; end: Date }, participants?: User[], externals?: ExternalContact[],
  ): CalendarEvent {
    return {
      ...event,
      startAt: range.start,
      endAt: range.end,
      title: dto.title !== undefined ? dto.title.trim() : event.title,
      description: dto.description !== undefined ? dto.description : event.description,
      location: dto.location !== undefined ? dto.location.trim() : event.location,
      allDay: dto.allDay ?? event.allDay,
      color: dto.color ?? event.color,
      reminderMinutes: dto.reminderMinutes !== undefined ? dto.reminderMinutes : event.reminderMinutes,
      participants: participants ?? event.participants,
      externalContacts: externals ?? event.externalContacts,
    } as CalendarEvent;
  }

  /** Campos que no son de horario, a una ocurrencia existente. */
  private applyFields(row: CalendarEvent, dto: UpdateEventDto, participants?: User[], externals?: ExternalContact[]) {
    if (dto.title !== undefined) row.title = dto.title.trim();
    if (dto.description !== undefined) row.description = dto.description;
    if (dto.location !== undefined) row.location = dto.location.trim();
    if (dto.color !== undefined) row.color = dto.color;
    if (dto.reminderMinutes !== undefined && dto.reminderMinutes !== row.reminderMinutes) {
      row.reminderMinutes = dto.reminderMinutes;
      row.reminderSentAt = null;
    }
    if (participants) row.participants = [...participants];
    if (externals) row.externalContacts = [...externals];
  }

  /** Evento suelto + regla: queda como ocurrencia 0 de una serie nueva y se generan las demás. */
  private async convertToSeries(event: CalendarEvent, dto: UpdateEventDto, actor: AuthUser) {
    const now = new Date();
    const before = snapshotEvent(event);
    const beforePresented = this.present(event);
    const oldPayload = notificationPayload(event, { series: null }); // con la invitación suelta que ya tenían
    const range = parseRange(dto.startAt ?? iso(event.startAt), dto.endAt ?? iso(event.endAt));
    const allDay = dto.allDay ?? event.allDay;
    const participants = dto.participantIds !== undefined ? await this.loadParticipants(dto.participantIds) : undefined;
    const externals = dto.externalContacts !== undefined ? await this.contacts.resolve(dto.externalContacts, actor) : undefined;
    const merged = this.merged(event, dto, range, participants, externals);
    const rule = normalizeRule(dto.recurrence!, range.start, this.tz, allDay);

    const result = await this.tx(async (r) => {
      const horizon = this.horizon(new Date(Math.max(now.getTime(), range.start.getTime())));
      const occs = expandRule(rule, { startAt: range.start, endAt: range.end }, { tz: this.tz, allDay, limit: horizon, after: range.start });
      const sr = await r.series.save(
        r.series.create({
          freq: rule.freq, interval: rule.interval, byWeekday: rule.byWeekday ?? null, until: rule.until ?? null, count: rule.count ?? null,
          allDay, anchorStartAt: range.start, anchorEndAt: range.end, deletedStarts: [],
          generatedUntil: occs.length >= MAX_OCCURRENCES ? occs[occs.length - 1].startAt : horizon, createdById: actor.id,
        }),
      );
      this.applyFields(event, dto, participants, externals);
      if (range.start.getTime() !== new Date(event.startAt).getTime()) event.reminderSentAt = null;
      event.startAt = range.start;
      event.endAt = range.end;
      event.allDay = allDay;
      event.seriesId = sr.id;
      event.series = sr;
      event.originalStartAt = range.start;
      event.isException = false;
      await r.events.save(event);
      const created = await r.events.save(this.makeRows(r.events, merged, occs, sr));
      return { sr, created };
    });

    const updated = await this.getOrFail(event.id);
    const presented = this.present(updated);
    await this.audit.log(actor, 'event.update', 'event', event.id, beforePresented, { ...presented, seriesOccurrences: result.created.length + 1 });

    const a = { id: actor.id, name: actor.name };
    const added = participants ? newlyAdded(before, participants) : [];
    // 1) se retira la invitación suelta (UID `${id}@dominio`) para que no quede duplicada junto a la serie
    this.emitter.emit('event.cancelled', { event: oldPayload, actor: a, replacedBySeries: true });
    // 2) una sola invitación de la serie por persona
    const payload = notificationPayload(updated, { series: result.sr, scope: 'series' });
    if (added.length > 0) this.emitter.emit('event.invited', { event: payload, actor: a, newParticipants: added.map(person) });
    this.emitter.emit('event.changed', {
      event: payload,
      before,
      actor: a,
      excludeUserIds: added.map((u) => u.id),
      extraChanges: [this.ruleChange(null, rule, range.start, range.start, allDay)],
    });
    return presented;
  }

  /** `all`: campos a todas las ocurrencias sin excepción; horario o regla regeneran solo las futuras sin excepción. */
  private async updateAll(event: CalendarEvent, dto: UpdateEventDto, actor: AuthUser) {
    const series = event.series!;
    const now = new Date();
    const before = snapshotEvent(event);
    const beforePresented = this.present(event);
    const range = parseRange(dto.startAt ?? iso(event.startAt), dto.endAt ?? iso(event.endAt));
    const allDay = dto.allDay ?? event.allDay;
    const participants = dto.participantIds !== undefined ? await this.loadParticipants(dto.participantIds) : undefined;
    const externals = dto.externalContacts !== undefined ? await this.contacts.resolve(dto.externalContacts, actor) : undefined;
    const merged = this.merged(event, dto, range, participants, externals);

    const oldRule = ruleOf(series);
    const oldAnchor = new Date(series.anchorStartAt);
    const timeChanged =
      range.start.getTime() !== new Date(event.startAt).getTime() ||
      range.end.getTime() !== new Date(event.endAt).getTime() ||
      allDay !== event.allDay;
    // la hora del día y la duración pasan a toda la serie; si se cambió de día, se corre el ancla esa misma cantidad de días
    const dayDelta = Math.round((localDayKey(range.start, this.tz, allDay) - localDayKey(new Date(event.startAt), this.tz, event.allDay)) / DAY_MS);
    let anchorStart = oldAnchor;
    let anchorEnd = new Date(series.anchorEndAt);
    if (timeChanged) {
      anchorStart = withLocalDay(localDayKey(oldAnchor, this.tz, series.allDay) + dayDelta * DAY_MS, range.start, this.tz, allDay);
      anchorEnd = new Date(anchorStart.getTime() + (range.end.getTime() - range.start.getTime()));
    }
    const newRule = dto.recurrence ? normalizeRule(dto.recurrence, anchorStart, this.tz, allDay) : shiftWeekdays(oldRule, timeChanged ? dayDelta : 0);
    const ruleChanged = !sameRule(newRule, oldRule);
    const regenerate = timeChanged || ruleChanged;

    const result = await this.tx(async (r) => {
      const rows = await r.events.find({ where: { seriesId: series.id }, order: { startAt: 'ASC' } });
      const toDelete = regenerate ? rows.filter((x) => !x.isException && new Date(x.startAt).getTime() >= now.getTime()) : [];
      const deleted = new Set(toDelete.map((x) => x.id));
      // una excepción solo recibe los cambios si es justo la que se está editando
      const toUpdate = rows.filter((x) => !deleted.has(x.id) && (!x.isException || x.id === event.id));
      for (const row of toUpdate) this.applyFields(row, dto, participants, externals);
      if (toUpdate.length > 0) await r.events.save(toUpdate);
      if (toDelete.length > 0) await r.events.delete(toDelete.map((x) => x.id));

      let created: CalendarEvent[] = [];
      let generatedUntil = new Date(series.generatedUntil);
      if (regenerate) {
        const horizon = this.horizon(new Date(Math.max(now.getTime(), anchorStart.getTime())));
        const remaining = rows.filter((x) => !deleted.has(x.id));
        const occs = expandRule(newRule, { startAt: anchorStart, endAt: anchorEnd }, {
          tz: this.tz, allDay, limit: horizon, after: new Date(now.getTime() - 1), skipDays: this.skipDays(series, remaining),
        });
        created = await r.events.save(this.makeRows(r.events, merged, occs, series));
        generatedUntil = occs.length >= MAX_OCCURRENCES ? occs[occs.length - 1].startAt : horizon;
      }
      Object.assign(series, {
        freq: newRule.freq, interval: newRule.interval, byWeekday: newRule.byWeekday ?? null, until: newRule.until ?? null,
        count: newRule.count ?? null, allDay, anchorStartAt: anchorStart, anchorEndAt: anchorEnd, generatedUntil,
      });
      await r.series.save(series);
      return { created, deleted: toDelete.length, clickedDeleted: deleted.has(event.id) };
    });

    // la ocurrencia que se devuelve: la que quedó más cerca del nuevo horario de la editada
    let keepId: string | null = result.clickedDeleted ? null : event.id;
    if (result.clickedDeleted && result.created.length > 0) {
      keepId = result.created.reduce((best, x) =>
        Math.abs(new Date(x.startAt).getTime() - range.start.getTime()) < Math.abs(new Date(best.startAt).getTime() - range.start.getTime()) ? x : best,
      ).id;
    }
    const updated = keepId ? await this.getOrFail(keepId) : null;
    const presented = updated ? this.present(updated) : beforePresented;
    await this.audit.log(actor, 'event.update_series', 'event_series', series.id, beforePresented, {
      ...presented, scope: 'all', occurrencesCreated: result.created.length, occurrencesDeleted: result.deleted,
    });

    const added = participants ? newlyAdded(before, participants) : [];
    const extra = ruleChanged ? [this.ruleChange(oldRule, newRule, oldAnchor, anchorStart, allDay)] : [];
    const changes = detectEventChanges(before, snapshotEvent(merged), 'UTC');
    const payload = notificationPayload({ ...merged, id: keepId ?? event.id } as CalendarEvent, { series, scope: 'series' });
    const a = { id: actor.id, name: actor.name };
    if (added.length > 0) this.emitter.emit('event.invited', { event: payload, actor: a, newParticipants: added.map(person) });
    if (changes.length + extra.length > 0) {
      this.emitter.emit('event.changed', { event: payload, before, actor: a, excludeUserIds: added.map((u) => u.id), extraChanges: extra });
    }
    return presented;
  }

  /** `following`: la serie original termina el día anterior y esta ocurrencia inicia una serie nueva con los cambios. */
  private async updateFollowing(event: CalendarEvent, dto: UpdateEventDto, actor: AuthUser) {
    const old = event.series!;
    const now = new Date();
    const before = snapshotEvent(event);
    const beforePresented = this.present(event);
    const split = originalOf(event);
    const range = parseRange(dto.startAt ?? iso(event.startAt), dto.endAt ?? iso(event.endAt));
    const allDay = dto.allDay ?? event.allDay;
    const participants = dto.participantIds !== undefined ? await this.loadParticipants(dto.participantIds) : undefined;
    const externals = dto.externalContacts !== undefined ? await this.contacts.resolve(dto.externalContacts, actor) : undefined;
    const merged = this.merged(event, dto, range, participants, externals);

    const oldRule = ruleOf(old);
    const oldAnchor = new Date(old.anchorStartAt);
    const splitKey = localDayKey(split, this.tz, old.allDay);
    const prevDay = dayKeyToDate(splitKey - DAY_MS);
    const dayDelta = Math.round((localDayKey(range.start, this.tz, allDay) - localDayKey(new Date(event.startAt), this.tz, event.allDay)) / DAY_MS);
    let newRule: RecurrenceRule | null;
    if (dto.recurrence === null) newRule = null;
    else if (dto.recurrence) newRule = normalizeRule(dto.recurrence, range.start, this.tz, allDay);
    else {
      newRule = shiftWeekdays(oldRule, dayDelta);
      if (oldRule.count) {
        // las repeticiones que ya cumplió la serie original no se vuelven a contar
        const done = expandRule({ ...oldRule, until: prevDay, count: null }, { startAt: oldAnchor, endAt: new Date(old.anchorEndAt) }, {
          tz: this.tz, allDay: old.allDay, limit: split,
        }).length;
        newRule = { ...newRule, count: Math.max(1, oldRule.count - done) };
      }
    }

    const result = await this.tx(async (r) => {
      const rows = await r.events.find({ where: { seriesId: old.id }, order: { startAt: 'ASC' } });
      const keep = rows.filter((x) => originalOf(x).getTime() < split.getTime());
      const dropIds = rows.filter((x) => originalOf(x).getTime() >= split.getTime() && x.id !== event.id).map((x) => x.id);
      if (dropIds.length > 0) await r.events.delete(dropIds);
      const tombstones = old.deletedStarts ?? [];
      const carried = tombstones.filter((d) => localDayKey(new Date(d), this.tz, old.allDay) >= splitKey);
      Object.assign(old, { until: prevDay, count: null, deletedStarts: tombstones.filter((d) => localDayKey(new Date(d), this.tz, old.allDay) < splitKey) });
      await r.series.save(old);

      // la ocurrencia editada pasa a la serie nueva (o queda suelta) con sus cambios
      const clicked = event;
      this.applyFields(clicked, dto, participants, externals);
      if (range.start.getTime() !== new Date(clicked.startAt).getTime()) clicked.reminderSentAt = null;
      clicked.startAt = range.start;
      clicked.endAt = range.end;
      clicked.allDay = allDay;
      clicked.isException = false;
      let newSeries: EventSeries | null = null;
      let created: CalendarEvent[] = [];
      if (newRule) {
        const horizon = this.horizon(new Date(Math.max(now.getTime(), range.start.getTime())));
        const occs = expandRule(newRule, { startAt: range.start, endAt: range.end }, {
          tz: this.tz, allDay, limit: horizon, after: range.start,
          skipDays: new Set(carried.map((d) => localDayKey(new Date(d), this.tz, allDay))),
        });
        newSeries = await r.series.save(
          r.series.create({
            freq: newRule.freq, interval: newRule.interval, byWeekday: newRule.byWeekday ?? null, until: newRule.until ?? null,
            count: newRule.count ?? null, allDay, anchorStartAt: range.start, anchorEndAt: range.end, deletedStarts: carried,
            generatedUntil: occs.length >= MAX_OCCURRENCES ? occs[occs.length - 1].startAt : horizon, createdById: actor.id,
          }),
        );
        clicked.seriesId = newSeries.id;
        clicked.series = newSeries;
        clicked.originalStartAt = range.start;
        created = await r.events.save(this.makeRows(r.events, merged, occs, newSeries));
      } else {
        clicked.seriesId = null;
        clicked.series = null;
        clicked.originalStartAt = null;
      }
      await r.events.save(clicked);
      if (keep.length === 0) await r.series.delete(old.id);
      return { keep, newSeries, created, dropped: dropIds.length };
    });

    const updated = await this.getOrFail(event.id);
    const presented = this.present(updated);
    await this.audit.log(actor, 'event.update_series', 'event_series', old.id, beforePresented, {
      ...presented, scope: 'following', occurrencesCreated: result.created.length, occurrencesDeleted: result.dropped,
    });

    const a = { id: actor.id, name: actor.name };
    const added = participants ? newlyAdded(before, updated.participants) : [];
    // 1) la serie original, con su nuevo UNTIL
    if (result.keep.length > 0) {
      const last = result.keep[result.keep.length - 1];
      this.emitter.emit('event.changed', {
        event: notificationPayload(last, { series: old, scope: 'series' }),
        before: snapshotEvent(last),
        actor: a,
        extraChanges: [this.ruleChange(oldRule, ruleOf(old), oldAnchor, oldAnchor, old.allDay)],
      });
    }
    // 2) la serie nueva (o el evento suelto), con los cambios
    const eventPayload = notificationPayload(updated, result.newSeries ? { series: result.newSeries, scope: 'series' } : { series: null });
    if (added.length > 0) this.emitter.emit('event.invited', { event: eventPayload, actor: a, newParticipants: added.map(person) });
    this.emitter.emit('event.changed', {
      event: eventPayload,
      before,
      actor: a,
      excludeUserIds: added.map((u) => u.id),
      extraChanges: [this.ruleChange(oldRule, newRule, oldAnchor, range.start, allDay, newRule ? ' (desde esta reunión)' : '')],
    });
    return presented;
  }

  /**
   * `skipPermission`: para flujos internos (p. ej. cancelar una cita) cuyo evento no tiene creador.
   * `scope` solo importa en eventos de una serie (por defecto `this`).
   */
  async remove(id: string, actor: AuthUser, opts: { skipPermission?: boolean; scope?: EventScope } = {}) {
    const event = await this.getOrFail(id);
    if (!opts.skipPermission) this.assertCanEdit(event, actor);
    const scope = opts.scope ?? 'this';
    if (event.seriesId && event.series && scope !== 'this') {
      if (scope === 'following' && !(await this.isFirstOccurrence(event))) return this.removeFollowing(event, actor);
      return this.removeAll(event, actor);
    }
    const before = this.present(event);
    const payload = notificationPayload(event);
    if (event.series) {
      // la ocurrencia borrada no debe reaparecer al regenerar la serie y va como EXDATE en el .ics
      event.series.deletedStarts = [...(event.series.deletedStarts ?? []), originalOf(event)];
      await this.series.save(event.series);
    }
    await this.events.delete(id);
    await this.audit.log(actor, 'event.delete', 'event', id, before, null);
    this.emitter.emit('event.cancelled', { event: payload, actor: { id: actor.id, name: actor.name } });
    return { ok: true };
  }

  private async removeAll(event: CalendarEvent, actor: AuthUser) {
    const series = event.series!;
    const before = this.present(event);
    const payload = notificationPayload(event, { scope: 'series' });
    const count = await this.tx(async (r) => {
      const rows = await r.events.find({ where: { seriesId: series.id } });
      if (rows.length > 0) await r.events.delete(rows.map((x) => x.id));
      await r.series.delete(series.id);
      return rows.length;
    });
    await this.audit.log(actor, 'event.delete_series', 'event_series', series.id, before, { scope: 'all', occurrencesDeleted: count });
    this.emitter.emit('event.cancelled', { event: payload, actor: { id: actor.id, name: actor.name } });
    return { ok: true };
  }

  private async removeFollowing(event: CalendarEvent, actor: AuthUser) {
    const series = event.series!;
    const before = this.present(event);
    const split = originalOf(event);
    const oldRule = ruleOf(series);
    const splitKey = localDayKey(split, this.tz, series.allDay);
    const result = await this.tx(async (r) => {
      const rows = await r.events.find({ where: { seriesId: series.id }, order: { startAt: 'ASC' } });
      const drop = rows.filter((x) => originalOf(x).getTime() >= split.getTime());
      if (drop.length > 0) await r.events.delete(drop.map((x) => x.id));
      const tombstones = series.deletedStarts ?? [];
      Object.assign(series, {
        until: dayKeyToDate(splitKey - DAY_MS), count: null,
        deletedStarts: tombstones.filter((d) => localDayKey(new Date(d), this.tz, series.allDay) < splitKey),
      });
      await r.series.save(series);
      return { last: rows.filter((x) => originalOf(x).getTime() < split.getTime()).pop() ?? null, dropped: drop.length };
    });
    await this.audit.log(actor, 'event.delete_series', 'event_series', series.id, before, { scope: 'following', occurrencesDeleted: result.dropped });
    if (result.last) {
      // a quienes ya tienen la serie se les actualiza el UNTIL
      const anchor = new Date(series.anchorStartAt);
      this.emitter.emit('event.changed', {
        event: notificationPayload(result.last, { series, scope: 'series' }),
        before: snapshotEvent(result.last),
        actor: { id: actor.id, name: actor.name },
        extraChanges: [this.ruleChange(oldRule, ruleOf(series), anchor, anchor, series.allDay)],
      });
    }
    return { ok: true };
  }

  /**
   * Cron diario: completa las series que se acercan al final de lo generado, hasta 12 meses adelante.
   * No envía correos (las ocurrencias nuevas ya estaban anunciadas con la serie).
   */
  async extendSeries(now = new Date()) {
    const limit = new Date(now);
    limit.setUTCMonth(limit.getUTCMonth() + 11);
    const due = await this.series.find({ where: { generatedUntil: LessThan(limit) } });
    const horizon = this.horizon(now);
    let created = 0;
    for (const series of due) {
      const rows = await this.events.find({ where: { seriesId: series.id }, order: { startAt: 'ASC' } });
      // plantilla: la última ocurrencia sin excepción (o, si no hay, la última)
      const tpl = [...rows].reverse().find((x) => !x.isException) ?? rows[rows.length - 1];
      if (!tpl) continue;
      const occs = expandRule(ruleOf(series), { startAt: new Date(series.anchorStartAt), endAt: new Date(series.anchorEndAt) }, {
        tz: this.tz, allDay: series.allDay, limit: horizon, after: new Date(series.generatedUntil), skipDays: this.skipDays(series, rows),
      });
      await this.tx(async (r) => {
        if (occs.length > 0) await r.events.save(this.makeRows(r.events, tpl, occs, series));
        series.generatedUntil = occs.length >= MAX_OCCURRENCES ? occs[occs.length - 1].startAt : horizon;
        await r.series.save(series);
      });
      created += occs.length;
    }
    return { series: due.length, created };
  }

  /** Eventos que se solapan con el horario dado, por usuario (participante). */
  async conflicts(q: ConflictQueryDto, actor: AuthUser) {
    const { start, end } = parseRange(q.startAt, q.endAt);
    const userIds = parseIds(q.userIds, 'usuarios');
    const result: Record<string, { id: string; title: string; startAt: string; endAt: string }[]> = {};
    if (userIds.length === 0) return result;
    const qb = this.events
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.participants', 'p')
      .where('e.start_at < :end AND e.end_at > :start', { start, end })
      .andWhere('e.id IN (SELECT ep.event_id FROM event_participants ep WHERE ep.user_id IN (:...uids))', { uids: userIds });
    if (q.excludeId) qb.andWhere('e.id <> :ex', { ex: q.excludeId });
    for (const e of await qb.getMany()) {
      if (!rangeOverlaps(new Date(e.startAt), new Date(e.endAt), start, end)) continue;
      // Marketing no debe leer los títulos de eventos en los que no participa
      const hide = this.isMarketing(actor) && !this.involves(e, actor.id);
      for (const p of e.participants) {
        if (!userIds.includes(p.id)) continue;
        (result[p.id] ??= []).push({
          id: e.id,
          title: hide ? 'Ocupado' : e.title,
          startAt: new Date(e.startAt).toISOString(),
          endAt: new Date(e.endAt).toISOString(),
        });
      }
    }
    return result;
  }
}
