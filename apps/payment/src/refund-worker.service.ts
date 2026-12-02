import { OutboxService } from '@app/outbox';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'crypto';

import {
  FakePaymentProvider,
  type RefundResult,
} from './fake-payment.provider.js';
import { type Db, DB } from './db/db.module.js';
import { payment, refund } from './db/schema.js';

@Injectable()
export class RefundWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RefundWorkerService.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private readonly pollMs: number;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly outbox: OutboxService,
    private readonly provider: FakePaymentProvider,
    config: ConfigService,
  ) {
    this.pollMs = Number(config.get('REFUND_POLL_INTERVAL_MS') ?? 1000);
  }

  onModuleInit() {
    this.schedule(0); // do not forget this call, it was the relay's first bug
  }

  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private schedule(delayMs: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), delayMs);
  }

  private async tick() {
    let done = 0;
    try {
      done = await this.processBatch();
    } catch (error) {
      this.logger.error(
        'refund batch failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
    this.schedule(done > 0 ? 0 : this.pollMs);
  }

  private async processBatch(): Promise<number> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: refund.id,
          paymentId: refund.paymentId,
          amount: refund.amount,
          currency: refund.currency,
          reservationId: payment.reservationId,
        })
        .from(refund)
        .innerJoin(payment, eq(payment.id, refund.paymentId))
        .where(eq(refund.status, 'PENDING'))
        .orderBy(refund.requestedAt)
        .limit(10)
        .for('update', { of: refund, skipLocked: true });

      let done = 0;
      for (const row of rows) {
        let result: RefundResult;
        try {
          result = await this.provider.refund({
            idempotencyKey: row.id,
            amount: row.amount,
            currency: row.currency,
          });
        } catch (error) {
          this.logger.error(
            `refund ${row.id}: provider call failed, will retry`,
            error instanceof Error ? error.stack : String(error),
          );
          continue;
        }

        if (result.outcome === 'SUCCEEDED') {
          const now = new Date();

          await tx
            .update(refund)
            .set({ status: 'SUCCEEDED', completedAt: new Date() })
            .where(and(eq(refund.id, row.id), eq(refund.status, 'PENDING')));

          await this.outbox.add(tx, {
            aggregate_id: row.reservationId,
            aggregate_type: 'refund',
            correlation_id: randomUUID(),
            event_type: 'refund.succeeded',
            payload: {
              refund_id: row.id,
              payment_id: row.paymentId,
              reservation_id: row.reservationId,
              amount: row.amount,
              currency: row.currency,
              completed_at: now.toISOString(),
            },
          });
        } else {
          const now = new Date();

          await tx
            .update(refund)
            .set({ status: 'FAILED', failedAt: new Date() })
            .where(and(eq(refund.id, row.id), eq(refund.status, 'PENDING')));

          await this.outbox.add(tx, {
            aggregate_id: row.reservationId,
            aggregate_type: 'refund',
            correlation_id: randomUUID(),
            event_type: 'refund.failed',
            payload: {
              refund_id: row.id,
              payment_id: row.paymentId,
              reservation_id: row.reservationId,
              reason: result.reason,
              amount: row.amount,
              currency: row.currency,
              failed_at: now.toISOString(),
            },
          });
        }
        done++;
      }
      return done;
    });
  }
}
