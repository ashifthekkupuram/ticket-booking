import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';

export type ChargeInput = {
  idempotencyKey: string;
  amount: number;
  currency: string;
};

export type ChargeResult =
  | { outcome: 'SUCCEEDED'; providerName: string; providerId: string }
  | {
      outcome: 'FAILED';
      providerName: string;
      providerId: string;
      reason: string;
    };

export type RefundResult =
  | { outcome: 'SUCCEEDED'; providerRefundId: string }
  | { outcome: 'FAILED'; reason: string };

@Injectable()
export class FakePaymentProvider {
  readonly name = 'fake';
  private readonly charges = new Map<string, ChargeResult>();
  private readonly refunds = new Map<string, RefundResult>();

  constructor(private readonly config: ConfigService) {}

  async charge(input: ChargeInput): Promise<ChargeResult> {
    const previous = this.charges.get(input.idempotencyKey);
    if (previous) return previous;

    const delayMs = Number(
      this.config.get<string>('FAKE_PAYMENT_DELAY_MS') ?? 500,
    );
    await new Promise((resolve) => setTimeout(resolve, delayMs));

    const mode = this.config.get<string>('FAKE_PAYMENT_OUTCOME') ?? 'success';
    const succeeds =
      mode === 'success' || (mode === 'random' && Math.random() < 0.7);
    const providerId = `fake_${randomUUID()}`;

    const result: ChargeResult = succeeds
      ? { outcome: 'SUCCEEDED', providerName: this.name, providerId }
      : {
          outcome: 'FAILED',
          providerName: this.name,
          providerId,
          reason: 'Card declined',
        };

    this.charges.set(input.idempotencyKey, result);
    return result;
  }

  getCharge(idempotencyKey: string): ChargeResult | undefined {
    return this.charges.get(idempotencyKey);
  }

  async refund(input: {
    idempotencyKey: string;
    amount: number;
    currency: string;
  }): Promise<RefundResult> {
    const existing = this.refunds.get(input.idempotencyKey);
    if (existing) return existing;

    const mode = process.env.FAKE_REFUND_OUTCOME ?? 'success';
    const ok = mode === 'success' || (mode === 'random' && Math.random() < 0.8);

    const result: RefundResult = ok
      ? { outcome: 'SUCCEEDED', providerRefundId: `fake_re_${randomUUID()}` }
      : { outcome: 'FAILED', reason: 'FAKE_REFUND_DECLINED' };

    this.refunds.set(input.idempotencyKey, result);
    return result;
  }
}
