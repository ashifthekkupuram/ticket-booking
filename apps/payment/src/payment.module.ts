import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { KafkaModule } from '@app/kafka';
import { InboxModule } from '@app/inbox';
import { OutboxModule } from '@app/outbox';
import { PaymentService } from './payment.service.js';
import { DB, DbModule } from './db/db.module.js';
import { PaymentConsumerService } from './payment.consumer.js';
import { FakePaymentProvider } from './fake-payment.provider.js';
import { RefundWorkerService } from './refund-worker.service.js';
import { ChargeWorkerService } from './charge-worker.service.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DbModule,
    KafkaModule.forRoot({ clientId: 'payment-service' }),
    OutboxModule.forRoot({ db: DB }),
    InboxModule.forRoot({ db: DB }),
  ],
  providers: [
    PaymentService,
    PaymentConsumerService,
    FakePaymentProvider,
    RefundWorkerService,
    ChargeWorkerService,
  ],
})
export class PaymentModule {}
