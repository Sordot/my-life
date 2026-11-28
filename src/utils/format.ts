import type { BillingCycle, SubscriptionItem } from '../../shared/types';

export function formatCurrency(value: number | undefined, decimals = 2): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatCompactCurrency(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function formatSignedCurrency(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${formatCurrency(Math.abs(value))}`;
}

export function formatSignedPercent(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function normalizeToMonthly(amount: number, cycle: BillingCycle): number {
  if (cycle === 'yearly') return amount / 12;
  if (cycle === 'quarterly') return amount / 3;
  return amount;
}

export interface MonthlyBudgetSummary {
  fixedMonthly: number;
  utilityMinMonthly: number;
  utilityMaxMonthly: number;
  utilityAvgMonthly: number;
  totalMinMonthly: number;
  totalMaxMonthly: number;
  totalAvgMonthly: number;
  hasRange: boolean;
  activeCount: number;
}

export function calculateMonthlyBudget(items: SubscriptionItem[]): MonthlyBudgetSummary {
  let fixedMonthly = 0;
  let utilityMinMonthly = 0;
  let utilityMaxMonthly = 0;
  let hasRange = false;
  let activeCount = 0;

  for (const item of items) {
    if (!item.active) continue;
    activeCount += 1;

    if (item.kind === 'subscription') {
      fixedMonthly += normalizeToMonthly(item.amount ?? 0, item.cycle);
    } else if (item.costMode === 'range') {
      const min = normalizeToMonthly(item.minAmount ?? 0, item.cycle);
      const max = normalizeToMonthly(item.maxAmount ?? item.minAmount ?? 0, item.cycle);
      utilityMinMonthly += min;
      utilityMaxMonthly += Math.max(min, max);
      if (max > min) hasRange = true;
    } else {
      const avg = normalizeToMonthly(item.amount ?? 0, item.cycle);
      utilityMinMonthly += avg;
      utilityMaxMonthly += avg;
    }
  }

  const utilityAvgMonthly = (utilityMinMonthly + utilityMaxMonthly) / 2;
  return {
    fixedMonthly,
    utilityMinMonthly,
    utilityMaxMonthly,
    utilityAvgMonthly,
    totalMinMonthly: fixedMonthly + utilityMinMonthly,
    totalMaxMonthly: fixedMonthly + utilityMaxMonthly,
    totalAvgMonthly: fixedMonthly + utilityAvgMonthly,
    hasRange,
    activeCount,
  };
}

export function formatOrdinalDay(day: number | undefined): string {
  if (!day) return 'Flexible';
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function getDueDateMeta(dueDate?: string): {
  label: string;
  tone: 'urgent' | 'attention' | 'info' | 'neutral';
} | null {
  if (!dueDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueDate);
  if (!match) return { label: dueDate, tone: 'neutral' };

  const due = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((due.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));

  if (diff < 0) {
    const days = Math.abs(diff);
    return {
      label: days === 1 ? 'Overdue 1d' : `Overdue ${days}d`,
      tone: 'urgent',
    };
  }
  if (diff === 0) return { label: 'Due today', tone: 'attention' };
  if (diff === 1) return { label: 'Tomorrow', tone: 'info' };
  if (diff <= 6) {
    return {
      label: due.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
      tone: 'neutral',
    };
  }
  return {
    label: due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    tone: 'neutral',
  };
}

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Not refreshed yet';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}
