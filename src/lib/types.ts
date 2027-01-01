import type { liveAnalysis } from "@/lib/quant/engine";
import type { evaluateTrade } from "@/lib/quant/risk";

export type Analysis = Awaited<ReturnType<typeof liveAnalysis>>;
export type RiskResult = ReturnType<typeof evaluateTrade> & { leverageUsed: number; maxLeverage: number; symbol: string; takerFee: number; fundingRatePct: number };
export interface Forecast {
  horizonMin: number; model: string; probUp: number; probDown: number; expectedRetPct: number; expectedPrice: number;
  lowerPct: number; upperPct: number; lowerPrice: number; upperPrice: number; expectedVolPct: number; uncertainty: string;
  scenarios: { name: string; price: number; prob: number | null }[]; liquidityTarget: number | null; deployable: boolean; costRetPct: number; exceedsCost: boolean; tradeable: boolean;
}

export interface LeaderRow {
  name: string; family: string; optimizer: string; trials: number; params: Record<string, number>; cvRmse: number; testRmse: number; testMae: number;
  testDirAcc: number; dirPValue: number; skillVsZero: number; accepted: boolean; reason: string;
}
export interface HorizonReport {
  horizon: number; deployed: string; deployable: boolean; statisticalEdge: boolean; economicEdge: boolean; calibrated: boolean; leaderboard: LeaderRow[];
  ensemble: { weights: { name: string; w: number }[]; testRmse: number; testDirAcc: number; skillVsZero: number; dirPValue: number };
  calibration: { brier: number; brierBaseline: number; ece: number; reliability: { bin: number; predicted: number; observed: number; n: number }[] };
  quantiles: { nominal: number; coverage: number; pinball10: number; pinball90: number; conformalAdj: number };
  split: { dev: number; cal: number; test: number };
  backtest: { costRetPct: number; threshold: number; trades: number; netReturnPct: number; avgNetPct: number; winRate: number; maxDrawdownPct: number; sharpeLike: number; grossReturnPct: number; equity: number[] };
  importance: { name: string; importance: number }[];
}
export interface Profile {
  symbol: string; tvSymbol: string; trainedAt: string; version: number; sources: Record<string, string>;
  dataQuality: Record<string, number>; dataQualityPass: boolean;
  history: { lastPrice: number; ret30dPct: number; vol1mPct: number; annualisedVolPct: number; kurtosis: number; avgVolume1m: number; medianRange1mPct: number; hourlyVolPct: number[]; fundingMean: number | null };
  regime: { garch: Record<string, number>; hmm: { name: string; mean: number; vol: number; prob: number; persistence: number }[] };
  features: { total: number; multicollinearDropped: { name: string; with: string; r: number }[]; rfePath: { k: number; cv: number }[]; selected: string[] };
  diagnostics: { coefs: { name: string; coef: number; t: number; pValue: number }[]; residual: { breuschPaganLM: number; heteroscedastic: boolean; lag1Autocorr: number; excessKurtosis: number } };
  horizons: HorizonReport[]; costRetPct: number; forecast30s: string; limitations: string[];
}
export interface Job { id: number; symbol: string; status: string; stage: string; progress: number; log: string[]; stats: Record<string, unknown>; error: string | null }
