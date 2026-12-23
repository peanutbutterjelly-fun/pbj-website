// A phone number with its country code. It is saved as one line of text, like "+91 98200 12345".
export const DIAL_CODES = [["+91", "IN"], ["+971", "AE"], ["+966", "SA"], ["+974", "QA"], ["+65", "SG"], ["+44", "GB"], ["+1", "US/CA"], ["+61", "AU"], ["+49", "DE"], ["+33", "FR"]];
const HOME = "+91"; // Mumbai first
const digits = (v) => String(v || "").replace(/\D/g, "");
/** 0091… is another way to write +91… */
const tidy = (v) => String(v || "").trim().replace(/^\(?00/, "+");
/** An Indian number typed with its 0 or 91 in front (or both ways of spacing it), down to the ten digits; anything else as typed. */
const indian = (n) => { const d = digits(n); return /^(91|0)[6-9]\d{9}$/.test(d) ? d.slice(-10) : n; };

/** A saved number as { code, number }. A number whose country can't be told stays whole under "Other" (code ""), so nothing is guessed or lost. */
export function splitPhone(saved) {
  const v = tidy(saved);
  if (!v) return { code: HOME, number: "" };
  if (v.startsWith("+")) {
    const known = DIAL_CODES.map(([c]) => c).find((c) => v.startsWith(c)); // no country's code starts another's
    return known ? { code: known, number: v.slice(known.length).replace(/^[\s-]+/, "") } : { code: "", number: v };
  }
  const n = indian(v);
  return digits(n).length === 10 ? { code: HOME, number: n } : { code: "", number: v };
}

/** Back to one line. No number means nothing is saved (never a code on its own); a number typed with its own + (or 00) is kept as typed. */
export function joinPhone(code, number) {
  const n = tidy(number);
  if (!n) return "";
  return (n.startsWith("+") || !code ? n : `${code} ${code === HOME ? indian(n) : n}`).slice(0, 40);
}

/** Enough digits to ring someone (the country code doesn't count). Takes the whole number, as saved. */
export const canRing = (phone) => digits(splitPhone(phone).number).length >= 7;
/** Under "Other" the country code has to be typed with the number. */
export const needsCode = (code, number) => !code && digits(number) !== "" && !tidy(number).startsWith("+");
export const NEED_NUMBER = "Add your number for us to reach out.";
export const NEED_CODE = "Start with the country code, like +7.";

/** Keeps letters out of a phone box, typed or pasted: only digits, spaces and + ( ) - stay, and the cursor stays where it was. */
export function numbersOnly(input) {
  const clean = (v) => v.replace(/[^\d+() -]/g, "");
  input?.addEventListener("input", () => {
    const v = input.value, c = clean(v);
    if (c === v) return;
    const at = clean(v.slice(0, input.selectionStart ?? v.length)).length;
    input.value = c;
    input.setSelectionRange(at, at);
  });
}
