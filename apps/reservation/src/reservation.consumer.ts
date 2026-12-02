import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import type { AnyEnvelope } from '@app/contracts';
import { InboxService } from '@app/inbox';
import { KafkaConsumerService } from '@app/kafka';
import { OutboxService } from '@app/outbox';
import { ReservationService } from './reservation.service.js';

const GROUP_ID = 'reservation-service';

@Injectable()
export class ReservationConsumerService implements OnModuleInit {
  private readonly logger = new Logger(ReservationConsumerService.name);

  constructor(
    private readonly consumer: KafkaConsumerService,
    private readonly inbox: InboxService,
    private readonly reservationService: ReservationService,
  ) {}

  async onModuleInit() {
    await this.consumer.subscribe(
      GROUP_ID,
      ['payment.failed', 'ticket.issued', 'ticket.issuance_failed'],
      (envelope) => this.dispatch(envelope),
    );
  }

  private async dispatch(envelope: AnyEnvelope) {
    switch (envelope.event_type) {
      case 'payment.failed':
        await this.inbox.handle(envelope, async (tx, payload) => {
          await this.reservationService.closeReservation(tx, {
            reservationId: payload.reservation_id,
            status: 'FAILED',
            reason: 'PAYMENT_FAILED',
            correlationId: envelope.correlation_id,
          });
        });
        return;
      case 'ticket.issued':
        await this.inbox.handle(envelope, (tx, payload) =>
          this.reservationService.confirmReservation(tx, {
            reservationId: payload.reservation_id,
            correlationId: envelope.correlation_id,
          }),
        );
        return;
      case 'ticket.issuance_failed':
        await this.inbox.handle(envelope, (tx, payload) =>
          this.reservationService.failAfterTicketIssuance(tx, {
            reservationId: payload.reservation_id,
            correlationId: envelope.correlation_id,
          }),
        );
        return;
      default:
        this.logger.warn(`Ignoring unexpected event ${envelope.event_type}`);
    }
  }
}
