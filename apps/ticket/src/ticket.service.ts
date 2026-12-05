import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, desc, eq, inArray } from 'drizzle-orm';

import { type InboxTx } from '@app/inbox';
import { OutboxService } from '@app/outbox';
import { type ReservationCreatedSeat } from '@app/contracts';
import { reservationSnapshot, ticket } from './db/schema.js';
import { TICKETS_PAGE_SIZE } from './common/constants.js';
import { type Db, DB } from './db/db.module.js';

const ticketColumns = {
  id: ticket.id,
  reservationId: ticket.reservationId,
  eventId: ticket.eventId,
  eventSeatId: ticket.eventSeatId,
  status: ticket.status,
  issuedAt: ticket.createdAt,
};

@Injectable()
export class TicketService {
  private readonly snapshotWaitSeconds: number;

  constructor(
    private readonly outbox: OutboxService,
    private readonly config: ConfigService,
    @Inject(DB) private readonly db: Db,
  ) {
    this.snapshotWaitSeconds = Number(
      this.config.get('TICKET_SNAPSHOT_WAIT_SECONDS') ?? 60,
    );
  }

  async listTickets(userId: string, page: number = 1, reservationId?: string) {
    const offset = TICKETS_PAGE_SIZE * (page - 1);

    const conditions = and(
      eq(ticket.userId, userId),
      reservationId ? eq(ticket.reservationId, reservationId) : undefined,
    );

    const rows = await this.db
      .select(ticketColumns)
      .from(ticket)
      .where(conditions)
      .orderBy(desc(ticket.createdAt), desc(ticket.id))
      .offset(offset)
      .limit(TICKETS_PAGE_SIZE);

    const totalTickets = await this.db.$count(ticket, conditions);

    const hasMore = offset + rows.length < totalTickets;

    return { tickets: rows, hasMore };
  }

  async getTicket(userId: string, id: string) {
    const [row] = await this.db
      .select(ticketColumns)
      .from(ticket)
      .where(and(eq(ticket.id, id), eq(ticket.userId, userId)));

    if (!row) throw new NotFoundException('Ticket not found');

    return row;
  }

  async createReservationSnapshots(
    tx: InboxTx,
    input: {
      reservationId: string;
      userId: string;
      eventId: string;
      seats: ReservationCreatedSeat[];
    },
  ) {
    const values = input.seats.map((s) => ({
      reservationId: input.reservationId,
      userId: input.userId,
      eventId: input.eventId,
      eventSeatId: s.event_seat_id,
    }));
    await tx.insert(reservationSnapshot).values(values).onConflictDoNothing();
  }

  async issueTickets(
    tx: InboxTx,
    input: {
      reservationId: string;
      correlationId: string;
      occurredAt: string;
      sourceEventId: string;
    },
  ) {
    const snapshots = await tx
      .select({
        reservationId: reservationSnapshot.reservationId,
        eventId: reservationSnapshot.eventId,
        userId: reservationSnapshot.userId,
        eventSeatId: reservationSnapshot.eventSeatId,
      })
      .from(reservationSnapshot)
      .where(eq(reservationSnapshot.reservationId, input.reservationId));

    if (snapshots.length === 0) {
      const ageSeconds = (Date.now() - Date.parse(input.occurredAt)) / 1000;
      if (ageSeconds < this.snapshotWaitSeconds) {
        throw new Error(`snapshot for ${input.reservationId} not here yet`);
      }
      await this.outbox.add(tx, {
        aggregate_id: input.reservationId,
        aggregate_type: 'ticket',
        correlation_id: input.correlationId,
        event_type: 'ticket.issuance_failed',
        payload: {
          reservation_id: input.reservationId,
          source_event_id: input.sourceEventId,
          reason: 'SNAPSHOT_MISSING',
        },
      });
      return;
    }

    const seatIds = snapshots.map((s) => s.eventSeatId);

    const existing = await tx
      .select({ id: ticket.id, reservationId: ticket.reservationId })
      .from(ticket)
      .where(
        and(inArray(ticket.eventSeatId, seatIds), eq(ticket.status, 'ACTIVE')),
      );

    if (existing.some((t) => t.reservationId === input.reservationId)) {
      return;
    }
    if (existing.length > 0) {
      await this.outbox.add(tx, {
        aggregate_id: input.reservationId,
        aggregate_type: 'ticket',
        correlation_id: input.correlationId,
        event_type: 'ticket.issuance_failed',
        payload: {
          reservation_id: input.reservationId,
          source_event_id: input.sourceEventId,
          reason: 'SEAT_ALREADY_TICKETED',
        },
      });
      return;
    }

    const tickets = await tx.insert(ticket).values(snapshots).returning();

    await this.outbox.add(tx, {
      aggregate_id: input.reservationId,
      aggregate_type: 'ticket',
      correlation_id: input.correlationId,
      event_type: 'ticket.issued',
      payload: {
        reservation_id: input.reservationId,
        event_seat_ids: seatIds,
        ticket_ids: tickets.map((t) => t.id),
      },
    });
  }

  async cancelTickets(
    tx: InboxTx,
    input: {
      reservationId: string;
    },
  ) {
    await tx
      .update(ticket)
      .set({ status: 'CANCELLED' })
      .where(
        and(
          eq(ticket.reservationId, input.reservationId),
          eq(ticket.status, 'ACTIVE'),
        ),
      );
  }
}
