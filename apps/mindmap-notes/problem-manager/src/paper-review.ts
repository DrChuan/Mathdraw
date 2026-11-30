// Use the user's local calendar day rather than a UTC date.
export function completionDate(done: boolean, date: string, now = new Date()) {
  if (!done || date) return date;
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
