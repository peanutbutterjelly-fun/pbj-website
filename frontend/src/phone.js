// A phone number with its country code. It is saved as one line of text, like "+91 98200 12345".
export const DIAL_CODES = [["+91", "IN"], ["+971", "AE"], ["+966", "SA"], ["+974", "QA"], ["+65", "SG"], ["+44", "GB"], ["+1", "US/CA"], ["+61", "AU"], ["+49", "DE"], ["+33", "FR"]];
const HOME = "+91"; // Mumbai first

/** A saved number as { code, number }. A code that isn't in the list stays with the number ("Other"), so nothing is lost. */
export function splitPhone(saved) {
  const v = String(saved || "").trim();
  if (!v) return { code: HOME, number: "" };
  if (!v.startsWith("+")) return { code: HOME, number: v };
  const known = [...DIAL_CODES].sort((a, b) => b[0].length - a[0].length).find(([c]) => v === c || v.startsWith(c + " ") || v.startsWith(c + "-"));
  return known ? { code: known[0], number: v.slice(known[0].length).replace(/^[\s-]+/, "") } : { code: "", number: v };
}

/** Back to one line. No number means nothing is saved (never a code on its own); a number typed with its own + is kept as typed. */
export function joinPhone(code, number) {
  const n = String(number || "").trim();
  if (!n) return "";
  return n.startsWith("+") || !code ? n.slice(0, 40) : `${code} ${n}`.slice(0, 40);
}

/** Enough digits to ring someone (the code doesn't count). */
export const canRing = (number) => String(number || "").replace(/\D/g, "").length >= 7;
export const NEED_NUMBER = "Add your number for us to reach out.";
