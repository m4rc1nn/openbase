/**
 * Converts integer minor currency units (grosze / eurocents) to a major-unit number.
 */
export function minorUnitsToNumber(amount: number): number {
  return Math.round(amount) / 100;
}

/**
 * Converts integer minor currency units (grosze / eurocents) to a fixed 2-decimal string.
 */
export function minorUnitsToDecimalString(amount: number): string {
  return minorUnitsToNumber(amount).toFixed(2);
}
