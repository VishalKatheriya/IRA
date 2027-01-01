export interface RiskInput {
  side: "long" | "short";
  equity: number;            // account equity (USD)
  riskPct: number;           // max % of equity to lose on this trade
  maxCapitalPct: number;     // max % of equity allocatable as margin
  leverage: number;
  entry: number;
  stop?: number | null;
  target1?: number | null;
  target2?: number | null;
  contractValue: number;
  takerFee: number;          // fraction
  maintenanceMarginPct: number; // e.g. 0.5 (%)
  fundingRate: number;       // per 8h fraction
  holdHours: number;
  slippageFn?: (usd: number, side: "buy" | "sell") => { slippagePct: number | null; insufficient: boolean };
  expectedVolPct: number;    // forecast 1-sigma move over horizon (%)
  forecast?: { probUp: number; expectedRetPct: number; lowerPct: number; upperPct: number; deployable: boolean; inRange: boolean } | null;
  dataQualityOk: boolean;
  minRR: number;
  maxSlippagePct: number;
}

export function evaluateTrade(i: RiskInput) {
  const dir = i.side === "long" ? 1 : -1;
  const vol = Math.max(i.expectedVolPct, 0.05) / 100;
  const stop = i.stop ?? i.entry * (1 - dir * 1.5 * vol);
  const t1 = i.target1 ?? i.entry * (1 + dir * 3 * vol);
  const t2 = i.target2 ?? i.entry * (1 + dir * 4.5 * vol);
  const stopDist = Math.abs(i.entry - stop);
  const maxLoss = i.equity * (i.riskPct / 100);
  const reasons: string[] = [];
  if ((i.side === "long" && stop >= i.entry) || (i.side === "short" && stop <= i.entry)) reasons.push("Stop-loss is on the wrong side of entry.");

  // iterate: size such that (stop loss + fees + slippage) <= maxLoss
  let qtyUnderlying = stopDist > 0 ? maxLoss / stopDist : 0;
  let feeUsd = 0, slipPct = 0, insufficient = false;
  for (let k = 0; k < 4; k++) {
    const notional = qtyUnderlying * i.entry;
    feeUsd = notional * i.takerFee * 2;
    const s = i.slippageFn?.(notional, i.side === "long" ? "buy" : "sell");
    slipPct = s?.slippagePct ?? 0; insufficient = !!s?.insufficient;
    const slipUsd = notional * (slipPct / 100) * 2;
    const lossPerUnit = stopDist + (feeUsd + slipUsd) / Math.max(qtyUnderlying, 1e-12);
    qtyUnderlying = lossPerUnit > 0 ? maxLoss / lossPerUnit : 0;
  }
  // cap by capital allocation
  const maxNotional = i.equity * (i.maxCapitalPct / 100) * i.leverage;
  let capped = false;
  if (qtyUnderlying * i.entry > maxNotional) { qtyUnderlying = maxNotional / i.entry; capped = true; }
  const contracts = Math.floor(qtyUnderlying / i.contractValue);
  const qty = contracts * i.contractValue;
  const notional = qty * i.entry;
  const margin = notional / i.leverage;
  feeUsd = notional * i.takerFee * 2;
  const slipUsd = notional * (slipPct / 100) * 2;
  const fundingUsd = notional * i.fundingRate * (i.holdHours / 8) * dir; // positive = paid by longs when rate>0
  const mm = i.maintenanceMarginPct / 100;
  const liq = i.side === "long" ? i.entry * (1 - 1 / i.leverage + mm) : i.entry * (1 + 1 / i.leverage - mm);
  const liqDistPct = (Math.abs(i.entry - liq) / i.entry) * 100;
  const lossAtStop = qty * stopDist + feeUsd + slipUsd + Math.max(0, fundingUsd);
  const gain1 = qty * Math.abs(t1 - i.entry) - feeUsd - slipUsd - Math.max(0, fundingUsd);
  const gain2 = qty * Math.abs(t2 - i.entry) - feeUsd - slipUsd - Math.max(0, fundingUsd);
  const rr1 = lossAtStop > 0 ? gain1 / lossAtStop : 0, rr2 = lossAtStop > 0 ? gain2 / lossAtStop : 0;
  const adverse = i.entry * vol * 1.645; // 95% one-sided adverse move

  if ((i.side === "long" && liq >= stop) || (i.side === "short" && liq <= stop)) reasons.push("Liquidation price is reached before the stop-loss — reduce leverage.");
  if (contracts < 1) reasons.push("Risk budget too small for one contract at this stop distance.");
  if (insufficient) reasons.push("Insufficient visible liquidity to fill this size.");
  if (slipPct > i.maxSlippagePct) reasons.push(`Expected slippage ${slipPct.toFixed(3)}% exceeds limit ${i.maxSlippagePct}%.`);
  if (rr1 < i.minRR) reasons.push(`Net risk/reward to T1 (${rr1.toFixed(2)}) is below minimum ${i.minRR}.`);
  if (!i.dataQualityOk) reasons.push("Data quality checks have not passed.");
  if (i.forecast) {
    if (!i.forecast.deployable) reasons.push("No validated out-of-sample edge for this instrument/horizon.");
    if (!i.forecast.inRange) reasons.push("Current market conditions are outside the model's validated feature range.");
    const width = i.forecast.upperPct - i.forecast.lowerPct;
    if (width > 6 * Math.max(Math.abs(i.forecast.expectedRetPct), 0.01) && Math.abs(i.forecast.probUp - 0.5) < 0.04) reasons.push("Forecast uncertainty is excessive relative to expected move.");
    if ((i.side === "long" && i.forecast.probUp < 0.5) || (i.side === "short" && i.forecast.probUp > 0.5)) reasons.push("Calibrated direction probability does not favour this side.");
  } else reasons.push("No forecast available.");

  return {
    decision: reasons.length ? "NO TRADE" : "TRADE PERMITTED (paper)",
    reasons, side: i.side, entry: i.entry, stop, target1: t1, target2: t2, contracts, qty, notional, margin,
    capitalRequiredPct: (margin / i.equity) * 100, maxPermittedLoss: maxLoss, lossAtStop, feesUsd: feeUsd, slippagePct: slipPct, slippageUsd: slipUsd,
    fundingUsd, liquidationPrice: liq, liquidationDistancePct: liqDistPct, rr1, rr2, expectedAdverseMove: adverse, cappedByCapital: capped,
  };
}
