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

@Injectable()
export class FakePaymentProvider {
  readonly name = 'fake';
  private readonly charges = new Map<string, ChargeResult>();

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
}
