export function check(ok, message = "Invalid request", status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
export function field(v, name = "Value", max = 120) {
  check(
    typeof v === "string" &&
      v.trim().length > 0 &&
      v.length <= max &&
      !v.includes("\0"),
    name + " is required (up to " + max + " characters).",
  );
  return v.trim();
}
export function count(n, min = 1, max = 1000000) {
  check(
    ["number", "string"].includes(typeof n) &&
      /^-?\d+$/.test(String(n)) &&
      Number.isInteger(+n) &&
      +n >= min &&
      +n <= max,
    "Quantity must be a whole number from " + min + " to " + max + ".",
  );
  return +n;
}
export function amount(v) {
  check(
    ["number", "string"].includes(typeof v) &&
      /^\d{1,8}(\.\d{1,2})?$/.test(String(v)) &&
      +v <= 20000000,
    "Enter a non-negative INR amount with up to two decimal places.",
  );
  const [r, p = ""] = String(v).split(".");
  return Number(r) * 100 + Number(p.padEnd(2, "0"));
}
export function date(v) {
  const d = new Date(v + "T00:00:00+05:30");
  check(
    /^\d{4}-\d\d-\d\d$/.test(v) &&
      Number.isFinite(+d) &&
      new Date(+d + 19800000).toISOString().slice(0, 10) === v &&
      d <= new Date(),
    "Enter a valid date through today in India.",
  );
  return d;
}
