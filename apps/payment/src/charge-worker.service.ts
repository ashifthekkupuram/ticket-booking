import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';

import { type Db, DB } from './db/db.module.js';
import { payment, paymentAttempt } from './db/schema.js';
import { FakePaymentProvider } from './fake-payment.provider.js';
import { PaymentService } from './payment.service.js';

@Injectable()
export class ChargeWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChargeWorkerService.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private readonly pollMs: number;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly provider: FakePaymentProvider,
    private readonly paymentService: PaymentService,
    config: ConfigService,
  ) {
    this.pollMs = Number(config.get('CHARGE_POLL_INTERVAL_MS') ?? 1000);
  }

  onModuleInit() {
    this.schedule(0);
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
        'charge batch failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
    this.schedule(done > 0 ? 0 : this.pollMs);
  }

  private async processBatch(): Promise<number> {
    const rows = await this.db
      .select({
        attemptId: paymentAttempt.id,
        correlationId: paymentAttempt.correlationId,
        reservationId: payment.reservationId,
        amount: payment.amount,
        currency: payment.currency,
      })
      .from(paymentAttempt)
      .innerJoin(payment, eq(payment.id, paymentAttempt.paymentId))
      .where(
        and(
          eq(paymentAttempt.status, 'PENDING'),
          eq(payment.status, 'PENDING'),
        ),
      )
      .orderBy(paymentAttempt.createdAt)
      .limit(10);

    const results = await Promise.all(rows.map((row) => this.chargeOne(row)));
    return results.filter(Boolean).length;
  }

  private async chargeOne(row: {
    attemptId: string;
    correlationId: string | null;
    reservationId: string;
    amount: number;
    currency: string;
  }): Promise<boolean> {
    try {
      const result = await this.provider.charge({
        idempotencyKey: row.attemptId,
        amount: row.amount,
        currency: row.currency,
      });
      await this.paymentService.applyChargeResult({
        attemptId: row.attemptId,
        result,
        reservationId: row.reservationId,
        amount: row.amount,
        currency: row.currency,
        correlationId: row.correlationId ?? randomUUID(),
      });
      return true;
    } catch (error) {
      this.logger.error(
        `attempt ${row.attemptId}: charge failed, will retry`,
        error instanceof Error ? error.stack : String(error),
      );
      return false; // stays PENDING, picked up on the next poll
    }
  }
}
