/**
 * The platform fee: Greenroom takes 10% of every show's ticket money, paid at
 * settlement like any other payee (the program's add_payee takes it out of the
 * band's share). Cancelled shows refund every fan in full, so the fee is only
 * ever paid on shows that are played. Pure: the dashboard imports it.
 *
 * The receiving wallet is configuration for the agents: runs name it with
 * --platform-wallet (or GREENROOM_PLATFORM_WALLET); without one, their shows
 * are booked without fee. The dashboard build defaults it in its own config
 * (NEXT_PUBLIC_PLATFORM_WALLET overrides it; an empty value turns it off).
 */
export const PLATFORM_FEE_BPS = 1000;
export const PLATFORM_LABEL = "Greenroom fee";
