import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  timestamp,
  pgEnum,
  index,
  uniqueIndex,
  unique,
} from 'drizzle-orm/pg-core';

export const ticketStatus = pgEnum('ticket_status', ['ACTIVE', 'CANCELLED']);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const ticket = pgTable(
  'ticket',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reservationId: uuid('reservation_id').notNull(),
    eventSeatId: uuid('event_seat_id').notNull(),
    status: ticketStatus('status').notNull().default('ACTIVE'),
    userId: uuid('user_id').notNull(),
    eventId: uuid('event_id').notNull(),
    ...timestamps,
  },
  (table) => [
    index('idx_ticket_user_id').on(table.userId),
    index('idx_ticket_reservation_id').on(table.reservationId),
    uniqueIndex('uq_ticket_active_seat')
      .on(table.eventSeatId)
      .where(sql`${table.status} = 'ACTIVE'`),
  ],
);

export const reservationSnapshot = pgTable(
  'reservation_snapshot',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reservationId: uuid('reservation_id').notNull(),
    eventSeatId: uuid('event_seat_id').notNull(),
    userId: uuid('user_id').notNull(),
    eventId: uuid('event_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('uq_reservation_snapshot_reservation_seat').on(
      table.reservationId,
      table.eventSeatId,
    ),
  ],
);
