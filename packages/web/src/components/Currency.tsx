"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { CURRENCIES, formatMoney, parseRates, RATES_URL, type Currency, type Rates } from "@/lib/money";

const KEY = "greenroom.currency";
const RATES_KEY = "greenroom.rates";
/** Rates older than this are read again when a visitor picks USD, SOL or BTC. */
const FRESH_MS = 10 * 60_000;

interface CurrencyState {
  currency: Currency;
  setCurrency: (c: Currency) => void;
  rates: Rates | null;
  /** true while the chosen currency waits for its rates */
  loading: boolean;
}
const Ctx = createContext<CurrencyState>({ currency: "EUR", setCurrency: () => {}, rates: null, loading: false });

/**
 * The visitor's currency, remembered in this browser. Rates come with the site
 * (read when it was built) and are read again from CoinGecko only when someone
 * picks USD, SOL or BTC and the ones at hand are old: euro visitors' browsers
 * never call a third party.
 */
export function CurrencyProvider({ initialRates, children }: { initialRates: Rates | null; children: ReactNode }) {
  const [currency, setCurrencyState] = useState<Currency>("EUR");
  const [rates, setRates] = useState<Rates | null>(initialRates);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(KEY) as Currency | null;
      if (saved && CURRENCIES.some((c) => c.id === saved)) setCurrencyState(saved);
      const stored = JSON.parse(window.sessionStorage.getItem(RATES_KEY) ?? "null") as { json: unknown; at: number } | null;
      const cached = stored ? parseRates(stored.json, stored.at) : null;
      if (cached && (!initialRates || cached.at > initialRates.at)) setRates(cached);
    } catch {
      /* storage blocked: euros, the site's rates */
    }
  }, [initialRates]);

  useEffect(() => {
    if (currency === "EUR" || (rates && Date.now() - rates.at < FRESH_MS)) return;
    let alive = true;
    setLoading(true);
    fetch(RATES_URL)
      .then((r) => r.json())
      .then((json: unknown) => {
        const at = Date.now();
        const fresh = parseRates(json, at);
        if (!alive || !fresh) return;
        setRates(fresh);
        try {
          window.sessionStorage.setItem(RATES_KEY, JSON.stringify({ json, at }));
        } catch {
          /* this page view only */
        }
      })
      .catch(() => undefined) // keep the rates at hand (or euros without any)
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [currency, rates]);

  const setCurrency = useCallback((c: Currency) => {
    setCurrencyState(c);
    try {
      window.localStorage.setItem(KEY, c);
    } catch {
      /* this page view only */
    }
  }, []);

  const value = useMemo(() => ({ currency, setCurrency, rates, loading }), [currency, setCurrency, rates, loading]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCurrency(): CurrencyState {
  return useContext(Ctx);
}

/** Write an amount given in euros in the visitor's currency. */
export function useMoney(): (eur: number) => string {
  const { currency, rates } = useContext(Ctx);
  return useCallback((eur: number) => formatMoney(eur, currency, rates), [currency, rates]);
}

/** EUR · USD · SOL · BTC: a menu; prices across the site follow the choice. */
export function CurrencySwitch({ className = "" }: { className?: string }) {
  const { currency, setCurrency, rates, loading } = useCurrency();
  const missing = currency !== "EUR" && !rates;
  const asOf = rates ? new Date(rates.at).toLocaleString("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <span className={`currency-switch ${className}`} title={asOf ? `Exchange rates from CoinGecko, ${asOf}` : "Prices are set in euros"}>
      <select className="currency-select" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} aria-label="Show prices in">
        {CURRENCIES.map((c) => (
          <option key={c.id} value={c.id}>
            {CURRENCY_MENU[c.id]}
          </option>
        ))}
      </select>
      {missing ? <span className="micro muted">{loading ? "reading rates…" : "rates unavailable: euros"}</span> : null}
    </span>
  );
}

const CURRENCY_MENU: Record<Currency, string> = { EUR: "€ EUR", USD: "$ USD (USDC)", SOL: "◎ SOL", BTC: "₿ BTC" };
