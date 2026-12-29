import { getCurrentLocale, localUnits } from "./locale";

export const statNumber = (stats, key) => {
  const raw = stats?.[key]?.value;
  if (raw === null || raw === undefined || raw === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
};

// The server writes numbers the American way, 2,723 and 7.5%.
export const localNumber = (text, locale = getCurrentLocale()) =>
  String(text).replace(/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\d.,:])/, (number) => {
    const digits = (number.split(".")[1] || "").length;
    return Number(number.replaceAll(",", "")).toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  });

export const statDisplay = (stats, key, fallback = "-") =>
  localUnits(localNumber(stats?.[key]?.displayValue || fallback));
