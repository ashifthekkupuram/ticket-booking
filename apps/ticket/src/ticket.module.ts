import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { KafkaModule } from '@app/kafka';
import { InboxModule } from '@app/inbox';
import { OutboxModule } from '@app/outbox';
import { TicketService } from './ticket.service.js';
import { DB, DbModule } from './db/db.module.js';
import { TicketConsumerService } from './ticket.consumer.js';
import { TicketController } from './ticket.controller.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DbModule,
    KafkaModule.forRoot({ clientId: 'ticket-service' }),
    OutboxModule.forRoot({ db: DB }),
    InboxModule.forRoot({ db: DB }),
  ],
  providers: [TicketService, TicketConsumerService],
  controllers: [TicketController],
})
export class TicketModule {}
