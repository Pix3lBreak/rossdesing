export const STANDARD_CURRENCY = 'USD $';

/**
 * Removes redundant leading/trailing currency tokens (USD, US$, $) from a stored price string.
 */
export function cleanPriceValue(rawPrice?: string | null): string {
  if (!rawPrice) return '';
  return rawPrice
    .replace(/^(?:USD|US\$|\$|\s)+/i, '')
    .replace(/\s*(?:USD|US\$)$/i, '')
    .trim();
}

/**
 * Formats any package price using the unified "USD $" nomenclature (e.g. "USD $39,99"),
 * or returns the empty fallback ("A consultar" by default) when no price is defined.
 */
export function formatPackagePrice(
  rawPrice?: string | null,
  emptyFallback = 'A consultar'
): string {
  const cleaned = cleanPriceValue(rawPrice);
  if (!cleaned) return emptyFallback;
  if (cleaned.toLowerCase() === 'a consultar') return 'A consultar';
  return `${STANDARD_CURRENCY}${cleaned}`;
}
