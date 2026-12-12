/**
 * The pages that the one "Transfers" sidebar entry stands for. The list screens of Requests and Receive now live on the
 * Transfers page (they redirect there), but their detail pages keep these addresses, so the sidebar entry has to stay
 * highlighted on them too.
 */
export const TRANSFER_PAGE_HREFS: string[] = ["/store/transfers", "/store/requests", "/store/receive"];
