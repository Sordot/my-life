import fs from 'node:fs';
import path from 'node:path';
import type {
  CompanyResearchProfile,
  SecDetectedEntity,
  SecScanExcerpt,
  SecScanResult,
} from '../shared/types.js';
import { getFiftyTwoWeekRange, getQuoteForSymbol } from './quotes.js';

const SEC_CACHE_DIR = path.resolve(process.cwd(), 'data', 'sec-cache');
const TICKERS_CACHE_FILE = path.join(SEC_CACHE_DIR, 'company_tickers.json');
const SEC_HEADERS = {
  'User-Agent': 'MyLifeDashboard/1.0 (personal-research-app@localhost)',
  Accept: 'application/json, text/html, */*',
};

interface SecTickerRecord {
  cik_str: number;
  ticker: string;
  title: string;
}

interface SecCompanyIndex {
  byTicker: Map<string, { cik10: string; cikNum: string; ticker: string; title: string }>;
  nameMatchers: Array<{ phrase: string; regex: RegExp; ticker: string; title: string }>;
  loadedAt: number;
}

interface SecSubmissionInfo {
  cik10: string;
  cikNum: string;
  name: string;
  industry?: string;
  latest10KDate?: string;
  latest10KUrl?: string;
  secProfileUrl: string;
  fetchedAt: number;
}

interface SecFundamentals {
  annualRevenue?: number;
  revenueYoYPercent?: number;
  revenueFiscalPeriod?: string;
  annualNetIncome?: number;
  netIncomeYoYPercent?: number;
  sharesOutstanding?: number;
  fetchedAt: number;
}

let companyIndexCache: SecCompanyIndex | null = null;
const submissionCache = new Map<string, SecSubmissionInfo>();
const fundamentalsCache = new Map<string, SecFundamentals>();
const CACHE_6H_MS = 6 * 60 * 60 * 1000;

// Curated well-known supply-chain brands/aliases that often appear in 10-Ks under short names
const WELL_KNOWN_ALIASES: Array<{ phrase: string; ticker: string; title: string }> = [
  { phrase: 'Taiwan Semiconductor', ticker: 'TSM', title: 'Taiwan Semiconductor Manufacturing' },
  { phrase: 'TSMC', ticker: 'TSM', title: 'Taiwan Semiconductor Manufacturing' },
  { phrase: 'ASML', ticker: 'ASML', title: 'ASML Holding' },
  { phrase: 'NVIDIA', ticker: 'NVDA', title: 'NVIDIA Corp.' },
  { phrase: 'AMD', ticker: 'AMD', title: 'Advanced Micro Devices' },
  { phrase: 'Advanced Micro Devices', ticker: 'AMD', title: 'Advanced Micro Devices' },
  { phrase: 'Intel', ticker: 'INTC', title: 'Intel Corp.' },
  { phrase: 'Qualcomm', ticker: 'QCOM', title: 'Qualcomm Inc.' },
  { phrase: 'Broadcom', ticker: 'AVGO', title: 'Broadcom Inc.' },
  { phrase: 'Micron', ticker: 'MU', title: 'Micron Technology' },
  { phrase: 'Applied Materials', ticker: 'AMAT', title: 'Applied Materials' },
  { phrase: 'Lam Research', ticker: 'LRCX', title: 'Lam Research' },
  { phrase: 'Texas Instruments', ticker: 'TXN', title: 'Texas Instruments' },
  { phrase: 'Corning', ticker: 'GLW', title: 'Corning Inc.' },
  { phrase: 'Skyworks', ticker: 'SWKS', title: 'Skyworks Solutions' },
  { phrase: 'Qorvo', ticker: 'QRVO', title: 'Qorvo Inc.' },
  { phrase: 'Amphenol', ticker: 'APH', title: 'Amphenol Corp.' },
  { phrase: 'TE Connectivity', ticker: 'TEL', title: 'TE Connectivity' },
  { phrase: 'Flex Ltd', ticker: 'FLEX', title: 'Flex Ltd.' },
  { phrase: 'Jabil', ticker: 'JBL', title: 'Jabil Inc.' },
  { phrase: 'Celestica', ticker: 'CLS', title: 'Celestica Inc.' },
  { phrase: 'Super Micro', ticker: 'SMCI', title: 'Super Micro Computer' },
  { phrase: 'Supermicro', ticker: 'SMCI', title: 'Super Micro Computer' },
  { phrase: 'Microsoft', ticker: 'MSFT', title: 'Microsoft Corp.' },
  { phrase: 'Amazon', ticker: 'AMZN', title: 'Amazon.com Inc.' },
  { phrase: 'AWS', ticker: 'AMZN', title: 'Amazon.com Inc.' },
  { phrase: 'Alphabet', ticker: 'GOOGL', title: 'Alphabet Inc.' },
  { phrase: 'Google', ticker: 'GOOGL', title: 'Alphabet Inc.' },
  { phrase: 'Meta Platforms', ticker: 'META', title: 'Meta Platforms Inc.' },
  { phrase: 'Apple', ticker: 'AAPL', title: 'Apple Inc.' },
  { phrase: 'Oracle', ticker: 'ORCL', title: 'Oracle Corp.' },
  { phrase: 'Dell Technologies', ticker: 'DELL', title: 'Dell Technologies' },
  { phrase: 'Hewlett Packard Enterprise', ticker: 'HPE', title: 'Hewlett Packard Enterprise' },
  { phrase: 'Cisco', ticker: 'CSCO', title: 'Cisco Systems' },
  { phrase: 'Arista Networks', ticker: 'ANET', title: 'Arista Networks' },
  { phrase: 'Walmart', ticker: 'WMT', title: 'Walmart Inc.' },
  { phrase: 'Costco', ticker: 'COST', title: 'Costco Wholesale' },
  { phrase: 'Best Buy', ticker: 'BBY', title: 'Best Buy Co.' },
  { phrase: 'Home Depot', ticker: 'HD', title: 'The Home Depot' },
  { phrase: 'Target Corporation', ticker: 'TGT', title: 'Target Corp.' },
  { phrase: 'Kroger', ticker: 'KR', title: 'Kroger Co.' },
  { phrase: 'Verizon', ticker: 'VZ', title: 'Verizon Communications' },
  { phrase: 'AT&T', ticker: 'T', title: 'AT&T Inc.' },
  { phrase: 'T-Mobile', ticker: 'TMUS', title: 'T-Mobile US' },
  { phrase: 'Comcast', ticker: 'CMCSA', title: 'Comcast Corp.' },
  { phrase: 'Boeing', ticker: 'BA', title: 'The Boeing Company' },
  { phrase: 'Lockheed Martin', ticker: 'LMT', title: 'Lockheed Martin' },
  { phrase: 'Raytheon', ticker: 'RTX', title: 'RTX Corp.' },
  { phrase: 'General Electric', ticker: 'GE', title: 'GE Aerospace' },
  { phrase: 'Honeywell', ticker: 'HON', title: 'Honeywell International' },
  { phrase: 'Tesla', ticker: 'TSLA', title: 'Tesla Inc.' },
  { phrase: 'Ford Motor', ticker: 'F', title: 'Ford Motor Co.' },
  { phrase: 'General Motors', ticker: 'GM', title: 'General Motors' },
  { phrase: 'UPS', ticker: 'UPS', title: 'United Parcel Service' },
  { phrase: 'FedEx', ticker: 'FDX', title: 'FedEx Corp.' },
  { phrase: 'McKesson', ticker: 'MCK', title: 'McKesson Corp.' },
  { phrase: 'Cardinal Health', ticker: 'CAH', title: 'Cardinal Health' },
  { phrase: 'Cencora', ticker: 'COR', title: 'Cencora Inc.' },
  { phrase: 'CVS Health', ticker: 'CVS', title: 'CVS Health' },
  { phrase: 'Walgreens', ticker: 'WBA', title: 'Walgreens Boots Alliance' },
  { phrase: 'UnitedHealth', ticker: 'UNH', title: 'UnitedHealth Group' },
  { phrase: 'Visa', ticker: 'V', title: 'Visa Inc.' },
  { phrase: 'Mastercard', ticker: 'MA', title: 'Mastercard Inc.' },
  { phrase: 'PayPal', ticker: 'PYPL', title: 'PayPal Holdings' },
  { phrase: 'Salesforce', ticker: 'CRM', title: 'Salesforce Inc.' },
  { phrase: 'ServiceNow', ticker: 'NOW', title: 'ServiceNow Inc.' },
  { phrase: 'Snowflake', ticker: 'SNOW', title: 'Snowflake Inc.' },
  { phrase: 'Palantir', ticker: 'PLTR', title: 'Palantir Technologies' },
  { phrase: 'Sony', ticker: 'SONY', title: 'Sony Group Corp.' },
  { phrase: 'Arm Holdings', ticker: 'ARM', title: 'Arm Holdings' },
  { phrase: 'Marvell', ticker: 'MRVL', title: 'Marvell Technology' },
  { phrase: 'Synopsys', ticker: 'SNPS', title: 'Synopsys Inc.' },
  { phrase: 'Cadence Design', ticker: 'CDNS', title: 'Cadence Design Systems' },
  { phrase: 'KLA Corporation', ticker: 'KLAC', title: 'KLA Corp.' },
  { phrase: 'Analog Devices', ticker: 'ADI', title: 'Analog Devices' },
  { phrase: 'NXP Semiconductors', ticker: 'NXPI', title: 'NXP Semiconductors' },
  { phrase: 'STMicroelectronics', ticker: 'STM', title: 'STMicroelectronics' },
  { phrase: 'ON Semiconductor', ticker: 'ON', title: 'ON Semiconductor' },
  { phrase: 'GlobalFoundries', ticker: 'GFS', title: 'GlobalFoundries' },
  { phrase: 'Western Digital', ticker: 'WDC', title: 'Western Digital' },
  { phrase: 'Seagate', ticker: 'STX', title: 'Seagate Technology' },
  { phrase: 'Oracle Cloud', ticker: 'ORCL', title: 'Oracle Corp.' },
  { phrase: 'Cloudflare', ticker: 'NET', title: 'Cloudflare Inc.' },
  { phrase: 'CrowdStrike', ticker: 'CRWD', title: 'CrowdStrike Holdings' },
  { phrase: 'Palo Alto Networks', ticker: 'PANW', title: 'Palo Alto Networks' },
  { phrase: 'ExxonMobil', ticker: 'XOM', title: 'Exxon Mobil Corp.' },
  { phrase: 'Chevron', ticker: 'CVX', title: 'Chevron Corp.' },
  { phrase: 'Caterpillar', ticker: 'CAT', title: 'Caterpillar Inc.' },
  { phrase: 'Deere & Company', ticker: 'DE', title: 'Deere & Co.' },
  { phrase: '3M Company', ticker: 'MMM', title: '3M Co.' },
];

const UPSTREAM_KEYWORDS = [
  'sole source',
  'single source',
  'sole-source',
  'single-source',
  'limited number of suppliers',
  'key suppliers',
  'third-party manufacturers',
  'contract manufacturers',
  'foundry',
  'foundries',
  'supply chain',
  'raw materials',
  'component suppliers',
  'manufacturing partners',
  'outsourced manufacturing',
  'primary supplier',
  'critical components',
  'wafer',
  'vendors',
];

const DOWNSTREAM_KEYWORDS = [
  'major customers',
  'largest customer',
  'largest customers',
  'significant customers',
  'concentration of credit risk',
  'accounted for approximately',
  '% of total revenue',
  '% of net sales',
  '% of consolidated revenue',
  '% of our revenue',
  'percent of total revenue',
  'percent of net sales',
  'direct customers',
  'indirect customers',
  'distributors',
  'resellers',
  'channel partners',
  'retailers',
  'end customers',
];

function ensureSecCacheDir(): void {
  if (!fs.existsSync(SEC_CACHE_DIR)) {
    fs.mkdirSync(SEC_CACHE_DIR, { recursive: true });
  }
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildNameMatchers(
  records: SecTickerRecord[]
): Array<{ phrase: string; regex: RegExp; ticker: string; title: string }> {
  const seen = new Set<string>();
  const matchers: Array<{ phrase: string; regex: RegExp; ticker: string; title: string }> = [];

  for (const alias of WELL_KNOWN_ALIASES) {
    const key = alias.phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    matchers.push({
      phrase: alias.phrase,
      regex: new RegExp(`\\b${escapeRegex(alias.phrase)}\\b`, 'i'),
      ticker: alias.ticker,
      title: alias.title,
    });
  }

  // Also index top ~600 largest SEC filers (company_tickers.json is ordered roughly by market cap/relevance)
  // using multi-word cleaned corporate names so matches stay high-precision.
  const suffixRegex =
    /\b(inc\.?|incorporated|corp\.?|corporation|co\.?|company|ltd\.?|limited|plc|nv|n\.v\.|sa|s\.a\.|holdings?|group|international|technologies|systems)\b/gi;

  for (const rec of records.slice(0, 650)) {
    const cleaned = rec.title
      .replace(/[,/()]/g, ' ')
      .replace(suffixRegex, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Only auto-index multi-word names >= 10 chars to avoid false-positive common English words
    if (cleaned.length < 10 || !cleaned.includes(' ')) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    matchers.push({
      phrase: cleaned,
      regex: new RegExp(`\\b${escapeRegex(cleaned)}\\b`, 'i'),
      ticker: rec.ticker.toUpperCase(),
      title: rec.title,
    });
  }

  return matchers;
}

async function getSecCompanyIndex(): Promise<SecCompanyIndex | null> {
  if (companyIndexCache && Date.now() - companyIndexCache.loadedAt < 24 * 60 * 60 * 1000) {
    return companyIndexCache;
  }

  ensureSecCacheDir();
  let rawJson: Record<string, SecTickerRecord> | null = null;

  try {
    if (fs.existsSync(TICKERS_CACHE_FILE)) {
      const stat = fs.statSync(TICKERS_CACHE_FILE);
      if (Date.now() - stat.mtimeMs < 24 * 60 * 60 * 1000) {
        rawJson = JSON.parse(fs.readFileSync(TICKERS_CACHE_FILE, 'utf-8')) as Record<
          string,
          SecTickerRecord
        >;
      }
    }
  } catch {
    rawJson = null;
  }

  if (!rawJson) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch('https://www.sec.gov/files/company_tickers.json', {
        signal: controller.signal,
        headers: SEC_HEADERS,
      });
      if (res.ok) {
        const text = await res.text();
        rawJson = JSON.parse(text) as Record<string, SecTickerRecord>;
        fs.writeFileSync(TICKERS_CACHE_FILE, text, 'utf-8');
      }
    } catch {
      rawJson = null;
    } finally {
      clearTimeout(timeout);
    }
  }

  if (!rawJson) return null;

  const records = Object.values(rawJson);
  const byTicker = new Map<string, { cik10: string; cikNum: string; ticker: string; title: string }>();

  for (const rec of records) {
    const ticker = String(rec.ticker ?? '').trim().toUpperCase();
    if (!ticker) continue;
    const cikNum = String(rec.cik_str);
    const cik10 = cikNum.padStart(10, '0');
    byTicker.set(ticker, { cik10, cikNum, ticker, title: rec.title });
  }

  companyIndexCache = {
    byTicker,
    nameMatchers: buildNameMatchers(records),
    loadedAt: Date.now(),
  };

  return companyIndexCache;
}

async function getSecSubmissionInfo(symbol: string): Promise<SecSubmissionInfo | null> {
  const clean = symbol.trim().toUpperCase();
  const cached = submissionCache.get(clean);
  if (cached && Date.now() - cached.fetchedAt < CACHE_6H_MS) {
    return cached;
  }

  const index = await getSecCompanyIndex();
  const entry = index?.byTicker.get(clean);
  if (!entry) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://data.sec.gov/submissions/CIK${entry.cik10}.json`, {
      signal: controller.signal,
      headers: SEC_HEADERS,
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      name?: string;
      sicDescription?: string;
      filings?: {
        recent?: {
          form?: string[];
          filingDate?: string[];
          accessionNumber?: string[];
          primaryDocument?: string[];
        };
      };
    };

    const recent = data.filings?.recent;
    const forms = recent?.form ?? [];
    // Support both US 10-K and foreign private issuer 20-F (e.g. TSM, ASML)
    const idx = forms.findIndex((f) => f === '10-K' || f === '20-F');

    let latest10KDate: string | undefined;
    let latest10KUrl: string | undefined;

    if (idx >= 0) {
      latest10KDate = recent?.filingDate?.[idx];
      const accession = recent?.accessionNumber?.[idx]?.replace(/-/g, '');
      const doc = recent?.primaryDocument?.[idx];
      if (accession && doc) {
        latest10KUrl = `https://www.sec.gov/Archives/edgar/data/${entry.cikNum}/${accession}/${doc}`;
      }
    }

    const info: SecSubmissionInfo = {
      cik10: entry.cik10,
      cikNum: entry.cikNum,
      name: data.name || entry.title,
      industry: data.sicDescription || undefined,
      latest10KDate,
      latest10KUrl,
      secProfileUrl: `https://www.sec.gov/edgar/browse/?CIK=${entry.cik10}`,
      fetchedAt: Date.now(),
    };
    submissionCache.set(clean, info);
    return info;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

interface XbrlUnitEntry {
  val?: number;
  end?: string;
  start?: string;
  form?: string;
  fy?: number;
  fp?: string;
}

function extractAnnualMetric(
  usGaap: Record<string, { units?: { USD?: XbrlUnitEntry[] } }> | undefined,
  conceptNames: string[]
): { latest?: number; yoyPercent?: number; fiscalPeriod?: string } {
  if (!usGaap) return {};

  // Merge annual 10-K/20-F figures across all candidate concepts so tag switches
  // (e.g. RevenueFromContractWithCustomer -> Revenues) always pick the latest fiscal year.
  const combined: Array<XbrlUnitEntry & { conceptPriority: number }> = [];

  conceptNames.forEach((concept, priorityIdx) => {
    const entries = usGaap[concept]?.units?.USD;
    if (!entries || entries.length === 0) return;

    for (const e of entries) {
      if (typeof e.val !== 'number' || !e.end) continue;
      if (e.form !== '10-K' && e.form !== '20-F' && e.form !== '10-K/A') continue;
      if (e.start) {
        const days =
          (new Date(e.end).getTime() - new Date(e.start).getTime()) / (24 * 60 * 60 * 1000);
        if (days < 300) continue;
      }
      combined.push({ ...e, conceptPriority: priorityIdx });
    }
  });

  if (combined.length === 0) return {};

  // Sort by most recent period end, then most recent fiscal year, then concept priority
  combined.sort((a, b) => {
    const endCmp = (b.end ?? '').localeCompare(a.end ?? '');
    if (endCmp !== 0) return endCmp;
    const fyCmp = (b.fy ?? 0) - (a.fy ?? 0);
    if (fyCmp !== 0) return fyCmp;
    return a.conceptPriority - b.conceptPriority;
  });

  const byEnd = new Map<string, XbrlUnitEntry>();
  for (const item of combined) {
    const endKey = (item.end ?? '').slice(0, 7);
    if (!byEnd.has(endKey)) byEnd.set(endKey, item);
  }

  const deduped = Array.from(byEnd.values()).sort((a, b) =>
    (b.end ?? '').localeCompare(a.end ?? '')
  );

  if (deduped.length > 0 && typeof deduped[0].val === 'number') {
    const latest = deduped[0].val;
    const prev = deduped[1]?.val;
    let yoyPercent: number | undefined;
    if (typeof prev === 'number' && Math.abs(prev) > 0) {
      yoyPercent = Number((((latest - prev) / Math.abs(prev)) * 100).toFixed(1));
    }
    const fiscalPeriod = deduped[0].end ? `FY ${deduped[0].end.slice(0, 4)}` : undefined;
    return { latest, yoyPercent, fiscalPeriod };
  }

  return {};
}

async function getSecFundamentals(cik10: string): Promise<SecFundamentals | null> {
  const cached = fundamentalsCache.get(cik10);
  if (cached && Date.now() - cached.fetchedAt < CACHE_6H_MS) {
    return cached;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    const res = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10}.json`, {
      signal: controller.signal,
      headers: SEC_HEADERS,
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      facts?: {
        'us-gaap'?: Record<string, { units?: { USD?: XbrlUnitEntry[]; shares?: XbrlUnitEntry[] } }>;
        'ifrs-full'?: Record<string, { units?: { USD?: XbrlUnitEntry[] } }>;
        dei?: Record<string, { units?: { shares?: XbrlUnitEntry[] } }>;
      };
    };

    const usGaap = data.facts?.['us-gaap'];
    const ifrs = data.facts?.['ifrs-full'];

    const rev =
      extractAnnualMetric(usGaap, [
        'RevenueFromContractWithCustomerExcludingAssessedTax',
        'Revenues',
        'SalesRevenueNet',
        'RevenueFromContractWithCustomerIncludingAssessedTax',
        'SalesRevenueGoodsNet',
      ]) || {};

    const revFinal =
      typeof rev.latest === 'number'
        ? rev
        : extractAnnualMetric(ifrs, ['Revenue', 'RevenueFromContractsWithCustomers']);

    const netInc = extractAnnualMetric(usGaap, ['NetIncomeLoss', 'ProfitLoss']);
    const netIncFinal =
      typeof netInc.latest === 'number'
        ? netInc
        : extractAnnualMetric(ifrs, ['ProfitLoss', 'ProfitLossAttributableToOwnersOfParent']);

    // Extract latest shares outstanding for market cap calculation
    const shareSources = [
      data.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares,
      usGaap?.CommonStockSharesOutstanding?.units?.shares,
      usGaap?.WeightedAverageNumberOfDilutedSharesOutstanding?.units?.shares,
    ];
    let sharesOutstanding: number | undefined;
    for (const src of shareSources) {
      if (!src || src.length === 0) continue;
      const sorted = [...src]
        .filter((s) => typeof s.val === 'number' && s.val > 0 && s.end)
        .sort((a, b) => (b.end ?? '').localeCompare(a.end ?? ''));
      if (sorted[0]?.val) {
        sharesOutstanding = sorted[0].val;
        break;
      }
    }

    const result: SecFundamentals = {
      annualRevenue: revFinal.latest,
      revenueYoYPercent: revFinal.yoyPercent,
      revenueFiscalPeriod: revFinal.fiscalPeriod,
      annualNetIncome: netIncFinal.latest,
      netIncomeYoYPercent: netIncFinal.yoyPercent,
      sharesOutstanding,
      fetchedAt: Date.now(),
    };

    fundamentalsCache.set(cik10, result);
    return result;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getCompanyResearchProfile(symbol: string): Promise<CompanyResearchProfile> {
  const clean = symbol.trim().toUpperCase();

  const [quote, yearRange, submission] = await Promise.all([
    getQuoteForSymbol(clean, false),
    getFiftyTwoWeekRange(clean),
    getSecSubmissionInfo(clean),
  ]);

  const fundamentals = submission ? await getSecFundamentals(submission.cik10) : null;

  const marketCap =
    typeof fundamentals?.sharesOutstanding === 'number' && typeof quote?.price === 'number'
      ? Math.round(fundamentals.sharesOutstanding * quote.price)
      : undefined;

  return {
    symbol: clean,
    name: quote?.name || submission?.name || clean,
    cik: submission?.cik10,
    industry: submission?.industry,
    quote: quote ?? undefined,
    fiftyTwoWeekHigh: yearRange?.high,
    fiftyTwoWeekLow: yearRange?.low,
    marketCap,
    annualRevenue: fundamentals?.annualRevenue,
    revenueYoYPercent: fundamentals?.revenueYoYPercent,
    revenueFiscalPeriod: fundamentals?.revenueFiscalPeriod,
    annualNetIncome: fundamentals?.annualNetIncome,
    netIncomeYoYPercent: fundamentals?.netIncomeYoYPercent,
    latest10KDate: submission?.latest10KDate,
    latest10KUrl: submission?.latest10KUrl,
    secProfileUrl: submission?.secProfileUrl,
  };
}

function getScanCachePath(symbol: string): string {
  const safe = symbol.trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '_');
  return path.join(SEC_CACHE_DIR, `scan_${safe}.json`);
}

export function getCached10KScan(symbol: string): SecScanResult | null {
  try {
    const file = getScanCachePath(symbol);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as SecScanResult;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&mdash;|&ndash;/gi, '—')
    .replace(/&#\d+;/g, ' ')
    .replace(/&[a-z]+;/gi, ' ');
}

function htmlToParagraphs(html: string): string[] {
  // Remove hidden XBRL blocks, scripts, styles
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<ix:hidden[\s\S]*?<\/ix:hidden>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h1|h2|h3|h4|h5|h6|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(cleaned);

  return decoded
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => {
      if (line.length < 95 || line.length > 1400) return false;
      // Skip lines that are mostly numbers / table fragments
      const alphaCount = (line.match(/[a-zA-Z]/g) ?? []).length;
      return alphaCount / line.length >= 0.55;
    });
}

export async function scanLatest10K(
  symbol: string,
  forceRefresh = false
): Promise<SecScanResult> {
  const clean = symbol.trim().toUpperCase();

  if (!forceRefresh) {
    const cached = getCached10KScan(clean);
    if (cached) return cached;
  }

  const [index, submission] = await Promise.all([
    getSecCompanyIndex(),
    getSecSubmissionInfo(clean),
  ]);

  if (!submission?.latest10KUrl) {
    throw new Error(
      `No SEC 10-K or 20-F filing was found for ${clean}. (ETFs and private/non-SEC tickers do not file 10-Ks.)`
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 16000);

  let html: string;
  try {
    const res = await fetch(submission.latest10KUrl, {
      signal: controller.signal,
      headers: SEC_HEADERS,
    });
    if (!res.ok) {
      throw new Error(`SEC EDGAR returned HTTP ${res.status} while fetching the 10-K.`);
    }
    html = await res.text();
  } finally {
    clearTimeout(timeout);
  }

  // Cap processing size for huge filings so scanning stays snappy
  const boundedHtml = html.length > 14_000_000 ? html.slice(0, 14_000_000) : html;
  const paragraphs = htmlToParagraphs(boundedHtml);
  const matchers = index?.nameMatchers ?? [];

  interface ScoredCandidate {
    direction: 'upstream' | 'downstream';
    score: number;
    matchedKeywords: string[];
    text: string;
    detectedEntities: Array<{ name: string; symbol: string }>;
  }

  const scored: ScoredCandidate[] = [];
  const seenPrefixes = new Set<string>();

  for (const para of paragraphs) {
    const lower = para.toLowerCase();
    const upHits = UPSTREAM_KEYWORDS.filter((kw) => lower.includes(kw));
    const downHits = DOWNSTREAM_KEYWORDS.filter((kw) => lower.includes(kw));

    if (upHits.length === 0 && downHits.length === 0) continue;

    // Deduplicate near-identical boilerplate repeats
    const prefix = lower.slice(0, 90);
    if (seenPrefixes.has(prefix)) continue;
    seenPrefixes.add(prefix);

    const detectedMap = new Map<string, { name: string; symbol: string }>();
    for (const m of matchers) {
      if (m.ticker === clean) continue;
      if (m.regex.test(para)) {
        if (!detectedMap.has(m.ticker)) {
          detectedMap.set(m.ticker, { name: m.title, symbol: m.ticker });
        }
      }
    }

    const detectedEntities = Array.from(detectedMap.values()).slice(0, 6);
    const hasPercent = /\b\d{1,2}(?:\.\d+)?%|\bten percent|\b10%\b/i.test(para);
    const isCompetitionBoilerplate = /\b(competitors?|compete with|competitive landscape|we compete)\b/i.test(
      para
    );
    const competitionPenalty = isCompetitionBoilerplate ? 5 : 0;

    const upScore =
      upHits.length * 3 + detectedEntities.length * 2.5 + (hasPercent ? 1 : 0) - competitionPenalty;
    const downScore =
      downHits.length * 3 +
      detectedEntities.length * 2.5 +
      (hasPercent ? 2.5 : 0) -
      competitionPenalty;

    const direction: 'upstream' | 'downstream' = downScore > upScore ? 'downstream' : 'upstream';
    const matchedKeywords = direction === 'downstream' ? downHits : upHits;
    const score = Math.max(upScore, downScore);

    if (score >= 3 && matchedKeywords.length > 0) {
      scored.push({
        direction,
        score,
        matchedKeywords: matchedKeywords.slice(0, 4),
        text: para.length > 620 ? `${para.slice(0, 617).trimEnd()}…` : para,
        detectedEntities,
      });
    }
  }

  // Pick top balanced set: up to 8 upstream + 8 downstream
  const topUpstream = scored
    .filter((s) => s.direction === 'upstream')
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  const topDownstream = scored
    .filter((s) => s.direction === 'downstream')
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  const excerpts: SecScanExcerpt[] = [...topUpstream, ...topDownstream]
    .sort((a, b) => b.score - a.score)
    .map((item, idx) => ({
      id: `ex_${clean}_${idx}`,
      direction: item.direction,
      matchedKeywords: item.matchedKeywords,
      text: item.text,
      detectedEntities: item.detectedEntities,
    }));

  // Aggregate detected entities across all excerpts
  const entityAgg = new Map<string, SecDetectedEntity>();
  for (const ex of excerpts) {
    for (const ent of ex.detectedEntities) {
      const existing = entityAgg.get(ent.symbol);
      if (existing) {
        existing.mentionCount += 1;
      } else {
        entityAgg.set(ent.symbol, {
          name: ent.name,
          symbol: ent.symbol,
          directionHint: ex.direction,
          mentionCount: 1,
        });
      }
    }
  }

  const result: SecScanResult = {
    symbol: clean,
    companyName: submission.name,
    filingDate: submission.latest10KDate ?? 'Unknown',
    filingUrl: submission.latest10KUrl,
    scannedAt: new Date().toISOString(),
    excerpts,
    detectedEntities: Array.from(entityAgg.values()).sort(
      (a, b) => b.mentionCount - a.mentionCount
    ),
  };

  ensureSecCacheDir();
  fs.writeFileSync(getScanCachePath(clean), JSON.stringify(result, null, 2), 'utf-8');
  return result;
}
