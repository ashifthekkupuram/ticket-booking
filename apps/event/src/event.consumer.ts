import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';

import type { AnyEnvelope } from '@app/contracts';
import { InboxService, type InboxTx } from '@app/inbox';
import { KafkaConsumerService } from '@app/kafka';
import { eventSeat } from './db/schema.js';

type SeatStatus = (typeof eventSeat.$inferSelect)['status'];

const GROUP_ID = 'event-service';

@Injectable()
export class EventConsumerService implements OnModuleInit {
  private readonly logger = new Logger(EventConsumerService.name);

  constructor(
    private readonly consumer: KafkaConsumerService,
    private readonly inbox: InboxService,
  ) {}

  async onModuleInit() {
    await this.consumer.subscribe(
      GROUP_ID,
      ['reservation.created', 'ticket.issued', 'booking.failed'],
      (envelope) => this.dispatch(envelope),
    );
  }

  private async dispatch(envelope: AnyEnvelope) {
    switch (envelope.event_type) {
      case 'reservation.created':
        await this.inbox.handle(envelope, (tx, payload) =>
          this.transition(tx, {
            ids: payload.seats.map((seat) => seat.event_seat_id),
            from: 'AVAILABLE',
            to: 'HELD',
            reservationId: payload.reservation_id,
          }),
        );
        return;
      case 'ticket.issued':
        await this.inbox.handle(envelope, (tx, payload) =>
          this.transition(tx, {
            ids: payload.event_seat_ids,
            from: 'HELD',
            to: 'BOOKED',
            reservationId: payload.reservation_id,
          }),
        );
        return;
      case 'booking.failed':
        await this.inbox.handle(envelope, (tx, payload) =>
          this.transition(tx, {
            ids: payload.event_seat_ids,
            from: 'HELD',
            to: 'AVAILABLE',
            reservationId: payload.reservation_id,
          }),
        );
        return;
      default:
        this.logger.warn(`Ignoring unexpected event ${envelope.event_type}`);
    }
  }

  private async transition(
    tx: InboxTx,
    input: {
      ids: string[];
      from: SeatStatus;
      to: SeatStatus;
      reservationId: string;
    },
  ) {
    if (input.ids.length === 0) return;

    const holder =
      input.from === 'AVAILABLE'
        ? undefined
        : eq(eventSeat.heldByReservationId, input.reservationId);

    const updated = await tx
      .update(eventSeat)
      .set({
        status: input.to,
        updatedAt: new Date(),
        heldByReservationId:
          input.to === 'AVAILABLE' ? null : input.reservationId,
      })
      .where(
        and(
          inArray(eventSeat.id, input.ids),
          eq(eventSeat.status, input.from),
          holder,
        ),
      )
      .returning({ id: eventSeat.id });

    if (updated.length !== input.ids.length) {
      this.logger.warn(
        `Expected ${input.ids.length} seats ${input.from} -> ${input.to}, changed ${updated.length}`,
      );
    }
  }
}
