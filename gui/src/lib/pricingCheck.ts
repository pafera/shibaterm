import shared from '../../shared/runtime-constants.json';

/**
 * The published rate card. Fetched only when the user presses Settings →
 * Pricing → Check for updates — never on a timer, and never as a side effect of
 * opening the panel. The CSP's `connect-src` names this origin, asserted
 * against this constant by `cspAllowsExactlyTheUpdateOrigin`.
 *
 * The fetch lives here rather; the text goes to `check_pricing_against_published`, which
 * parses and diffs it against the live table.
 */
export const PRICING_PAGE_URL: string = shared.pricing_page_url;

/**
 * Fetch the page as markdown. Throws on a non-2xx rather than returning text:
 * a panel that rendered "no differences" for a page it never read would be the
 * wrong-with-confidence answer this whole feature exists to avoid.
 */
export async function fetchPublishedPricing(signal?: AbortSignal): Promise<string> {
  const response = await fetch(PRICING_PAGE_URL, { signal });
  if (!response.ok) throw new Error(`the pricing page answered ${response.status}`);
  return response.text();
}
