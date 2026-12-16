/** Validation for tiered commission bands. Pure; unit tested. */
export interface TierInput {
  min: number;
  max: number | null;
  rate: number;
}

/**
 * Bands must start at 0, be contiguous (each band's min equals the previous
 * band's max), ascending, with rates between 0 and 100. Only the last band
 * may be open-ended (max = null).
 */
export function validateTiers(tiers: TierInput[]): string | null {
  if (tiers.length === 0) return "Add at least one tier.";
  if (tiers[0]!.min !== 0) return "The first tier must start at 0.";
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i]!;
    if (!(t.rate >= 0 && t.rate <= 100)) return `Tier ${i + 1}: rate must be between 0 and 100.`;
    if (t.max !== null && t.max <= t.min) return `Tier ${i + 1}: "up to" must be more than "from".`;
    if (i < tiers.length - 1) {
      if (t.max === null) return `Tier ${i + 1}: only the last tier can be open-ended.`;
      if (tiers[i + 1]!.min !== t.max) return `Tier ${i + 2} must start where tier ${i + 1} ends (${t.max}).`;
    }
  }
  return null;
}

/** Reads tier rows tierMin0/tierMax0/tierRate0 … from a form. Empty rows are skipped. */
export function readTierRows(get: (k: string) => string | null, rows = 5): { tiers: TierInput[]; error: string | null } {
  const tiers: TierInput[] = [];
  const num = (v: string | null) => (v === null || v.trim() === "" ? null : Number(v.replace(/[,\s]/g, "")));
  for (let i = 0; i < rows; i++) {
    const min = num(get(`tierMin${i}`));
    const max = num(get(`tierMax${i}`));
    const rate = num(get(`tierRate${i}`));
    if (min === null && max === null && rate === null) continue;
    if (min === null || rate === null || Number.isNaN(min) || Number.isNaN(rate) || (max !== null && Number.isNaN(max)) || min < 0)
      return { tiers, error: `Tier ${i + 1}: enter "from" and a rate as numbers.` };
    tiers.push({ min, max, rate });
  }
  return { tiers, error: validateTiers(tiers) };
}
