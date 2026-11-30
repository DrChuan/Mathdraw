/** Keep executable names ASCII while accepting textbook notation at input. */
export function geometryNameSource(source: string, existing: string[] = []): string {
  const known = new Set(existing);
  return source.replace(/\b\d+(?:\.\d+)?[eE][+-]?\d+|"(?:[^"\\]|\\.)*"|\\[A-Za-z]+|[A-Za-z](?:_\{\d+\}|[₀₁₂₃₄₅₆₇₈₉]+|[A-Za-z0-9_])*(?:(?:['’‘′＇″‴]|\^\{\\prime(?:\s*\\prime)*\}|\^?\\prime)+)?/g, token => {
    if (/^[0-9]/.test(token) || token.startsWith('"') || token.startsWith("\\") || known.has(token)) return token;
    const normalized = token.replace(/[₀₁₂₃₄₅₆₇₈₉]+/g, digits=>"_"+[...digits].map(d=>"₀₁₂₃₄₅₆₇₈₉".indexOf(d)).join(""))
      .replace(/_\{(\d+)\}/g, "_$1")
      .replace(/\^\{(\\prime(?:\s*\\prime)*)\}/g, "$1")
      .replace(/\^?\\prime|['’‘′＇]/g, "_prime")
      .replace(/″/g, "_prime_prime").replace(/‴/g, "_prime_prime_prime");
    // Capital endpoints may be concatenated (AB1, A1B1). Treat a lowercase
    // line/object identifier as one name. Preserve existing numeric symbols.
    return /^[A-Z0-9]+(?:_|$)/.test(normalized)
      ? normalized.replace(/([A-Z])(\d+)/g, "$1_$2")
      : normalized.replace(/^([a-z]+)(\d+)(?=_|$)/, "$1_$2");
  });
}

export function primeLabel(name: string) {
  return name.replace(/_prime(?=_prime|[^a-z_]|$)/g, "′");
}

/** Resolve the alternate spelling of a single name without changing stored IDs. */
export function existingGeometryName(name: string, names: string[]): string | undefined {
  if (names.includes(name)) return name;
  const canonical = geometryNameSource(name);
  const matches = names.filter(candidate => geometryNameSource(candidate) === canonical);
  if (matches.length > 1) throw Error(`“${name}”对应多个已有名称，请使用原名称`);
  return matches[0];
}
