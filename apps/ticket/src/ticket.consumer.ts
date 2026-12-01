import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InboxService } from '@app/inbox';
import { KafkaConsumerService } from '@app/kafka';
import type { AnyEnvelope } from '@app/contracts';
import { TicketService } from './ticket.service.js';

const GROUP_ID = 'ticket-service';

@Injectable()
export class TicketConsumerService implements OnModuleInit {
  private readonly logger = new Logger(TicketConsumerService.name);

  constructor(
    private readonly consumer: KafkaConsumerService,
    private readonly inbox: InboxService,
    private readonly ticketService: TicketService,
  ) {}

  async onModuleInit() {
    await this.consumer.subscribe(
      GROUP_ID,
      ['reservation.created', 'payment.succeeded', 'booking.failed'],
      (envelope) => this.dispatch(envelope),
    );
  }

  private async dispatch(envelope: AnyEnvelope) {
    switch (envelope.event_type) {
      case 'reservation.created':
        await this.inbox.handle(envelope, async (tx, payload) => {
          await this.ticketService.createReservationSnapshots(tx, {
            reservationId: payload.reservation_id,
            userId: payload.user_id,
            eventId: payload.event_id,
            seats: payload.seats,
          });
        });
        return;
      case 'payment.succeeded':
        await this.inbox.handle(envelope, async (tx, payload) => {
          await this.ticketService.issueTickets(tx, {
            reservationId: payload.reservation_id,
            correlationId: envelope.correlation_id,
            occurredAt: envelope.created_at,
            sourceEventId: envelope.event_id,
          });
        });
        return;
      case 'booking.failed':
        await this.inbox.handle(envelope, async (tx, payload) => {
          await this.ticketService.cancelTickets(tx, {
            reservationId: payload.reservation_id,
          });
        });
        return;
      default:
        this.logger.warn(`Ignoring unexpected event ${envelope.event_type}`);
    }
  }
}
