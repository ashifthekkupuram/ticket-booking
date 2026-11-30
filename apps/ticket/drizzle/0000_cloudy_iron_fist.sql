CREATE TYPE "public"."ticket_status" AS ENUM('ACTIVE', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."outbox_event_status" AS ENUM('PENDING', 'PUBLISHED', 'FAILED');--> statement-breakpoint
CREATE TABLE "reservation_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"event_seat_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_reservation_snapshot_reservation_seat" UNIQUE("reservation_id","event_seat_id")
);
--> statement-breakpoint
CREATE TABLE "ticket" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"event_seat_id" uuid NOT NULL,
	"status" "ticket_status" DEFAULT 'ACTIVE' NOT NULL,
	"user_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"aggregate_type" varchar(50) NOT NULL,
	"correlation_id" uuid NOT NULL,
	"event_type" varchar(100) NOT NULL,
	"status" "outbox_event_status" DEFAULT 'PENDING' NOT NULL,
	"payload" jsonb NOT NULL,
	"published_at" timestamp with time zone,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox_event" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"event_type" varchar(100) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_ticket_user_id" ON "ticket" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_ticket_reservation_id" ON "ticket" USING btree ("reservation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ticket_active_seat" ON "ticket" USING btree ("event_seat_id") WHERE "ticket"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "idx_outbox_status_created_at" ON "outbox_event" USING btree ("status","created_at");