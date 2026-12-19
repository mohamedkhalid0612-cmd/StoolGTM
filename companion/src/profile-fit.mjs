const WORDS = /[\p{L}\p{N}]+/gu;
const LEGAL_ENDINGS = new Set(["ltd", "limited", "llc", "inc", "corp", "corporation", "plc", "gmbh", "sdn", "bhd", "pty", "pte"]);
const TITLE_EQUIVALENTS = new Map([
  ["ceo", "chief executive officer"],
  ["coo", "chief operating officer"],
  ["cmo", "chief marketing officer"],
  ["vp", "vice president"],
]);
const INACTIVE_ROLE = /\b(?:former|formerly|previously|retired|ex[ -]|aspiring|student|intern|assistant to)\b/i;
const UNAVAILABLE = /\b(?:not accepting (?:requests|messages)|do not contact|no unsolicited (?:requests|messages|pitches))\b/i;
const ACCELERATOR_BATCH = /\s+\(YC\s+[SW]\d{2}\)\s*$/i;
const CLAUSE_SEPARATOR = /[|·•\n]|\s+[–—]\s+|\s+I\s+(?=(?:[Ee]x[ -]|[Ff]ormer\b|[Pp]reviously\b))/u;

/** @param {string} value */
const words = (value) => value.toLowerCase().normalize("NFKC").match(WORDS) ?? [];

/** @param {string} value @param {string} phrase */
export function hasPhrase(value, phrase) {
  const wanted = words(phrase).join(" ");
  return wanted !== "" && ` ${words(value).join(" ")} `.includes(` ${wanted} `);
}

/** @param {string} value */
function employerKey(value) {
  const parts = words(value.replace(ACCELERATOR_BATCH, ""));
  while (parts.length > 0 && LEGAL_ENDINGS.has(parts[parts.length - 1])) parts.pop();
  return parts.join(" ");
}

/** A domain-style company name can be shortened when the headline also directs readers to that exact company domain. */
function shortEmployer(company, clauses) {
  const domain = company.trim().toLowerCase();
  const [name, suffix, extra] = domain.split(".");
  if (extra !== undefined || !/^[a-z][a-z0-9-]+$/.test(name) || !/^[a-z]{2,}$/.test(suffix ?? "")) return null;
  const linked = clauses.some((clause) => {
    const action = /^\s*(?:get started at|learn more at|visit)\s+(?:https:\/\/)?(?:www\.)?([a-z0-9.-]+)\/?\s*$/i.exec(clause);
    return action?.[1].toLowerCase() === domain;
  });
  return linked ? employerKey(name) : null;
}

/**
 * A role must be explicitly linked to the current employer in the same headline clause.
 * The return value is the priority of the matching role, or -1 when the evidence is insufficient.
 * @param {string} headline @param {string} company @param {readonly string[]} titles
 */
export function profileRoleRank(headline, company, titles) {
  if (UNAVAILABLE.test(headline)) return -1;
  const employer = employerKey(company);
  if (!employer) return -1;
  const clauses = headline.split(CLAUSE_SEPARATOR);
  const short = shortEmployer(company, clauses);
  let best = -1;
  for (const clause of clauses) {
    if (INACTIVE_ROLE.test(clause)) continue;
    const match = /^\s*(.+?)(?:\s+at\s+|\s+@\s*|,\s+)(.+?)\s*$/iu.exec(clause);
    if (!match) continue;
    const statedEmployer = employerKey(match[2]);
    if (statedEmployer !== employer && statedEmployer !== short) continue;
    const rank = titles.findIndex((title) => {
      const expanded = TITLE_EQUIVALENTS.get(title.toLowerCase());
      return hasPhrase(match[1], title) ||
        (expanded !== undefined && hasPhrase(match[1], expanded)) ||
        (title.toLowerCase() === "head of marketing" && hasPhrase(match[1], "head of inbound marketing"));
    });
    if (rank >= 0 && (best < 0 || rank < best)) best = rank;
  }
  return best;
}
