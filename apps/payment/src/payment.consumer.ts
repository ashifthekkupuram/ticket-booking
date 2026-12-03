import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { InboxService, type InboxTx } from '@app/inbox';
import { KafkaConsumerService } from '@app/kafka';
import {
  type ReservationCreatedPayload,
  type AnyEnvelope,
} from '@app/contracts';
import { payment, paymentAttempt } from './db/schema.js';
import { PaymentService } from './payment.service.js';

const GROUP_ID = 'payment-service';

@Injectable()
export class PaymentConsumerService implements OnModuleInit {
  private readonly logger = new Logger(PaymentConsumerService.name);

  constructor(
    private readonly consumer: KafkaConsumerService,
    private readonly inbox: InboxService,
    private readonly paymentService: PaymentService,
  ) {}

  async onModuleInit() {
    await this.consumer.subscribe(
      GROUP_ID,
      ['reservation.created', 'booking.failed'],
      (envelope) => this.dispatch(envelope),
    );
  }

  private async dispatch(envelope: AnyEnvelope) {
    switch (envelope.event_type) {
      case 'reservation.created': {
        await this.inbox.handle(envelope, async (tx, payload) => {
          await this.createPayment(tx, payload, envelope.correlation_id);
        });
        return;
      }
      case 'booking.failed':
        await this.inbox.handle(envelope, async (tx: InboxTx, payload) =>
          this.paymentService.handleBookingFailed(tx, {
            reservationId: payload.reservation_id,
          }),
        );
        return;
      default:
        this.logger.warn(`Ignoring unexpected event ${envelope.event_type}`);
    }
  }

  private async createPayment(
    tx: InboxTx,
    payload: ReservationCreatedPayload,
    correlationId: string,
  ): Promise<string | undefined> {
    const expiryTime = Date.parse(payload.expires_at);

    if (expiryTime < Date.now()) {
      this.logger.warn(
        `Reservation ${payload.reservation_id} already expired, skipping`,
      );
      return;
    }

    const [row] = await tx
      .insert(payment)
      .values({
        amount: payload.total_amount,
        currency: payload.currency,
        reservationId: payload.reservation_id,
      })
      .onConflictDoNothing()
      .returning({ id: payment.id });

    if (!row) {
      return;
    }

    await tx
      .insert(paymentAttempt)
      .values({ paymentId: row.id, correlationId });
  }
}
