const UNICODE_FRACTIONS: Record<string, string> = {
  '¼': '1/4',
  '½': '1/2',
  '¾': '3/4',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
};

const NICE_FRACTIONS: Array<[number, string]> = [
  [1 / 8, '1/8'],
  [1 / 4, '1/4'],
  [1 / 3, '1/3'],
  [3 / 8, '3/8'],
  [1 / 2, '1/2'],
  [5 / 8, '5/8'],
  [2 / 3, '2/3'],
  [3 / 4, '3/4'],
  [7 / 8, '7/8'],
];

function normalizeUnicodeFractions(input: string): string {
  let out = input;
  for (const [glyph, ascii] of Object.entries(UNICODE_FRACTIONS)) {
    // Handle mixed like "1½" -> "1 1/2"
    out = out.replace(new RegExp(`(\\d)${glyph}`, 'g'), `$1 ${ascii}`);
    out = out.replace(new RegExp(glyph, 'g'), ascii);
  }
  return out;
}

function parseNumberToken(token: string): number | null {
  const trimmed = token.trim();
  // Mixed fraction: "1 1/2"
  const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(trimmed);
  if (mixed) {
    const den = Number(mixed[3]);
    if (!den) return null;
    return Number(mixed[1]) + Number(mixed[2]) / den;
  }
  // Simple fraction: "3/4"
  const frac = /^(\d+)\/(\d+)$/.exec(trimmed);
  if (frac) {
    const den = Number(frac[2]);
    if (!den) return null;
    return Number(frac[1]) / den;
  }
  // Decimal or integer
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  return null;
}

export function formatCookingNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const whole = Math.floor(value + 1e-6);
  const rem = value - whole;

  if (rem < 0.04) {
    return String(whole);
  }
  if (rem > 0.96) {
    return String(whole + 1);
  }

  for (const [fracVal, fracStr] of NICE_FRACTIONS) {
    if (Math.abs(rem - fracVal) < 0.035) {
      return whole > 0 ? `${whole} ${fracStr}` : fracStr;
    }
  }

  return Number(value.toFixed(2)).toString();
}

/**
 * Scales leading cooking quantities cleanly while preserving units/notes:
 * - "1/2 cup" x 2 -> "1 cup"
 * - "1 1/2 tbsp" x 2 -> "3 tbsp"
 * - "2-3 cloves" x 2 -> "4-6 cloves"
 * - "3/4 tsp" x 0.5 -> "3/8 tsp"
 * - "pinch" x 2 -> "pinch"
 */
export function scaleQuantity(raw: string | undefined, multiplier: number): string | undefined {
  if (!raw || !raw.trim()) return raw;
  if (multiplier === 1) return raw;

  const normalized = normalizeUnicodeFractions(raw.trim());

  // Range at start: "2-3 tbsp" or "1/2 - 1 cup"
  const rangeMatch =
    /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s*([-–—]|to)\s*(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(.*)$/i.exec(
      normalized
    );
  if (rangeMatch) {
    const a = parseNumberToken(rangeMatch[1]);
    const b = parseNumberToken(rangeMatch[3]);
    if (a !== null && b !== null) {
      const sep = rangeMatch[2].toLowerCase() === 'to' ? ' to ' : rangeMatch[2];
      return `${formatCookingNumber(a * multiplier)}${sep}${formatCookingNumber(
        b * multiplier
      )}${rangeMatch[4]}`;
    }
  }

  // Single number/fraction at start: "1 1/2 tbsp", "3/4 cup", "4 cloves"
  const singleMatch = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(.*)$/.exec(normalized);
  if (singleMatch) {
    const num = parseNumberToken(singleMatch[1]);
    if (num !== null) {
      return `${formatCookingNumber(num * multiplier)}${singleMatch[2]}`;
    }
  }

  return raw;
}

export function scaleServings(raw: string | undefined, multiplier: number): string | undefined {
  return scaleQuantity(raw, multiplier);
}

/** Splits freeform recipe instructions into clean numbered steps for Cook Mode */
export function parseInstructionSteps(instructions: string): string[] {
  const trimmed = instructions.trim();
  if (!trimmed) return [];

  const lines = trimmed
    .split(/\r?\n+/)
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[-•*])\s*/, '').trim())
    .filter(Boolean);

  if (lines.length > 1) return lines;

  // Single block of text: split on sentence boundaries if reasonably long
  if (lines[0].length > 140) {
    const sentences = lines[0]
      .split(/(?<=[.!?])\s+(?=[A-Z])/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentences.length > 1) return sentences;
  }

  return lines;
}
