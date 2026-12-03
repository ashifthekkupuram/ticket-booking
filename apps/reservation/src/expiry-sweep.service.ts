import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, lt, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';

import { type Db, DB } from './db/db.module.js';
import { reservation } from './db/schema.js';
import { ReservationService } from './reservation.service.js';

@Injectable()
export class ExpirySweepService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExpirySweepService.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private readonly pollMs: number;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly reservationService: ReservationService,
    config: ConfigService,
  ) {
    this.pollMs = Number(config.get('RESERVATION_SWEEP_INTERVAL_MS') ?? 5000);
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
        'expiry sweep failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
    this.schedule(done > 0 ? 0 : this.pollMs);
  }

  private async processBatch(): Promise<number> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: reservation.id })
        .from(reservation)
        .where(
          and(
            eq(reservation.status, 'PENDING'),
            lt(reservation.expiresAt, sql`now()`),
          ),
        )
        .orderBy(reservation.expiresAt)
        .limit(20)
        .for('update', { skipLocked: true });

      for (const row of rows) {
        await this.reservationService.closeReservation(tx, {
          reservationId: row.id,
          status: 'EXPIRED',
          reason: 'EXPIRED',
          correlationId: randomUUID(),
        });
      }
      return rows.length;
    });
  }
}
