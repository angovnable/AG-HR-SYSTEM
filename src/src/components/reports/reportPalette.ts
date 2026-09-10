// ============================================================
// InstaRatiba — src/components/reports/reportPalette.ts
//
// Shared color palette for ReportCardView.tsx and
// StreamRankingPrintout.tsx. Two variants:
//
//   COLOR_PALETTE — the existing navy/gold document look, used for
//                   the on-screen preview (unchanged from before).
//   MONO_PALETTE  — pure black/white/gray, swapped in only for the
//                   instant of PDF capture (see `pdfMode` in each
//                   component) so exports print cleanly on
//                   black-and-white printers. This is a deliberate
//                   palette swap rather than a CSS `filter:
//                   grayscale(1)` — desaturating navy/gold directly
//                   tends to produce a muddy mid-gray with poor
//                   contrast on low-quality printers, whereas this
//                   goes straight to near-black/white with a clear
//                   contrast ratio.
//
// Both palettes expose the same keys, so every consumer just reads
// `palette.<key>` and never branches on pdfMode itself.
// ============================================================

export interface ReportPalette {
  /** Primary "navy" ink — headers, borders, strong text. Pure black in mono mode. */
  ink: string
  /** Gold accent rule/dots. Collapses to ink in mono mode (no accent color left to lean on). */
  accent: string
  /** Hairline borders between cells/sections. */
  border: string
  /** Zebra-stripe background for alternate table rows. */
  zebra: string
  /** Table header row background. */
  headerBg: string
  /** Table header row text. */
  headerText: string
  /** Muted label text (e.g. field labels in the biodata card). */
  muted: string
  /** Body text color. */
  text: string
}

export const COLOR_PALETTE: ReportPalette = {
  ink: '#16213e',
  accent: '#c9a227',
  border: '#d8d8d2',
  zebra: '#f7f7f4',
  headerBg: '#16213e',
  headerText: '#ffffff',
  muted: '#888888',
  text: '#1a1a1a',
}

export const MONO_PALETTE: ReportPalette = {
  ink: '#000000',
  accent: '#000000',
  border: '#000000',
  zebra: '#f0f0f0',
  headerBg: '#000000',
  headerText: '#ffffff',
  muted: '#3a3a3a',
  text: '#000000',
}

export function getPalette(pdfMode: boolean): ReportPalette {
  return pdfMode ? MONO_PALETTE : COLOR_PALETTE
}

/**
 * CBC grade-band colors (EE/ME/AE/BE) collapse to a single ink color
 * in mono mode — the grade letter itself carries the meaning, backed
 * by bold weight + a thin box (added at the call site) instead of
 * color-coding, so bands stay distinguishable without color.
 */
export function gradeColorFor(pdfMode: boolean, colorWhenScreen: string | undefined): string {
  if (pdfMode) return '#000000'
  return colorWhenScreen ?? '#111111'
}
