import { pgTable, serial, text, timestamp, jsonb, doublePrecision, integer, boolean, uniqueIndex, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Instrument-specific intelligence profile produced by the 30-day loading pipeline. */
export const instrumentProfiles = pgTable("instrument_profiles", {
  symbol: text("symbol").primaryKey(),
  tvSymbol: text("tv_symbol"),
  profile: jsonb("profile").notNull(),
  modelVersion: integer("model_version").notNull().default(1),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/** System loading jobs with progress for the SYSTEM LOADING screen. */
export const loadingJobs = pgTable("loading_jobs", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  status: text("status").notNull().default("running"), // running | ready | failed
  stage: text("stage").notNull().default("init"),
  progress: doublePrecision("progress").notNull().default(0),
  log: jsonb("log").notNull().default([]),
  stats: jsonb("stats").notNull().default({}),
  error: text("error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/** Model registry: every trained version and its validation metrics. */
export const modelVersions = pgTable("model_versions", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  version: integer("version").notNull(),
  horizon: integer("horizon").notNull(),
  selected: text("selected").notNull(),
  metrics: jsonb("metrics").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** Live prediction tracking (resolved later against realised price). */
export const forecastLog = pgTable("forecast_log", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  horizonMin: integer("horizon_min").notNull(),
  price: doublePrecision("price").notNull(),
  probUp: doublePrecision("prob_up").notNull(),
  expectedRet: doublePrecision("expected_ret").notNull(),
  lower: doublePrecision("lower").notNull(),
  upper: doublePrecision("upper").notNull(),
  resolved: boolean("resolved").notNull().default(false),
  realizedPrice: doublePrecision("realized_price"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  dueAt: timestamp("due_at").notNull(),
});

/** Paper trades only. Live execution is intentionally not implemented. */
export const paperTrades = pgTable("paper_trades", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  side: text("side").notNull(),
  entry: doublePrecision("entry").notNull(),
  stop: doublePrecision("stop").notNull(),
  target1: doublePrecision("target1").notNull(),
  target2: doublePrecision("target2").notNull(),
  qty: doublePrecision("qty").notNull(),
  fees: doublePrecision("fees").notNull().default(0),
  status: text("status").notNull().default("open"), // open | stopped | target1 | target2 | closed
  exitPrice: doublePrecision("exit_price"),
  pnl: doublePrecision("pnl"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  closedAt: timestamp("closed_at"),
});

/** TradingView alert webhook ingestion (Pine Script alerts -> webhook URL). */
export const webhookSignals = pgTable("webhook_signals", {
  id: serial("id").primaryKey(),
  symbol: text("symbol"),
  payload: jsonb("payload").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** Live L2 snapshot summaries accumulated for future microstructure research. */
export const l2Snapshots = pgTable("l2_snapshots", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  mid: doublePrecision("mid").notNull(),
  spread: doublePrecision("spread").notNull(),
  bidDepth: doublePrecision("bid_depth").notNull(),
  askDepth: doublePrecision("ask_depth").notNull(),
  imbalance: doublePrecision("imbalance").notNull(),
  levels: jsonb("levels").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** Auto paper-trading bot (simulation only). Single settings row, id = 1. */
export const botState = pgTable("bot_state", {
  id: integer("id").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  runId: integer("run_id").notNull().default(1),
  config: jsonb("config").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }),
});

export const botTrades = pgTable("bot_trades", {
  id: serial("id").primaryKey(),
  runId: integer("run_id").notNull(),
  book: text("book").notNull(), // strict | practice
  symbol: text("symbol").notNull(),
  side: text("side").notNull(), // long | short
  entry: doublePrecision("entry").notNull(),
  stop: doublePrecision("stop").notNull(),
  initialStop: doublePrecision("initial_stop").notNull(),
  tp1: doublePrecision("tp1").notNull(),
  tp2: doublePrecision("tp2").notNull(),
  qty: doublePrecision("qty").notNull(),
  openQty: doublePrecision("open_qty").notNull(),
  riskUsd: doublePrecision("risk_usd").notNull(),
  feeRate: doublePrecision("fee_rate").notNull(),
  grossPnl: doublePrecision("gross_pnl").notNull().default(0),
  fees: doublePrecision("fees").notNull().default(0),
  netPnl: doublePrecision("net_pnl"),
  tp1Hit: boolean("tp1_hit").notNull().default(false),
  status: text("status").notNull().default("open"),
  exitPrice: doublePrecision("exit_price"),
  exitReason: text("exit_reason"),
  entryReason: text("entry_reason").notNull(),
  maxHoldMin: integer("max_hold_min").notNull(),
  checkedUntil: integer("checked_until").notNull(), // epoch seconds of next unprocessed 1m candle
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
}, (t) => [uniqueIndex("bot_one_open_per_symbol").on(t.runId, t.book, t.symbol).where(sql`status = 'open'`)]);

/** Daily heartbeat, so the journal can show how long the bot was really running. */
export const botDays = pgTable("bot_days", {
  runId: integer("run_id").notNull(),
  day: text("day").notNull(),
  ticks: integer("ticks").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.runId, t.day] })]);

export const botEvents = pgTable("bot_events", {
  id: serial("id").primaryKey(),
  runId: integer("run_id").notNull(),
  message: text("message").notNull(),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
});
