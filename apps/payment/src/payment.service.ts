import { Inject, Injectable } from '@nestjs/common';
import { eq, and, count } from 'drizzle-orm';
import { ConfigService } from '@nestjs/config';

import { OutboxService } from '@app/outbox';
import { type Db, DB } from './db/db.module.js';
import { ChargeResult } from './fake-payment.provider.js';
import { payment, paymentAttempt, refund } from './db/schema.js';
import { InboxTx } from '@app/inbox';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

@Injectable()
export class PaymentService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly outbox: OutboxService,
    private readonly config: ConfigService,
  ) {}

  async applyChargeResult(input: {
    attemptId: string;
    result: ChargeResult;
    reservationId: string;
    amount: number;
    currency: string;
    correlationId: string;
  }): Promise<void> {
    if (input.result.outcome === 'FAILED') {
      const { providerId, providerName, reason } = input.result;
      const maxAttempts = Number(
        this.config.get<string>('PAYMENT_MAX_ATTEMPTS') ?? 1,
      );

      await this.db.transaction(async (tx) => {
        const [attemptRow] = await tx
          .update(paymentAttempt)
          .set({
            status: 'FAILED',
            providerId,
            providerName,
            failedReason: reason,
          })
          .where(
            and(
              eq(paymentAttempt.id, input.attemptId),
              eq(paymentAttempt.status, 'PENDING'),
            ),
          )
          .returning({ paymentId: paymentAttempt.paymentId });

        if (!attemptRow) return;

        const [{ failedAttempts }] = await tx
          .select({ failedAttempts: count() })
          .from(paymentAttempt)
          .where(
            and(
              eq(paymentAttempt.paymentId, attemptRow.paymentId),
              eq(paymentAttempt.status, 'FAILED'),
            ),
          );

        if (failedAttempts < maxAttempts) return;

        const [paymentRow] = await tx
          .update(payment)
          .set({ status: 'FAILED' })
          .where(
            and(
              eq(payment.id, attemptRow.paymentId),
              eq(payment.status, 'PENDING'),
            ),
          )
          .returning({ id: payment.id, reservationId: payment.reservationId });

        if (!paymentRow) return;

        await this.outbox.add(tx, {
          aggregate_id: paymentRow.reservationId,
          aggregate_type: 'payment',
          event_type: 'payment.failed',
          correlation_id: input.correlationId,
          payload: {
            reservation_id: paymentRow.reservationId,
            reason: 'ATTEMPTS_EXHAUSTED',
            payment_id: paymentRow.id,
          },
        });
      });
      return;
    } else {
      await this.db.transaction(async (tx) => {
        const [attemptRow] = await tx
          .update(paymentAttempt)
          .set({
            status: 'SUCCEEDED',
            providerId: input.result.providerId,
            providerName: input.result.providerName,
          })
          .where(
            and(
              eq(paymentAttempt.id, input.attemptId),
              eq(paymentAttempt.status, 'PENDING'),
            ),
          )
          .returning({
            id: paymentAttempt.id,
            paymentId: paymentAttempt.paymentId,
          });

        if (!attemptRow) return;

        const [paymentRow] = await tx
          .update(payment)
          .set({ status: 'SUCCEEDED' })
          .where(
            and(
              eq(payment.id, attemptRow.paymentId),
              eq(payment.status, 'PENDING'),
            ),
          )
          .returning({ id: payment.id });

        if (!paymentRow) {
          const [late] = await tx
            .update(payment)
            .set({ status: 'SUCCEEDED' })
            .where(
              and(
                eq(payment.id, attemptRow.paymentId),
                eq(payment.status, 'FAILED'),
              ),
            )
            .returning({
              id: payment.id,
              amount: payment.amount,
              currency: payment.currency,
            });

          if (late) await this.createRefund(tx, late);
          return;
        }

        await this.outbox.add(tx, {
          aggregate_id: input.reservationId,
          aggregate_type: 'payment',
          event_type: 'payment.succeeded',
          correlation_id: input.correlationId,
          payload: {
            amount: input.amount,
            currency: input.currency,
            payment_id: paymentRow.id,
            reservation_id: input.reservationId,
          },
        });
      });
    }
  }

  async handleBookingFailed(tx: InboxTx, input: { reservationId: string }) {
    const [closed] = await tx
      .update(payment)
      .set({ status: 'FAILED' })
      .where(
        and(
          eq(payment.reservationId, input.reservationId),
          eq(payment.status, 'PENDING'),
        ),
      )
      .returning({ id: payment.id });

    if (closed) return;

    const [paid] = await tx
      .select({
        id: payment.id,
        amount: payment.amount,
        currency: payment.currency,
      })
      .from(payment)
      .where(
        and(
          eq(payment.reservationId, input.reservationId),
          eq(payment.status, 'SUCCEEDED'),
        ),
      );

    if (paid) await this.createRefund(tx, paid);
  }

  private async createRefund(
    tx: Pick<NodePgDatabase<any>, 'insert'>,
    input: { id: string; amount: number; currency: string },
  ) {
    await tx
      .insert(refund)
      .values({
        paymentId: input.id,
        amount: input.amount,
        currency: input.currency,
        requestedAt: new Date(),
      })
      .onConflictDoNothing();
  }
}
