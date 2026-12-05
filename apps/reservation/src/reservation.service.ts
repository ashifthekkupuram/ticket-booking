import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import { OutboxService } from '@app/outbox';
import { ConfigService } from '@nestjs/config';
import { type Db, DB } from './db/db.module.js';
import { reservation, reservationSeat } from './db/schema.js';
import { EventClient } from './event.client.js';
import { uniqueViolation } from './common/unique-violation.js';
import { InboxTx } from '@app/inbox';
import { BookingFailedReason } from '@app/contracts';
import { RESERVATIONS_PAGE_SIZE } from './common/constants.js';

type ReservationStatus = (typeof reservation.$inferSelect)['status'];

type ReservationResponse = {
  id: string;
  status: string;
  expiresAt: string;
  totalAmount: number;
  currency: string;
  seats: { eventSeatId: string; price: number }[];
};

const reservationColumns = {
  id: reservation.id,
  eventId: reservation.eventId,
  status: reservation.status,
  expiresAt: reservation.expiresAt,
  createdAt: reservation.createdAt,
};

@Injectable()
export class ReservationService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly eventClient: EventClient,
    private readonly outbox: OutboxService,
    private readonly config: ConfigService,
  ) {}

  async createReservation(
    userId: string,
    idempotencyKey: string,
    correlationId: string,
    eventId: string,
    eventSeatIds: string[],
  ): Promise<{ reservation: ReservationResponse; created: boolean }> {
    const exist = await this.findExisting(userId, idempotencyKey);

    if (exist) {
      return { created: false, reservation: exist };
    }

    const currency = this.config.getOrThrow<string>('CURRENCY');
    const ttlMinutes = Number(
      this.config.getOrThrow<string>('RESERVATION_TTL_MINUTES'),
    );

    const seatPrices = await this.eventClient.getSeatPrices(eventSeatIds);

    if (seatPrices.length !== eventSeatIds.length) {
      throw new BadRequestException('Seat prices do not match the request');
    }

    if (seatPrices.some((v) => v.eventId !== eventId)) {
      throw new BadRequestException('Seats do not belong to this event');
    }

    let result: ReservationResponse;

    try {
      result = await this.db.transaction(async (tx) => {
        const [newReservation] = await tx
          .insert(reservation)
          .values({
            userId,
            eventId,
            idempotencyKey,
            expiresAt: new Date(Date.now() + ttlMinutes * 60 * 1000),
          })
          .returning();

        const newSeats = await tx
          .insert(reservationSeat)
          .values(
            seatPrices.map((v) => ({
              reservationId: newReservation.id,
              eventSeatId: v.eventSeatId,
              price: v.price,
            })),
          )
          .returning({
            eventSeatId: reservationSeat.eventSeatId,
            price: reservationSeat.price,
          });

        const totalAmount = newSeats.reduce((total, v) => total + v.price, 0);

        await this.outbox.add(tx, {
          event_type: 'reservation.created',
          correlation_id: correlationId,
          aggregate_id: newReservation.id,
          aggregate_type: 'reservation',
          payload: {
            reservation_id: newReservation.id,
            currency,
            event_id: eventId,
            expires_at: newReservation.expiresAt.toISOString(),
            total_amount: totalAmount,
            user_id: userId,
            seats: seatPrices.map((v) => ({
              event_seat_id: v.eventSeatId,
              price: v.price,
            })),
          },
        });

        return {
          id: newReservation.id,
          currency,
          status: newReservation.status,
          expiresAt: newReservation.expiresAt.toISOString(),
          seats: newSeats,
          totalAmount,
        };
      });
    } catch (error) {
      const constraint = uniqueViolation(error);

      if (constraint === 'uq_reservation_seat_active') {
        throw new ConflictException(
          'One or more seats are no longer available',
        );
      }

      if (constraint === 'uq_reservation_user_idempotency') {
        const replay = await this.findExisting(userId, idempotencyKey);
        if (replay) return { created: false, reservation: replay };
      }

      throw error;
    }

    return { created: true, reservation: result };
  }

  private async findExisting(
    userId: string,
    idempotencyKey: string,
  ): Promise<ReservationResponse | undefined> {
    const [row] = await this.db
      .select()
      .from(reservation)
      .where(
        and(
          eq(reservation.userId, userId),
          eq(reservation.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (!row) return undefined;

    const seats = await this.db
      .select({
        eventSeatId: reservationSeat.eventSeatId,
        price: reservationSeat.price,
      })
      .from(reservationSeat)
      .where(eq(reservationSeat.reservationId, row.id))
      .orderBy(reservationSeat.createdAt);

    const currency = this.config.getOrThrow<string>('CURRENCY');

    return {
      id: row.id,
      currency,
      status: row.status,
      expiresAt: row.expiresAt.toISOString(),
      seats: seats,
      totalAmount: seats.reduce((total, s) => total + s.price, 0),
    };
  }

  async closeReservation(
    tx: InboxTx,
    input: {
      reservationId: string;
      status: Exclude<ReservationStatus, 'PENDING' | 'CONFIRMED'>;
      reason: BookingFailedReason;
      correlationId: string;
    },
  ) {
    const [reservationRow] = await tx
      .update(reservation)
      .set({ status: input.status })
      .where(
        and(
          eq(reservation.id, input.reservationId),
          eq(reservation.status, 'PENDING'),
        ),
      )
      .returning({ id: reservation.id });

    if (!reservationRow) {
      return false;
    }

    const reservationSeatRows = await tx
      .update(reservationSeat)
      .set({ status: input.status })
      .where(
        and(
          eq(reservationSeat.reservationId, reservationRow.id),
          eq(reservationSeat.status, 'PENDING'),
        ),
      )
      .returning({ eventSeatId: reservationSeat.eventSeatId });

    await this.outbox.add(tx, {
      correlation_id: input.correlationId,
      event_type: 'booking.failed',
      aggregate_type: 'reservation',
      aggregate_id: input.reservationId,
      payload: {
        reason: input.reason,
        reservation_id: input.reservationId,
        event_seat_ids: reservationSeatRows.map((s) => s.eventSeatId),
      },
    });

    return true;
  }

  async failAfterTicketIssuance(
    tx: InboxTx,
    input: { reservationId: string; correlationId: string },
  ) {
    const closed = await this.closeReservation(tx, {
      reservationId: input.reservationId,
      correlationId: input.correlationId,
      status: 'FAILED',
      reason: 'TICKET_ISSUANCE_FAILED',
    });

    if (closed) return;

    const seats = await tx
      .select({ eventSeatId: reservationSeat.eventSeatId })
      .from(reservationSeat)
      .where(eq(reservationSeat.reservationId, input.reservationId));

    await this.outbox.add(tx, {
      aggregate_id: input.reservationId,
      aggregate_type: 'reservation',
      correlation_id: input.correlationId,
      event_type: 'booking.failed',
      payload: {
        reservation_id: input.reservationId,
        event_seat_ids: seats.map((s) => s.eventSeatId),
        reason: 'TICKET_ISSUANCE_FAILED',
      },
    });
  }

  async confirmReservation(
    tx: InboxTx,
    input: { reservationId: string; correlationId: string },
  ) {
    const [updated] = await tx
      .update(reservation)
      .set({ status: 'CONFIRMED' })
      .where(
        and(
          eq(reservation.id, input.reservationId),
          eq(reservation.status, 'PENDING'),
        ),
      )
      .returning({ id: reservation.id, status: reservation.status });

    if (updated) {
      await tx
        .update(reservationSeat)
        .set({ status: 'CONFIRMED' })
        .where(
          and(
            eq(reservationSeat.reservationId, input.reservationId),
            eq(reservationSeat.status, 'PENDING'),
          ),
        );
      return;
    }

    const [current] = await tx
      .select({ status: reservation.status })
      .from(reservation)
      .where(eq(reservation.id, input.reservationId));

    if (!current || current.status === 'CONFIRMED') {
      return;
    }

    const seats = await tx
      .select({ eventSeatId: reservationSeat.eventSeatId })
      .from(reservationSeat)
      .where(eq(reservationSeat.reservationId, input.reservationId));

    await this.outbox.add(tx, {
      aggregate_id: input.reservationId,
      aggregate_type: 'reservation',
      correlation_id: input.correlationId,
      event_type: 'booking.failed',
      payload: {
        reservation_id: input.reservationId,
        event_seat_ids: seats.map((s) => s.eventSeatId),
        reason: 'PAID_AFTER_EXPIRY',
      },
    });
  }

  private toResponse(
    row: {
      id: string;
      eventId: string;
      status: ReservationStatus;
      expiresAt: Date;
      createdAt: Date;
    },
    seats: { eventSeatId: string; price: number }[],
  ) {
    return {
      id: row.id,
      event_id: row.eventId,
      status: row.status,
      currency: this.config.getOrThrow<string>('CURRENCY'),
      total_amount: seats.reduce((sum, s) => sum + s.price, 0),
      expires_at: row.expiresAt.toISOString(),
      created_at: row.createdAt.toISOString(),
      seats: seats.map((s) => ({
        event_seat_id: s.eventSeatId,
        price: s.price,
      })),
    };
  }

  async listReservations(userId: string, page: number = 1) {
    const offset = RESERVATIONS_PAGE_SIZE * (page - 1);

    const conditions = eq(reservation.userId, userId);

    const rows = await this.db
      .select({
        id: reservation.id,
        eventId: reservation.eventId,
        status: reservation.status,
        expiresAt: reservation.expiresAt,
        createdAt: reservation.createdAt,
      })
      .from(reservation)
      .where(conditions)
      .orderBy(desc(reservation.createdAt), desc(reservation.id))
      .offset(offset)
      .limit(RESERVATIONS_PAGE_SIZE);

    const totalReservations = await this.db.$count(reservation, conditions);

    const hasMore = offset + rows.length < totalReservations;

    const seatRows = rows.length
      ? await this.db
          .select({
            reservationId: reservationSeat.reservationId,
            eventSeatId: reservationSeat.eventSeatId,
            price: reservationSeat.price,
          })
          .from(reservationSeat)
          .where(
            inArray(
              reservationSeat.reservationId,
              rows.map((r) => r.id),
            ),
          )
      : [];

    const seatsByReservation = new Map<string, typeof seatRows>();
    for (const seat of seatRows) {
      const list = seatsByReservation.get(seat.reservationId) ?? [];
      list.push(seat);
      seatsByReservation.set(seat.reservationId, list);
    }

    return {
      reservations: rows.map((r) =>
        this.toResponse(r, seatsByReservation.get(r.id) ?? []),
      ),
      hasMore,
    };
  }

  async getReservation(userId: string, id: string) {
    const [row] = await this.db
      .select(reservationColumns)
      .from(reservation)
      .where(and(eq(reservation.id, id), eq(reservation.userId, userId)));

    if (!row) throw new NotFoundException('Reservation not found');

    const seats = await this.db
      .select({
        eventSeatId: reservationSeat.eventSeatId,
        price: reservationSeat.price,
      })
      .from(reservationSeat)
      .where(eq(reservationSeat.reservationId, id));

    return this.toResponse(row, seats);
  }

  async cancelReservation(userId: string, id: string, correlationId: string) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ status: reservation.status })
        .from(reservation)
        .where(and(eq(reservation.id, id), eq(reservation.userId, userId)));

      if (!row) throw new NotFoundException('Reservation not found');
      if (row.status === 'CANCELLED') return;
      if (row.status !== 'PENDING') {
        throw new ConflictException(
          `Reservation is ${row.status} and cannot be cancelled`,
        );
      }

      const closed = await this.closeReservation(tx, {
        reservationId: id,
        status: 'CANCELLED',
        reason: 'CANCELLED',
        correlationId,
      });

      if (!closed)
        throw new ConflictException('Reservation changed, try again');
    });

    return this.getReservation(userId, id);
  }
}
