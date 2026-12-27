ALTER TABLE "orders" ADD COLUMN "assistant" text;--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "name" text DEFAULT 'Assistant' NOT NULL;--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "can_order" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "max_per_order" integer;--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "max_per_day" integer;