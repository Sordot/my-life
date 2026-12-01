import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CompanyResearchProfile,
  SecDetectedEntity,
  SecDiscoveredSupplier,
  SecScanExcerpt,
  SecScanResult,
  SupplyChainDependency,
} from '../shared/types.js';
import { getFiftyTwoWeekRange, getQuoteForSymbol } from './quotes.js';

const IS_SERVERLESS = Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
const SEC_CACHE_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'my-life-sec-cache')
  : path.resolve(process.cwd(), 'data', 'sec-cache');
const TICKERS_CACHE_FILE = path.join(SEC_CACHE_DIR, 'company_tickers.json');
const SEC_HEADERS = {
  'User-Agent': 'MyLifeResearchApp/1.0 (contact@mylife-research.org)',
  Accept: 'application/json, text/html, */*',
};

const SCANNER_VERSION = 6;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface SecTickerRecord {
  cik_str: number;
  ticker: string;
  title: string;
}

interface NameMatcher {
  phrase: string;
  regex: RegExp;
  ticker?: string;
  title: string;
  roleHint?: string;
}

interface SecCompanyIndex {
  byTicker: Map<string, { cik10: string; cikNum: string; ticker: string; title: string; rank: number }>;
  byCik10: Map<string, { cik10: string; cikNum: string; ticker: string; title: string; rank: number }>;
  nameMatchers: NameMatcher[];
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

// High-precision dictionary of public + major foreign/private upstream suppliers frequently named in 10-Ks
const WELL_KNOWN_ALIASES: Array<{ phrase: string; ticker?: string; title: string; roleHint?: string }> = [
  // Foundries, OSAT, Packaging, Memory & Semi Equipment
  { phrase: 'Taiwan Semiconductor', ticker: 'TSM', title: 'Taiwan Semiconductor Manufacturing', roleHint: 'Foundry / Wafer Fab' },
  { phrase: 'TSMC', ticker: 'TSM', title: 'Taiwan Semiconductor Manufacturing', roleHint: 'Foundry / Wafer Fab' },
  { phrase: 'SK hynix', title: 'SK hynix Inc.', roleHint: 'Memory / HBM Supplier' },
  { phrase: 'Samsung Electronics', title: 'Samsung Electronics Co.', roleHint: 'Memory / Foundry / Display' },
  { phrase: 'Samsung Foundry', title: 'Samsung Electronics Co.', roleHint: 'Foundry / Wafer Fab' },
  { phrase: 'Samsung Display', title: 'Samsung Display Co.', roleHint: 'OLED / Display Supplier' },
  { phrase: 'LG Display', ticker: 'LPL', title: 'LG Display Co.', roleHint: 'Display Supplier' },
  { phrase: 'LG Energy Solution', title: 'LG Energy Solution', roleHint: 'Battery Cell Supplier' },
  { phrase: 'CATL', title: 'Contemporary Amperex Technology (CATL)', roleHint: 'Battery Cell Supplier' },
  { phrase: 'Contemporary Amperex', title: 'Contemporary Amperex Technology (CATL)', roleHint: 'Battery Cell Supplier' },
  { phrase: 'Panasonic', title: 'Panasonic Holdings', roleHint: 'Battery / Electronics Supplier' },
  { phrase: 'Foxconn', title: 'Foxconn (Hon Hai Precision)', roleHint: 'Contract Manufacturer / Assembly' },
  { phrase: 'Hon Hai', title: 'Foxconn (Hon Hai Precision)', roleHint: 'Contract Manufacturer / Assembly' },
  { phrase: 'Pegatron', title: 'Pegatron Corp.', roleHint: 'Contract Manufacturer / ODM' },
  { phrase: 'Quanta Computer', title: 'Quanta Computer Inc.', roleHint: 'Server / ODM Manufacturer' },
  { phrase: 'Wistron', title: 'Wistron Corp.', roleHint: 'Contract Manufacturer / ODM' },
  { phrase: 'Wiwynn', title: 'Wiwynn Corp.', roleHint: 'Server Infrastructure ODM' },
  { phrase: 'Compal', title: 'Compal Electronics', roleHint: 'Contract Manufacturer / ODM' },
  { phrase: 'Luxshare', title: 'Luxshare Precision', roleHint: 'Components & Assembly' },
  { phrase: 'BYD Electronic', title: 'BYD Electronic', roleHint: 'Components & Assembly' },
  { phrase: 'ASE Technology', ticker: 'ASX', title: 'ASE Technology Holding', roleHint: 'Packaging & Testing (OSAT)' },
  { phrase: 'Siliconware', ticker: 'ASX', title: 'Siliconware Precision (ASE)', roleHint: 'Packaging & Testing (OSAT)' },
  { phrase: 'Amkor', ticker: 'AMKR', title: 'Amkor Technology', roleHint: 'Packaging & Testing (OSAT)' },
  { phrase: 'King Yuan Electronics', title: 'King Yuan Electronics (KYEC)', roleHint: 'Semiconductor Testing (OSAT)' },
  { phrase: 'Ibiden', title: 'Ibiden Co.', roleHint: 'IC Substrates Supplier' },
  { phrase: 'Unimicron', title: 'Unimicron Technology', roleHint: 'IC Substrates / PCB Supplier' },
  { phrase: 'ASML', ticker: 'ASML', title: 'ASML Holding', roleHint: 'Lithography Equipment' },
  { phrase: 'Tokyo Electron', title: 'Tokyo Electron Ltd.', roleHint: 'Wafer Fab Equipment' },
  { phrase: 'Advantest', title: 'Advantest Corp.', roleHint: 'Semiconductor Test Equipment' },
  { phrase: 'Applied Materials', ticker: 'AMAT', title: 'Applied Materials', roleHint: 'Wafer Fab Equipment' },
  { phrase: 'Lam Research', ticker: 'LRCX', title: 'Lam Research', roleHint: 'Etch & Deposition Equipment' },
  { phrase: 'KLA Corporation', ticker: 'KLAC', title: 'KLA Corp.', roleHint: 'Process Control Equipment' },
  { phrase: 'Teradyne', ticker: 'TER', title: 'Teradyne Inc.', roleHint: 'Automated Test Equipment' },
  { phrase: 'Entegris', ticker: 'ENTG', title: 'Entegris Inc.', roleHint: 'Specialty Semiconductor Materials' },
  { phrase: 'Onto Innovation', ticker: 'ONTO', title: 'Onto Innovation', roleHint: 'Inspection & Metrology' },
  { phrase: 'Camtek', ticker: 'CAMT', title: 'Camtek Ltd.', roleHint: 'Packaging Inspection' },
  { phrase: 'GlobalFoundries', ticker: 'GFS', title: 'GlobalFoundries', roleHint: 'Foundry / Wafer Fab' },
  { phrase: 'United Microelectronics', ticker: 'UMC', title: 'United Microelectronics (UMC)', roleHint: 'Foundry / Wafer Fab' },
  { phrase: 'Micron', ticker: 'MU', title: 'Micron Technology', roleHint: 'Memory / HBM / DRAM' },
  { phrase: 'Western Digital', ticker: 'WDC', title: 'Western Digital', roleHint: 'Storage / NAND' },
  { phrase: 'Seagate', ticker: 'STX', title: 'Seagate Technology', roleHint: 'Storage / HDD' },
  { phrase: 'Arm Holdings', ticker: 'ARM', title: 'Arm Holdings', roleHint: 'Chip Architecture / IP Licensing' },
  { phrase: 'Synopsys', ticker: 'SNPS', title: 'Synopsys Inc.', roleHint: 'EDA Design Software & IP' },
  { phrase: 'Cadence Design', ticker: 'CDNS', title: 'Cadence Design Systems', roleHint: 'EDA Design Software & IP' },

  // Components, Photonics, Power, Connectivity, EMS
  { phrase: 'NVIDIA', ticker: 'NVDA', title: 'NVIDIA Corp.', roleHint: 'AI / GPU Silicon' },
  { phrase: 'AMD', ticker: 'AMD', title: 'Advanced Micro Devices', roleHint: 'CPU / GPU Silicon' },
  { phrase: 'Advanced Micro Devices', ticker: 'AMD', title: 'Advanced Micro Devices', roleHint: 'CPU / GPU Silicon' },
  { phrase: 'Intel', ticker: 'INTC', title: 'Intel Corp.', roleHint: 'CPU / Foundry' },
  { phrase: 'Qualcomm', ticker: 'QCOM', title: 'Qualcomm Inc.', roleHint: 'Modem / Wireless Silicon' },
  { phrase: 'Broadcom', ticker: 'AVGO', title: 'Broadcom Inc.', roleHint: 'Custom ASIC / Networking Silicon' },
  { phrase: 'Marvell', ticker: 'MRVL', title: 'Marvell Technology', roleHint: 'Data Infrastructure Silicon' },
  { phrase: 'Texas Instruments', ticker: 'TXN', title: 'Texas Instruments', roleHint: 'Analog & Embedded Chips' },
  { phrase: 'Analog Devices', ticker: 'ADI', title: 'Analog Devices', roleHint: 'Analog Semiconductors' },
  { phrase: 'NXP Semiconductors', ticker: 'NXPI', title: 'NXP Semiconductors', roleHint: 'Auto / Embedded Chips' },
  { phrase: 'STMicroelectronics', ticker: 'STM', title: 'STMicroelectronics', roleHint: 'Sensors / Power Silicon' },
  { phrase: 'ON Semiconductor', ticker: 'ON', title: 'ON Semiconductor', roleHint: 'SiC / Power Semiconductors' },
  { phrase: 'Monolithic Power', ticker: 'MPWR', title: 'Monolithic Power Systems', roleHint: 'Power Management ICs' },
  { phrase: 'Cirrus Logic', ticker: 'CRUS', title: 'Cirrus Logic', roleHint: 'Audio / Mixed-Signal ICs' },
  { phrase: 'Skyworks', ticker: 'SWKS', title: 'Skyworks Solutions', roleHint: 'RF Semiconductors' },
  { phrase: 'Qorvo', ticker: 'QRVO', title: 'Qorvo Inc.', roleHint: 'RF Front-End Chips' },
  { phrase: 'Coherent Corp', ticker: 'COHR', title: 'Coherent Corp.', roleHint: 'Optical Transceivers / Lasers' },
  { phrase: 'Lumentum', ticker: 'LITE', title: 'Lumentum Holdings', roleHint: 'Optical / Photonic Components' },
  { phrase: 'Fabrinet', ticker: 'FN', title: 'Fabrinet', roleHint: 'Optical Packaging / EMS' },
  { phrase: 'Corning', ticker: 'GLW', title: 'Corning Inc.', roleHint: 'Specialty Glass / Fiber' },
  { phrase: 'Amphenol', ticker: 'APH', title: 'Amphenol Corp.', roleHint: 'Interconnects & Cables' },
  { phrase: 'TE Connectivity', ticker: 'TEL', title: 'TE Connectivity', roleHint: 'Connectors & Sensors' },
  { phrase: 'Vertiv', ticker: 'VRT', title: 'Vertiv Holdings', roleHint: 'Data Center Cooling & Power' },
  { phrase: 'Eaton', ticker: 'ETN', title: 'Eaton Corp.', roleHint: 'Electrical Power Systems' },
  { phrase: 'Flex Ltd', ticker: 'FLEX', title: 'Flex Ltd.', roleHint: 'Contract Manufacturing (EMS)' },
  { phrase: 'Jabil', ticker: 'JBL', title: 'Jabil Inc.', roleHint: 'Contract Manufacturing (EMS)' },
  { phrase: 'Celestica', ticker: 'CLS', title: 'Celestica Inc.', roleHint: 'Hardware / EMS Manufacturing' },
  { phrase: 'Sanmina', ticker: 'SANM', title: 'Sanmina Corp.', roleHint: 'Electronics Manufacturing (EMS)' },
  { phrase: 'Super Micro', ticker: 'SMCI', title: 'Super Micro Computer', roleHint: 'Server Rack Systems' },
  { phrase: 'Supermicro', ticker: 'SMCI', title: 'Super Micro Computer', roleHint: 'Server Rack Systems' },

  // Cloud, Data Centers, Enterprise Software & Payments
  { phrase: 'Amazon Web Services', ticker: 'AMZN', title: 'Amazon Web Services (AMZN)', roleHint: 'Cloud Infrastructure' },
  { phrase: 'AWS', ticker: 'AMZN', title: 'Amazon Web Services (AMZN)', roleHint: 'Cloud Infrastructure' },
  { phrase: 'Google Cloud', ticker: 'GOOGL', title: 'Google Cloud (GOOGL)', roleHint: 'Cloud Infrastructure' },
  { phrase: 'Microsoft Azure', ticker: 'MSFT', title: 'Microsoft Azure (MSFT)', roleHint: 'Cloud Infrastructure' },
  { phrase: 'Oracle Cloud', ticker: 'ORCL', title: 'Oracle Cloud (ORCL)', roleHint: 'Cloud Infrastructure' },
  { phrase: 'Equinix', ticker: 'EQIX', title: 'Equinix Inc.', roleHint: 'Data Center Colocation' },
  { phrase: 'Digital Realty', ticker: 'DLR', title: 'Digital Realty Trust', roleHint: 'Data Center Colocation' },
  { phrase: 'Cloudflare', ticker: 'NET', title: 'Cloudflare Inc.', roleHint: 'CDN & Edge Security' },
  { phrase: 'Akamai', ticker: 'AKAM', title: 'Akamai Technologies', roleHint: 'CDN & Edge Delivery' },
  { phrase: 'Twilio', ticker: 'TWLO', title: 'Twilio Inc.', roleHint: 'Communications API' },
  { phrase: 'Stripe', title: 'Stripe Inc.', roleHint: 'Payment Processing' },
  { phrase: 'Adyen', title: 'Adyen N.V.', roleHint: 'Payment Processing' },
  { phrase: 'Visa', ticker: 'V', title: 'Visa Inc.', roleHint: 'Payment Network' },
  { phrase: 'Mastercard', ticker: 'MA', title: 'Mastercard Inc.', roleHint: 'Payment Network' },

  // Auto, Aero, Materials, Logistics & Healthcare Supply
  { phrase: 'Bosch', title: 'Robert Bosch GmbH', roleHint: 'Automotive / Industrial Supplier' },
  { phrase: 'Denso', title: 'DENSO Corp.', roleHint: 'Automotive Systems Supplier' },
  { phrase: 'Magna International', ticker: 'MGA', title: 'Magna International', roleHint: 'Automotive Tier-1 Supplier' },
  { phrase: 'Aptiv', ticker: 'APTV', title: 'Aptiv PLC', roleHint: 'Vehicle Electrical Architecture' },
  { phrase: 'BorgWarner', ticker: 'BWA', title: 'BorgWarner Inc.', roleHint: 'Powertrain Components' },
  { phrase: 'Autoliv', ticker: 'ALV', title: 'Autoliv Inc.', roleHint: 'Automotive Safety Systems' },
  { phrase: 'Howmet Aerospace', ticker: 'HWM', title: 'Howmet Aerospace', roleHint: 'Aerospace Engine / Airframe Parts' },
  { phrase: 'Hexcel', ticker: 'HXL', title: 'Hexcel Corp.', roleHint: 'Carbon Fiber Composites' },
  { phrase: 'Safran', title: 'Safran S.A.', roleHint: 'Aerospace Engines & Equipment' },
  { phrase: 'MP Materials', ticker: 'MP', title: 'MP Materials Corp.', roleHint: 'Rare Earth Materials' },
  { phrase: 'Albemarle', ticker: 'ALB', title: 'Albemarle Corp.', roleHint: 'Lithium / Battery Materials' },
  { phrase: 'Linde', ticker: 'LIN', title: 'Linde plc', roleHint: 'Industrial Gases' },
  { phrase: 'Air Products', ticker: 'APD', title: 'Air Products & Chemicals', roleHint: 'Industrial Gases' },
  { phrase: 'UPS', ticker: 'UPS', title: 'United Parcel Service', roleHint: 'Logistics & Fulfillment' },
  { phrase: 'FedEx', ticker: 'FDX', title: 'FedEx Corp.', roleHint: 'Logistics & Fulfillment' },
  { phrase: 'Thermo Fisher', ticker: 'TMO', title: 'Thermo Fisher Scientific', roleHint: 'Biopharma / Lab Supply' },
  { phrase: 'West Pharmaceutical', ticker: 'WST', title: 'West Pharmaceutical Services', roleHint: 'Injectable Packaging' },
  { phrase: 'Lonza', title: 'Lonza Group', roleHint: 'Biologics CDMO' },

  // Major Hyperscalers, OEMs, Retailers & Carriers (Often Downstream or Strategic Partners)
  { phrase: 'Microsoft', ticker: 'MSFT', title: 'Microsoft Corp.' },
  { phrase: 'Amazon', ticker: 'AMZN', title: 'Amazon.com Inc.' },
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
  { phrase: 'Verizon', ticker: 'VZ', title: 'Verizon Communications' },
  { phrase: 'AT&T', ticker: 'T', title: 'AT&T Inc.' },
  { phrase: 'T-Mobile', ticker: 'TMUS', title: 'T-Mobile US' },
  { phrase: 'Boeing', ticker: 'BA', title: 'The Boeing Company' },
  { phrase: 'Lockheed Martin', ticker: 'LMT', title: 'Lockheed Martin' },
  { phrase: 'Tesla', ticker: 'TSLA', title: 'Tesla Inc.' },
  { phrase: 'Ford Motor', ticker: 'F', title: 'Ford Motor Co.' },
  { phrase: 'General Motors', ticker: 'GM', title: 'General Motors' },
  { phrase: 'McKesson', ticker: 'MCK', title: 'McKesson Corp.' },
  { phrase: 'Cardinal Health', ticker: 'CAH', title: 'Cardinal Health' },
  { phrase: 'Sony', ticker: 'SONY', title: 'Sony Group Corp.' },
];

const STRONG_SUPPLY_ANCHORS = [
  'sole source',
  'single source',
  'sole-source',
  'single-source',
  'foundry',
  'foundries',
  'wafer',
  'packaging and testing',
  'assembly and test',
  'osat',
  'hbm',
  'high bandwidth memory',
  'substrates',
  'contract manufacturers',
  'third-party manufacturers',
  'key suppliers',
  'primary supplier',
  'limited number of suppliers',
  'manufacturing partners',
  'outsourced manufacturing',
  'ems providers',
  'original design manufacturers',
  'hosted on',
  'cloud infrastructure',
  'accounted for approximately',
  'accounted for',
  '% of total revenue',
  '% of net sales',
  '% of consolidated revenue',
  '% of our revenue',
  'percent of total revenue',
  'percent of net sales',
  'concentration of credit risk',
  'major customers',
  'largest customer',
  'customer a',
  'customer b',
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
  'wafer',
  'fabricate',
  'fabrication',
  'packaging and testing',
  'assembly and test',
  'osat',
  'hbm',
  'high bandwidth memory',
  'substrates',
  'supply chain',
  'raw materials',
  'component suppliers',
  'manufacturing partners',
  'outsourced manufacturing',
  'primary supplier',
  'critical components',
  'rely on third-party',
  'depend on third-party',
  'sourced from',
  'cloud infrastructure',
  'hosted on',
  'colocation',
  'subcontractors',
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

function buildNameMatchers(records: SecTickerRecord[]): NameMatcher[] {
  const seen = new Set<string>();
  const matchers: NameMatcher[] = [];

  for (const alias of WELL_KNOWN_ALIASES) {
    const key = alias.phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    matchers.push({
      phrase: alias.phrase,
      regex: new RegExp(`\\b${escapeRegex(alias.phrase)}\\b`, 'i'),
      ticker: alias.ticker,
      title: alias.title,
      roleHint: alias.roleHint,
    });
  }

  const suffixRegex =
    /\b(inc\.?|incorporated|corp\.?|corporation|co\.?|company|ltd\.?|limited|plc|nv|n\.v\.|sa|s\.a\.|holdings?|group|international|technologies|systems)\b/gi;

  for (const rec of records.slice(0, 750)) {
    const cleaned = rec.title
      .replace(/[,/()]/g, ' ')
      .replace(suffixRegex, ' ')
      .replace(/\s+/g, ' ')
      .trim();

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
        try {
          fs.writeFileSync(TICKERS_CACHE_FILE, text, 'utf-8');
        } catch {
          // ignore read-only cache failures in serverless
        }
      }
    } catch {
      rawJson = null;
    } finally {
      clearTimeout(timeout);
    }
  }

  if (!rawJson) return null;

  const records = Object.values(rawJson);
  const byTicker = new Map<
    string,
    { cik10: string; cikNum: string; ticker: string; title: string; rank: number }
  >();
  const byCik10 = new Map<
    string,
    { cik10: string; cikNum: string; ticker: string; title: string; rank: number }
  >();

  records.forEach((rec, idx) => {
    const ticker = String(rec.ticker ?? '').trim().toUpperCase();
    if (!ticker) return;
    const cikNum = String(rec.cik_str);
    const cik10 = cikNum.padStart(10, '0');
    const entry = { cik10, cikNum, ticker, title: rec.title, rank: idx };
    byTicker.set(ticker, entry);
    if (!byCik10.has(cik10)) byCik10.set(cik10, entry);
  });

  companyIndexCache = {
    byTicker,
    byCik10,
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
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as SecScanResult;
    if ((parsed.scannerVersion ?? 1) < SCANNER_VERSION) return null;
    return parsed;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;|&#38;/gi, '&')
    .replace(/&quot;|&#34;|&rdquo;|&ldquo;|&#8220;|&#8221;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;|&#8217;|&#8216;/gi, "'")
    .replace(/&mdash;|&ndash;|&#8212;|&#8211;/gi, '—')
    .replace(/&#\d+;/g, ' ')
    .replace(/&[a-z]+;/gi, ' ');
}

function htmlToParagraphs(html: string): string[] {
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
      if (line.length < 85 || line.length > 1500) return false;
      const alphaCount = (line.match(/[a-zA-Z]/g) ?? []).length;
      return alphaCount / line.length >= 0.55;
    });
}

const BRAND_SEARCH_OVERRIDES: Record<string, string> = {
  GOOGL: 'Google',
  GOOG: 'Google',
  META: 'Meta',
  AMZN: 'Amazon',
  MSFT: 'Microsoft',
  AAPL: 'Apple',
  TSLA: 'Tesla',
  NVDA: 'NVIDIA',
  AMD: 'AMD',
  INTC: 'Intel',
  QCOM: 'Qualcomm',
  AVGO: 'Broadcom',
  WMT: 'Walmart',
  COST: 'Costco',
  TGT: 'Target',
  HD: 'Home Depot',
  F: 'Ford',
  GM: 'General Motors',
  BA: 'Boeing',
};

function getSearchBrandName(rawName: string, symbol?: string): string {
  if (symbol && BRAND_SEARCH_OVERRIDES[symbol.toUpperCase()]) {
    return BRAND_SEARCH_OVERRIDES[symbol.toUpperCase()];
  }
  return rawName
    .replace(
      /,?\s*\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|n\.v|nv|holdings?|group|platforms?)\b\.?/gi,
      ''
    )
    .replace(/\/[a-z]{2}\b/gi, '')
    .replace(/\.com\b/gi, '')
    .replace(/[.,;:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferRoleFromText(text: string, fallback?: string): string {
  const l = text.toLowerCase();
  if (/\b(foundry|foundries|wafer|fabricat)/.test(l)) return 'Foundry / Wafer Fab';
  if (/\b(packaging and test|assembly and test|osat|chip packaging)/.test(l)) return 'Packaging & Test (OSAT)';
  if (/\b(hbm|high bandwidth memory|dram|nand|memory)/.test(l)) return 'Memory / Storage Supplier';
  if (/\b(contract manufactur|ems|odm|assembly partner)/.test(l)) return 'Contract Manufacturer';
  if (/\b(lithography|wafer fab equipment|deposition|etch)/.test(l)) return 'Semiconductor Equipment';
  if (/\b(cloud|aws|azure|google cloud|data center|colocation)/.test(l)) return 'Cloud / Data Center Infra';
  if (/\b(battery|lithium|cathode|cell)/.test(l)) return 'Battery / Materials Supplier';
  if (/\b(optical|transceiver|laser|photonic|fiber)/.test(l)) return 'Optical / Photonics Supplier';
  if (/\b(rare earth|magnet|aluminum|steel|silicon|chemical|gas)/.test(l)) return 'Raw Materials Supplier';
  if (/\b(logistics|freight|shipping|fulfillment)/.test(l)) return 'Logistics & Fulfillment';
  return fallback || 'Disclosed Supplier';
}

function inferDependencyFromText(text: string, exposurePct?: number): SupplyChainDependency {
  if (typeof exposurePct === 'number' && exposurePct >= 15) return 'high';
  if (
    /\b(sole[- ]source|single[- ]source|sole supplier|primary supplier|limited number of suppliers|substantially all|largest customer)\b/i.test(
      text
    )
  ) {
    return 'high';
  }
  return 'medium';
}

function extractRevenueExposure(text: string): { label?: string; pct?: number } {
  const m =
    /(?:accounted\s+for|represented|comprised)\s+(?:approximately\s+|about\s+|roughly\s+|over\s+|more\s+than\s+)?(\d{1,2}(?:\.\d+)?)\s*%/i.exec(
      text
    ) ??
    /(\d{1,2}(?:\.\d+)?)\s*%\s*(?:of\s+(?:our\s+|total\s+|consolidated\s+)?(?:net\s+)?(?:revenue|revenues|net\s+sales|sales))/i.exec(
      text
    );
  if (!m) return {};
  const num = Number.parseFloat(m[1]);
  return {
    label: `~${m[1]}% of supplier rev`,
    pct: Number.isFinite(num) ? num : undefined,
  };
}

interface EftsHit {
  _id?: string;
  _source?: {
    ciks?: string[];
    display_names?: string[];
    form?: string;
    file_date?: string;
    adsh?: string;
  };
}

async function querySecEfts(query: string): Promise<EftsHit[]> {
  const startDt = new Date();
  startDt.setMonth(startDt.getMonth() - 24);
  const startStr = startDt.toISOString().slice(0, 10);
  const endStr = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  const url = `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(
    query
  )}&dateRange=custom&startdt=${startStr}&enddt=${endStr}&forms=10-K,20-F`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8500);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: SEC_HEADERS });
    if (!res.ok) return [];
    const data = (await res.json()) as { hits?: { hits?: EftsHit[] } };
    return data.hits?.hits ?? [];
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

interface ReverseCandidate {
  cik10: string;
  cikNum: string;
  ticker: string;
  name: string;
  rank: number;
  filingDate: string;
  filingUrl: string;
  priorityScore: number;
}

/**
 * Institutional "Reverse 10-K" Supplier Discovery (Bloomberg SPLC method):
 * Searches OTHER public companies' recent 10-K / 20-F filings on SEC EDGAR
 * that explicitly disclose the focal company as a major customer / revenue source,
 * then verifies the exact sentence/paragraph inside the supplier's filing to eliminate false positives.
 */
async function discoverReverseSecSuppliers(
  focalSymbol: string,
  focalName: string,
  focalCik10: string,
  index: SecCompanyIndex | null
): Promise<SecDiscoveredSupplier[]> {
  const brand = getSearchBrandName(focalName, focalSymbol);
  if (!brand || brand.length < 3) return [];

  // Run 4 targeted SEC EFTS queries in 2 polite pairs to respect SEC rate limits
  const [exactSalesHits, exactAcctHits] = await Promise.all([
    querySecEfts(`"sales to ${brand}"`),
    querySecEfts(`"${brand} accounted for"`),
  ]);
  await sleep(160);
  const [largestCustHits, largestRevHits] = await Promise.all([
    querySecEfts(`"${brand}" "our largest customer"`),
    querySecEfts(`"${brand}" "largest customer" "net revenue"`),
  ]);

  const byCik = new Map<string, ReverseCandidate>();

  const collectHits = (hits: EftsHit[], queryWeight: number) => {
    for (const hit of hits) {
      const src = hit._source;
      const rawCik = src?.ciks?.[0];
      if (!rawCik) continue;
      const cik10 = rawCik.padStart(10, '0');
      if (cik10 === focalCik10) continue;

      const idxEntry = index?.byCik10.get(cik10);
      if (!idxEntry) continue; // Focus on actively traded public companies in SEC index

      const idParts = (hit._id ?? '').split(':');
      const accessionClean = (src?.adsh ?? idParts[0] ?? '').replace(/-/g, '');
      const docName = idParts[1];
      if (!accessionClean || !docName) continue;

      const filingUrl = `https://www.sec.gov/Archives/edgar/data/${idxEntry.cikNum}/${accessionClean}/${docName}`;
      const filingDate = src?.file_date ?? 'Recent';

      const existing = byCik.get(cik10);
      if (!existing) {
        byCik.set(cik10, {
          cik10,
          cikNum: idxEntry.cikNum,
          ticker: idxEntry.ticker,
          name: idxEntry.title,
          rank: idxEntry.rank,
          filingDate,
          filingUrl,
          priorityScore: queryWeight,
        });
      } else {
        const nextPriority = Math.max(existing.priorityScore, queryWeight) + 1;
        if (filingDate > existing.filingDate) {
          byCik.set(cik10, {
            ...existing,
            filingDate,
            filingUrl,
            priorityScore: nextPriority,
          });
        } else {
          existing.priorityScore = nextPriority;
        }
      }
    }
  };

  collectHits(exactSalesHits, 10);
  collectHits(exactAcctHits, 9);
  collectHits(largestCustHits, 7);
  collectHits(largestRevHits, 6);

  // Rank candidates: highest query signal first, then larger/established companies (lower SEC rank)
  const topCandidates = Array.from(byCik.values())
    .sort((a, b) => {
      if (a.priorityScore !== b.priorityScore) return b.priorityScore - a.priorityScore;
      return a.rank - b.rank;
    })
    .slice(0, 14);

  if (topCandidates.length === 0) return [];

  const escapedBrand = escapeRegex(brand);
  const brandRegex = new RegExp(`\\b${escapedBrand}\\b`, 'i');

  // Strict sentence-level proof that <brand> is a CUSTOMER / BUYER of the filer
  const directCustomerProofRegex = new RegExp(
    `(?:(?:direct\\s+)?(?:net\\s+)?sales\\s+to\\s+[^.;]{0,60}\\b${escapedBrand}\\b` +
      `|revenues?\\s+from\\s+[^.;]{0,50}\\b${escapedBrand}\\b` +
      `|\\b${escapedBrand}\\b[^.;]{0,240}\\b(?:accounted\\s+for|represented|comprised)\\b` +
      `|\\b${escapedBrand}\\b[^.;]{0,80}\\b(?:is|was|remains|has\\s+been)\\s+(?:our\\s+)?(?:single\\s+)?(?:largest|biggest|top|major|primary|significant)\\s+customer` +
      `|(?:our\\s+)?(?:single\\s+)?(?:largest|top|major|significant)\\s+customer\\s*(?:is|was|,|\\()\\s*[^.;]{0,45}\\b${escapedBrand}\\b` +
      `|(?:supply|manufacturing|foundry|packaging)\\s+agreement\\s+with\\s+[^.;]{0,40}\\b${escapedBrand}\\b` +
      `|(?:supplier|vendor)\\s+to\\s+[^.;]{0,40}\\b${escapedBrand}\\b)`,
    'i'
  );

  // Reject sentences where the filer is actually BUYING / RESELLING focal company's products or using its platform
  const reverseDirectionRejectRegex = new RegExp(
    `(?:(?:purchase|purchased|purchases|buy|bought|procure|sourced|supplied|resell|reselling|distribute|distributing|equipped\\s+with|powered\\s+by|based\\s+on|built\\s+on|integrating)[^.;]{0,55}\\b${escapedBrand}\\b` +
      `|\\b${escapedBrand}\\b[^.;]{0,40}\\b(?:is|was|as)\\s+(?:our|a)\\s+(?:sole|single|primary|key|major|principal)\\s+(?:supplier|vendor)` +
      `|\\b${escapedBrand}\\b\\s+(?:app\\s+store|pay|id|ios|gpu|gpus|chips?|processors?|servers?|cloud|aws|azure)\\b` +
      `|\\b(?:apple\\s+app\\s+store|google\\s+play|apple\\s+pay|amazon\\s+web\\s+services)\\b)`,
    'i'
  );

  const verified: SecDiscoveredSupplier[] = [];
  const batchSize = 3;

  for (let i = 0; i < topCandidates.length; i += batchSize) {
    if (i > 0) await sleep(180);
    const batch = topCandidates.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (cand): Promise<SecDiscoveredSupplier | null> => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 9500);
        try {
          const res = await fetch(cand.filingUrl, {
            signal: controller.signal,
            headers: SEC_HEADERS,
          });
          if (!res.ok) return null;
          const html = await res.text();
          const bounded = html.length > 10_000_000 ? html.slice(0, 10_000_000) : html;
          const paragraphs = htmlToParagraphs(bounded);

          let bestQuote: string | null = null;
          let bestExposure: { label?: string; pct?: number } = {};
          let bestScore = 0;

          for (const para of paragraphs) {
            if (!brandRegex.test(para)) continue;
            if (/\b(compete\s+with|competitors?\s+include|competitive\s+landscape)\b/i.test(para)) {
              continue;
            }

            // Check sentence-level co-occurrence so we don't confuse unrelated sentences
            const sentences = para.split(/(?<=[.!?])\s+/);
            for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
              const sent = sentences[sIdx];
              if (!brandRegex.test(sent)) continue;
              if (reverseDirectionRejectRegex.test(sent)) continue;

              // Check single sentence first, or pair with next sentence for 2-sentence disclosures
              const windowText =
                sIdx + 1 < sentences.length && sent.length < 220
                  ? `${sent} ${sentences[sIdx + 1]}`
                  : sent;

              const matchesDirectSingle = directCustomerProofRegex.test(sent);
              const matchesDirectWindow = !matchesDirectSingle && directCustomerProofRegex.test(windowText);
              if (!matchesDirectSingle && !matchesDirectWindow) continue;

              // Re-check reverse rejection on window if using 2 sentences
              if (matchesDirectWindow && reverseDirectionRejectRegex.test(windowText)) continue;

              const exp = extractRevenueExposure(matchesDirectSingle ? sent : windowText);
              const score = (matchesDirectSingle ? 12 : 8) + (exp.pct ? 6 : 0);
              if (score > bestScore) {
                bestScore = score;
                bestExposure = exp;
                bestQuote = para;
              }
            }
          }

          if (!bestQuote) return null;

          const aliasMeta = WELL_KNOWN_ALIASES.find(
            (a) => a.ticker?.toUpperCase() === cand.ticker.toUpperCase()
          );

          return {
            id: `rev_${focalSymbol}_${cand.ticker}`,
            name: cand.name,
            symbol: cand.ticker,
            cik: cand.cik10,
            role: aliasMeta?.roleHint || inferRoleFromText(bestQuote),
            dependencyHint: inferDependencyFromText(bestQuote, bestExposure.pct),
            exposureHint: bestExposure.label,
            evidenceSource: 'reverse_10k',
            filingDate: cand.filingDate,
            filingUrl: cand.filingUrl,
            quote: bestQuote.length > 420 ? `${bestQuote.slice(0, 417).trimEnd()}…` : bestQuote,
          };
        } catch {
          return null;
        } finally {
          clearTimeout(timeout);
        }
      })
    );

    for (const item of batchResults) {
      if (item) verified.push(item);
    }
  }

  return verified.sort((a, b) => {
    const aPct = a.exposureHint ? Number.parseFloat(a.exposureHint.replace(/[^0-9.]/g, '')) || 0 : 0;
    const bPct = b.exposureHint ? Number.parseFloat(b.exposureHint.replace(/[^0-9.]/g, '')) || 0 : 0;
    return bPct - aPct;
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

  // Run focal 10-K download + Reverse SEC 10-K Supplier Discovery in parallel!
  const fetchFocalHtml = async (): Promise<string> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 16000);
    try {
      const res = await fetch(submission.latest10KUrl!, {
        signal: controller.signal,
        headers: SEC_HEADERS,
      });
      if (!res.ok) {
        throw new Error(`SEC EDGAR returned HTTP ${res.status} while fetching the 10-K.`);
      }
      return await res.text();
    } finally {
      clearTimeout(timeout);
    }
  };

  const [html, reverseSuppliers] = await Promise.all([
    fetchFocalHtml(),
    discoverReverseSecSuppliers(clean, submission.name, submission.cik10, index),
  ]);

  const boundedHtml = html.length > 16_000_000 ? html.slice(0, 16_000_000) : html;
  const paragraphs = htmlToParagraphs(boundedHtml);
  const matchers = index?.nameMatchers ?? [];
  const focalBrandLower = getSearchBrandName(submission.name, clean).toLowerCase();

  interface ScoredCandidate {
    direction: 'upstream' | 'downstream';
    score: number;
    matchedKeywords: string[];
    text: string;
    detectedEntities: Array<{ name: string; symbol?: string; roleHint?: string }>;
  }

  const scored: ScoredCandidate[] = [];
  const seenPrefixes = new Set<string>();

  for (const para of paragraphs) {
    const lower = para.toLowerCase();
    const upHits = UPSTREAM_KEYWORDS.filter((kw) => lower.includes(kw));
    const downHits = DOWNSTREAM_KEYWORDS.filter((kw) => lower.includes(kw));

    if (upHits.length === 0 && downHits.length === 0) continue;

    const prefix = lower.slice(0, 90);
    if (seenPrefixes.has(prefix)) continue;
    seenPrefixes.add(prefix);

    const detectedMap = new Map<string, { name: string; symbol?: string; roleHint?: string }>();
    for (const m of matchers) {
      if (m.ticker && m.ticker === clean) continue;
      if (focalBrandLower.length >= 4 && m.phrase.toLowerCase() === focalBrandLower) continue;
      if (m.regex.test(para)) {
        const dedupKey = m.ticker ?? m.title.toLowerCase();
        if (!detectedMap.has(dedupKey)) {
          detectedMap.set(dedupKey, {
            name: m.title,
            symbol: m.ticker,
            roleHint: m.roleHint,
          });
        }
      }
    }

    const detectedEntities = Array.from(detectedMap.values()).slice(0, 6);
    const hasPercent = /\b\d{1,2}(?:\.\d+)?%|\bten percent|\b10%\b/i.test(para);
    const hasStrongAnchor = STRONG_SUPPLY_ANCHORS.some((anchor) => lower.includes(anchor));
    const isCompetitionParagraph =
      /\b(competitors?|compete with|competing|competitive landscape|we compete|rivals|products consisting of .* include such as)\b/i.test(
        para
      );

    if (isCompetitionParagraph && !hasStrongAnchor) continue;
    if (detectedEntities.length >= 4 && !hasStrongAnchor) continue;

    const strongUpBoost =
      /\b(sole[- ]source|single[- ]source|foundry|foundries|wafer|packaging and testing|assembly and test|osat|hbm|contract manufactur|third-party manufactur|key suppliers?|limited number of suppliers)\b/i.test(
        para
      )
        ? 6
        : 0;

    const strongDownBoost =
      /\b(accounted for .*%|% of (?:total |consolidated |our )?(?:revenue|net sales)|customer [a-d]\b|concentration of credit risk|largest customer)\b/i.test(
        para
      )
        ? 7
        : 0;

    const entityBoost = Math.min(5, detectedEntities.length * 1.8);
    const upScore = upHits.length * 3 + strongUpBoost + entityBoost + (hasPercent ? 1.5 : 0);
    const downScore = downHits.length * 3 + strongDownBoost + entityBoost + (hasPercent ? 2.5 : 0);

    const direction: 'upstream' | 'downstream' = downScore > upScore ? 'downstream' : 'upstream';
    const matchedKeywords = direction === 'downstream' ? downHits : upHits;
    const score = Math.max(upScore, downScore);

    if (score >= 4 && matchedKeywords.length > 0) {
      scored.push({
        direction,
        score,
        matchedKeywords: matchedKeywords.slice(0, 4),
        text: para.length > 620 ? `${para.slice(0, 617).trimEnd()}…` : para,
        detectedEntities,
      });
    }
  }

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

  // Build unified Discovered Upstream Suppliers list:
  // 1) Reverse-10K verified suppliers (other companies disclosing focal company as customer)
  // 2) Named upstream suppliers explicitly found inside the focal company's own 10-K
  const discoveredMap = new Map<string, SecDiscoveredSupplier>();
  for (const rev of reverseSuppliers) {
    const key = rev.symbol?.toUpperCase() ?? rev.name.toLowerCase();
    discoveredMap.set(key, rev);
  }

  for (const ex of topUpstream) {
    for (const ent of ex.detectedEntities) {
      const key = ent.symbol?.toUpperCase() ?? ent.name.toLowerCase();
      if (discoveredMap.has(key)) continue;
      discoveredMap.set(key, {
        id: `focal_${clean}_${key.replace(/[^a-z0-9]/gi, '_')}`,
        name: ent.name,
        symbol: ent.symbol,
        role: ent.roleHint || inferRoleFromText(ex.text),
        dependencyHint: inferDependencyFromText(ex.text),
        evidenceSource: 'focal_10k',
        filingDate: submission.latest10KDate ?? 'Unknown',
        filingUrl: submission.latest10KUrl,
        quote: ex.text,
      });
    }
  }

  // Aggregate detected entities across all excerpts
  const entityAgg = new Map<string, SecDetectedEntity>();
  for (const ex of excerpts) {
    for (const ent of ex.detectedEntities) {
      const key = ent.symbol?.toUpperCase() ?? ent.name.toLowerCase();
      const existing = entityAgg.get(key);
      if (existing) {
        existing.mentionCount += 1;
      } else {
        entityAgg.set(key, {
          name: ent.name,
          symbol: ent.symbol,
          roleHint: ent.roleHint,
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
    scannerVersion: SCANNER_VERSION,
    discoveredSuppliers: Array.from(discoveredMap.values()),
    excerpts,
    detectedEntities: Array.from(entityAgg.values()).sort(
      (a, b) => b.mentionCount - a.mentionCount
    ),
  };

  try {
    ensureSecCacheDir();
    fs.writeFileSync(getScanCachePath(clean), JSON.stringify(result, null, 2), 'utf-8');
  } catch {
    // ignore cache write failures in serverless
  }
  return result;
}
