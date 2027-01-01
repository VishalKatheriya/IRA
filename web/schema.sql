CREATE TABLE IF NOT EXISTS "bot_days" (
	"run_id" integer NOT NULL,
	"day" text NOT NULL,
	"ticks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "bot_days_run_id_day_pk" PRIMARY KEY("run_id","day")
);

CREATE TABLE IF NOT EXISTS "bot_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" integer NOT NULL,
	"message" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "bot_state" (
	"id" integer PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"run_id" integer DEFAULT 1 NOT NULL,
	"config" jsonb NOT NULL,
	"started_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "bot_trades" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" integer NOT NULL,
	"book" text NOT NULL,
	"symbol" text NOT NULL,
	"side" text NOT NULL,
	"entry" double precision NOT NULL,
	"stop" double precision NOT NULL,
	"initial_stop" double precision NOT NULL,
	"tp1" double precision NOT NULL,
	"tp2" double precision NOT NULL,
	"qty" double precision NOT NULL,
	"open_qty" double precision NOT NULL,
	"risk_usd" double precision NOT NULL,
	"fee_rate" double precision NOT NULL,
	"gross_pnl" double precision DEFAULT 0 NOT NULL,
	"fees" double precision DEFAULT 0 NOT NULL,
	"net_pnl" double precision,
	"tp1_hit" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"exit_price" double precision,
	"exit_reason" text,
	"entry_reason" text NOT NULL,
	"max_hold_min" integer NOT NULL,
	"checked_until" integer NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "forecast_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"horizon_min" integer NOT NULL,
	"price" double precision NOT NULL,
	"prob_up" double precision NOT NULL,
	"expected_ret" double precision NOT NULL,
	"lower" double precision NOT NULL,
	"upper" double precision NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"realized_price" double precision,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"due_at" timestamp NOT NULL
);

CREATE TABLE IF NOT EXISTS "instrument_profiles" (
	"symbol" text PRIMARY KEY NOT NULL,
	"tv_symbol" text,
	"profile" jsonb NOT NULL,
	"model_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "l2_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"mid" double precision NOT NULL,
	"spread" double precision NOT NULL,
	"bid_depth" double precision NOT NULL,
	"ask_depth" double precision NOT NULL,
	"imbalance" double precision NOT NULL,
	"levels" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "loading_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"stage" text DEFAULT 'init' NOT NULL,
	"progress" double precision DEFAULT 0 NOT NULL,
	"log" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "model_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"version" integer NOT NULL,
	"horizon" integer NOT NULL,
	"selected" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "paper_trades" (
	"id" serial PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"side" text NOT NULL,
	"entry" double precision NOT NULL,
	"stop" double precision NOT NULL,
	"target1" double precision NOT NULL,
	"target2" double precision NOT NULL,
	"qty" double precision NOT NULL,
	"fees" double precision DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"exit_price" double precision,
	"pnl" double precision,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"closed_at" timestamp
);

CREATE TABLE IF NOT EXISTS "webhook_signals" (
	"id" serial PRIMARY KEY NOT NULL,
	"symbol" text,
	"payload" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "bot_one_open_per_symbol" ON "bot_trades" USING btree ("run_id","book","symbol") WHERE status = 'open';
