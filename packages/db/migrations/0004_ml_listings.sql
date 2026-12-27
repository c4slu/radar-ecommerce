CREATE TABLE IF NOT EXISTS "ml_listings" (
	"item_id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"permalink" text,
	"thumbnail" text,
	"status" text NOT NULL,
	"listing_type" text,
	"price" numeric(12, 2),
	"available" integer DEFAULT 0 NOT NULL,
	"pictures" integer,
	"created_on" date,
	"lot_quantity" integer,
	"lot_started_on" date,
	"unit_cost" numeric(12, 2),
	"shipping_per_unit" numeric(12, 2) DEFAULT 0 NOT NULL,
	"other_per_unit" numeric(12, 2) DEFAULT 0 NOT NULL,
	"measured_from" date NOT NULL,
	"visits" integer,
	"sold" integer DEFAULT 0 NOT NULL,
	"revenue" numeric(12, 2) DEFAULT 0 NOT NULL,
	"fees" numeric(12, 2) DEFAULT 0 NOT NULL,
	"last_sale_on" date,
	"daily" jsonb,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ml_listings" ENABLE ROW LEVEL SECURITY;
