import type { StockItem, StockQuote, StockWithQuote } from '../shared/types.js';

interface CachedQuote {
  quote: StockQuote;
  fetchedAt: number;
}

const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const quoteCache = new Map<string, CachedQuote>();
let lastGlobalRefresh: string | null = null;

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        shortName?: string;
        longName?: string;
        currency?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        marketState?: string;
      };
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
        }>;
      };
    }>;
  };
}

async function fetchYahooQuote(symbol: string): Promise<StockQuote | null> {
  const cleanSymbol = symbol.trim().toUpperCase();
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    cleanSymbol
  )}?interval=15m&range=1d`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as YahooChartResponse;
    const result = data.chart?.result?.[0];
    const meta = result?.meta;
    if (!meta || typeof meta.regularMarketPrice !== 'number') {
      return null;
    }

    const price = meta.regularMarketPrice;
    const prevClose =
      typeof meta.chartPreviousClose === 'number'
        ? meta.chartPreviousClose
        : typeof meta.previousClose === 'number'
          ? meta.previousClose
          : price;

    const change = price - prevClose;
    const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;

    const rawCloses = result?.indicators?.quote?.[0]?.close ?? [];
    const sparkline = rawCloses
      .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
      .slice(-24);

    if (sparkline.length === 0) {
      sparkline.push(prevClose, price);
    }

    return {
      symbol: cleanSymbol,
      name: meta.shortName || meta.longName || cleanSymbol,
      price: Number(price.toFixed(2)),
      previousClose: Number(prevClose.toFixed(2)),
      change: Number(change.toFixed(2)),
      changePercent: Number(changePercent.toFixed(2)),
      currency: meta.currency || 'USD',
      marketState: meta.marketState,
      sparkline,
      updatedAt: new Date().toISOString(),
      source: 'yahoo',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getQuoteForSymbol(
  symbol: string,
  forceRefresh = false
): Promise<StockQuote | null> {
  const key = symbol.trim().toUpperCase();
  const now = Date.now();
  const cached = quoteCache.get(key);

  if (!forceRefresh && cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.quote;
  }

  const live = await fetchYahooQuote(key);
  if (live) {
    quoteCache.set(key, { quote: live, fetchedAt: now });
    lastGlobalRefresh = live.updatedAt;
    return live;
  }

  // Return stale cache if available
  if (cached) {
    return cached.quote;
  }

  return null;
}

interface CachedYearRange {
  high: number;
  low: number;
  fetchedAt: number;
}

const YEAR_RANGE_TTL_MS = 15 * 60 * 1000;
const yearRangeCache = new Map<string, CachedYearRange>();

export async function getFiftyTwoWeekRange(
  symbol: string
): Promise<{ high: number; low: number } | null> {
  const key = symbol.trim().toUpperCase();
  const cached = yearRangeCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < YEAR_RANGE_TTL_MS) {
    return { high: cached.high, low: cached.low };
  }

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    key
  )}?interval=1wk&range=1y`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return cached ? { high: cached.high, low: cached.low } : null;

    const data = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            fiftyTwoWeekHigh?: number;
            fiftyTwoWeekLow?: number;
          };
          indicators?: {
            quote?: Array<{
              high?: Array<number | null>;
              low?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = data.chart?.result?.[0];
    let high = result?.meta?.fiftyTwoWeekHigh;
    let low = result?.meta?.fiftyTwoWeekLow;

    if (typeof high !== 'number' || typeof low !== 'number') {
      const highs = (result?.indicators?.quote?.[0]?.high ?? []).filter(
        (n): n is number => typeof n === 'number' && Number.isFinite(n)
      );
      const lows = (result?.indicators?.quote?.[0]?.low ?? []).filter(
        (n): n is number => typeof n === 'number' && Number.isFinite(n)
      );
      if (highs.length > 0 && lows.length > 0) {
        high = Math.max(...highs);
        low = Math.min(...lows);
      }
    }

    if (typeof high === 'number' && typeof low === 'number') {
      const entry = {
        high: Number(high.toFixed(2)),
        low: Number(low.toFixed(2)),
        fetchedAt: Date.now(),
      };
      yearRangeCache.set(key, entry);
      return { high: entry.high, low: entry.low };
    }
    return null;
  } catch {
    return cached ? { high: cached.high, low: cached.low } : null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function enrichStocksWithQuotes(
  stocks: StockItem[],
  forceRefresh = false
): Promise<{ stocks: StockWithQuote[]; quotesUpdatedAt: string | null }> {
  const uniqueSymbols = Array.from(
    new Set(stocks.map((s) => s.symbol.trim().toUpperCase()).filter(Boolean))
  );

  const quoteEntries = await Promise.all(
    uniqueSymbols.map(async (sym) => {
      const q = await getQuoteForSymbol(sym, forceRefresh);
      return [sym, q] as const;
    })
  );

  const quoteMap = new Map<string, StockQuote | null>(quoteEntries);

  const enriched: StockWithQuote[] = stocks.map((stock) => {
    const sym = stock.symbol.trim().toUpperCase();
    const liveQuote = quoteMap.get(sym) ?? null;

    let quote: StockQuote | undefined = liveQuote ?? undefined;
    let currentPrice = liveQuote?.price;
    let dailyChange = liveQuote?.change;
    let dailyChangePercent = liveQuote?.changePercent;

    // Fallback to manual price if live fetch unavailable
    if (typeof currentPrice !== 'number' && typeof stock.manualPrice === 'number') {
      currentPrice = stock.manualPrice;
      const pct = stock.manualChangePercent ?? 0;
      const prevClose = pct !== -100 ? currentPrice / (1 + pct / 100) : currentPrice;
      dailyChange = Number((currentPrice - prevClose).toFixed(2));
      dailyChangePercent = Number(pct.toFixed(2));
      quote = {
        symbol: sym,
        name: stock.name || sym,
        price: currentPrice,
        previousClose: Number(prevClose.toFixed(2)),
        change: dailyChange,
        changePercent: dailyChangePercent,
        currency: 'USD',
        sparkline: [prevClose, Number(((prevClose + currentPrice) / 2).toFixed(2)), currentPrice],
        updatedAt: stock.createdAt,
        source: 'fallback',
      };
    }

    let totalValue: number | undefined;
    let totalCost: number | undefined;
    let totalReturn: number | undefined;
    let totalReturnPercent: number | undefined;

    if (stock.type === 'holding' && typeof currentPrice === 'number') {
      if (typeof stock.avgCost === 'number' && stock.avgCost > 0) {
        totalReturnPercent = Number((((currentPrice - stock.avgCost) / stock.avgCost) * 100).toFixed(2));
      }
      if (typeof stock.shares === 'number' && stock.shares > 0) {
        totalValue = Number((stock.shares * currentPrice).toFixed(2));
        if (typeof stock.avgCost === 'number' && stock.avgCost > 0) {
          totalCost = Number((stock.shares * stock.avgCost).toFixed(2));
          totalReturn = Number((totalValue - totalCost).toFixed(2));
        }
      }
    }

    return {
      ...stock,
      name: stock.name || liveQuote?.name || sym,
      quote,
      currentPrice,
      dailyChange,
      dailyChangePercent,
      totalValue,
      totalCost,
      totalReturn,
      totalReturnPercent,
    };
  });

  return {
    stocks: enriched,
    quotesUpdatedAt: lastGlobalRefresh,
  };
}
