export type ParsedStat = {
  prefix: string;
  number: number | null;
  decimals: number;
  decimalSep: "." | ",";
  suffix: string;
};

const STAT_PATTERN = /^(\D*?)(\d+(?:[.,]\d+)?)(.*)$/s;

export function parseStatValue(value: string): ParsedStat {
  const match = value.match(STAT_PATTERN);
  if (!match) {
    return {
      prefix: "",
      number: null,
      decimals: 0,
      decimalSep: ".",
      suffix: value,
    };
  }

  const [, prefix, rawNumber, suffix] = match;
  const decimalSep: "." | "," = rawNumber.includes(",") ? "," : ".";
  const normalized = rawNumber.replace(",", ".");
  const parts = normalized.split(".");
  const decimals = parts.length === 2 ? parts[1].length : 0;
  const parsed = Number.parseFloat(normalized);

  if (!Number.isFinite(parsed)) {
    return {
      prefix: "",
      number: null,
      decimals: 0,
      decimalSep: ".",
      suffix: value,
    };
  }

  return {
    prefix,
    number: parsed,
    decimals,
    decimalSep,
    suffix,
  };
}

export function formatStat(value: number, decimals: number, decimalSep: "." | ","): string {
  const fixed = value.toFixed(decimals);
  return decimalSep === "," ? fixed.replace(".", ",") : fixed;
}
