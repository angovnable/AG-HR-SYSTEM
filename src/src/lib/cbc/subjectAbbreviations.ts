// ============================================================
// InstaRatiba — src/lib/cbc/subjectAbbreviations.ts
//
// Short column labels for subjects, used anywhere a subject name is
// rendered as a fixed-width table column header (Stream Ranking
// Printout, report card grid) so long names like "Religious
// Education / Ethics" don't force uneven column widths.
//
// Deliberately kept as a standalone lookup rather than a new field
// on CbcSubject (src/types/index.ts) — the subject catalogue in
// subjects.ts is large and mostly stable; this keeps the change
// surgical and lets any code not in the map still get a sane
// auto-generated fallback instead of breaking.
//
// Covers junior_secondary (the level report cards/rankings are
// mostly generated for) plus the two composite "own mark" papers
// (Composition, Insha) — those two component codes are DB-driven
// (school_subject_composite_components), not part of the static
// catalogue, but their labels are stable across schools so they're
// safe to hardcode here too.
// ============================================================

const SUBJECT_ABBREVIATIONS: Record<string, string> = {
  // Junior Secondary (Grade 7–9)
  english_jss: 'ENG',
  english_jss_composition: 'COMP',
  kiswahili_jss: 'KISW',
  kiswahili_jss_insha: 'INSHA',
  maths_jss: 'MATH',
  integ_sci: 'INT.SC',
  social_studies_jss: 'SST',
  rel_ethics_jss: 'C.R.E.',
  pre_tech: 'PRE.T',
  agri_nutrition: 'AGR/N',
  creative_arts_sports: 'C&S',
  ict: 'ICT',
  cte: 'CTE',

  // Upper Primary (Grade 4–6) — included for schools that also print
  // rankings/report cards at this level from the same components.
  english_up: 'ENG',
  kiswahili_up: 'KISW',
  maths_up: 'MATH',
  science_tech_up: 'SCI.T',
  social_studies_up: 'SST',
  rel_ed_up: 'C.R.E.',
  agri_up: 'AGR',
  creative_arts_up: 'C.ART',

  // Lower Primary (Grade 1–3)
  kiswahili_lp: 'KISW',
  english_lp: 'ENG',
  maths_lp: 'MATH',
  environ_lp: 'ENV',
  creative_arts_lp: 'C.ART',
}

/**
 * Auto-generate a short label from a subject's full name when it
 * isn't in the map above — e.g. a composite component code that
 * varies by school, or a new subject added to the catalogue that
 * hasn't been given a manual abbreviation yet.
 *
 * "Religious Education / Ethics" → "REE" (initials of significant
 * words). Capped at 6 chars so it can never blow out a fixed-width
 * column even in a worst-case long name.
 */
function autoAbbreviate(name: string): string {
  const words = name
    .replace(/[()]/g, '')
    .split(/[\s/&-]+/)
    .filter(w => w.length > 0 && w.toLowerCase() !== 'and')

  if (words.length === 0) return '—'
  if (words.length === 1) return words[0].slice(0, 6).toUpperCase()

  return words.map(w => w[0]).join('').toUpperCase().slice(0, 6)
}

/**
 * Resolve the short column label for a subject code. Falls back to
 * an auto-generated initialism from `fallbackName` (the full subject
 * name, e.g. from getSubjectByCode(code)?.name or a ranking row's
 * subjectName) when the code isn't in the manual map.
 */
export function getSubjectShortLabel(code: string, fallbackName: string): string {
  return SUBJECT_ABBREVIATIONS[code] ?? autoAbbreviate(fallbackName)
}
