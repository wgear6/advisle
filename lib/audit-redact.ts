// Strips personal info from degree-audit text BEFORE it is sent to the AI model.
// None of this is needed to build a schedule:
//   student name, student ID / "95/96 number", NetID, GPA figures, advisor names, emails.
// Course history, grades on individual courses, and requirements are kept.
//
// Works on the flattened text unpdf produces from Ellucian Degree Works audits
// (UVM and UNH), e.g.
//   "University of Vermont Gear, William - *****9359 ... Student name Gear, William
//    95/96 number *****9359 ... Overall GPA 3.53 ... NetID wgear Advisors Jane Smith ..."

const R = "[removed]";
// Unicode-aware so accented names (Muñoz, José) match. Regexes using these need the "u" flag.
const NAME_WORD = "\\p{Lu}[\\p{L}'’.-]+";
const ANY_WORD = "\\p{L}[\\p{L}'’.-]*"; // also lowercase prefixes: de la Cruz, van Dyke
const FULL_NAME = `${ANY_WORD}(?:\\s+${ANY_WORD}){0,3},\\s*${NAME_WORD}(?:\\s+(?!(?:Degree|Level|Student|Major|Program|Classification|College)\\b)${NAME_WORD})?`;

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Find the student's name in the "Student name Last, First" field, or in the page
 * header ("University of Vermont Last, First - *****1234") if that label is missing.
 */
function findStudentName(text: string): { last: string; first: string } | null {
  const m =
    text.match(new RegExp(`Student\\s+name:?\\s+(${FULL_NAME})`, "u")) ??
    text.match(new RegExp(`University\\s+of\\s+Vermont\\s+(${FULL_NAME})(?:\\s+\\p{Lu}\\.?)?\\s+-\\s+\\*{2,}\\d`, "u"));
  if (!m) return null;
  const [last, first] = m[1].split(/,\s*/);
  return { last, first };
}

/** Escape a name for a regex, allowing any whitespace between its words. */
const namePattern = (s: string) => s.split(/\s+/).map(escapeRe).join("\\s+");

export function redactAudit(text: string): string {
  let out = text.normalize("NFC"); // PDFs can store "é" as "e" + accent

  // 1. Student name: every form it appears in, any capitalization, anywhere in the text
  const name = findStudentName(out);
  if (name) {
    const last = namePattern(name.last);
    const full = namePattern(name.first);
    const first = namePattern(name.first.split(/\s+/)[0]);
    const variants = [
      `${last},\\s*(?:${full}|${first})(?:\\s+\\p{L}\\.?(?![\\p{L}\\d]))?`, // Last, First (M.)
      `(?:${full}|${first})\\s+(?:${ANY_WORD}\\s+){0,2}?${last}`,              // First (Middle) Last
    ];
    for (const v of variants) out = out.replace(new RegExp(`(?<!\\p{L})(?:${v})(?!\\p{L})`, "giu"), R);
  }
  out = out.replace(/Student\s+name:?\s+\S+(?:\s+\S+)?(?=\s)/gi, (m) => (m.includes(R) ? m : `Student name ${R}`));

  // 2. Student ID numbers (masked or not, with or without dashes/spaces)
  out = out.replace(/\b9\d{8}\b/g, R); // full 9-digit IDs
  out = out.replace(/\b9[56][- ]\d{3}[- ]\d{4}\b/g, R); // 95-123-4567
  out = out.replace(/\b9[56]\d[- ]\d{3}[- ]\d{3}\b/g, R); // 951 234 567
  out = out.replace(/\b9[56]\/9[56]\s+number:?\s*\S+/gi, `ID ${R}`);
  out = out.replace(/\bStudent\s+ID:?\s*\S+/gi, `Student ID ${R}`);
  out = out.replace(/\*{2,}\d{2,}/g, R); // e.g. *****9359

  // 3. NetID / username
  out = out.replace(/\b(NetID|Net\s+ID|Username):?\s+\S+/gi, `$1 ${R}`);

  // 4. GPA values, before or after the word ("GPA of 3.53", "Major GPA (3.53)", "3.53 GPA")
  out = out.replace(/\b(GPA|Grade\s+Point\s+Average)((?:\s|[:=(]|\b(?:of|is|was)\b)*)\d\.\d{1,3}\b/gi, (_m, w, sep) => `${w}${sep || " "}${R}`);
  out = out.replace(/\b\d\.\d{1,3}(\s+(?:(?:overall|cumulative|institutional|major|term)\s+)?(?:GPA|Grade\s+Point\s+Average))\b/gi, `${R}$1`);

  // 5. Advisor names ("Jane Smith", "Jane Q. Smith" or "Smith, Jane", one or several)
  const person = `(?:${NAME_WORD}\\s+(?:\\p{Lu}\\.?\\s+)?${NAME_WORD}|${NAME_WORD},\\s*${NAME_WORD}(?:\\s+\\p{Lu}\\.(?!\\p{L}))?)`;
  out = out.replace(new RegExp(`\\b(Advisors?):?\\s+${person}(?:\\s*[,;&]\\s*${person})*`, "gu"), `$1 ${R}`);

  // 6. Email addresses
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, R);

  return out;
}
