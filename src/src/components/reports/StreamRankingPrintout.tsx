// ============================================================
// InstaRatiba — src/components/reports/StreamRankingPrintout.tsx
//
// Stream Ranking Printout — a new tab inside the admin Reports area
// (pages/ReportsPage.tsx), sitting alongside the existing Report
// Cards flow. Not a new top-level nav item.
//
// Shows one row per student — Adm No | Name | [Class, if pooling the
// whole stream] | one column per subject | Mean % | Rank — for a
// chosen Academic Year / Term / Assessment (or Term Summary) /
// Grade level (required) / Class (optional, narrows the grade down
// to one class).
//
// All ranking math comes from computeRankings() in
// src/lib/supabase/rankings.ts, mode: 'overall' — see call (3) and
// (4) in that file's header comment. This component does not
// duplicate any ranking/aggregation logic; it only decides which
// subject columns to render (the union of every subject appearing
// across the returned rows) and how to lay the result out on screen
// and in the exported PDF. Reads the marks ledger (current_marks)
// exclusively, via computeRankings — never the legacy marks table.
//
// PDF export reuses the same html2canvas + jsPDF technique as
// ReportCardView.tsx / ClassBulkReportExport.tsx (scale: 2, JPEG
// 0.85, white background), in landscape orientation because a
// full-grade printout can have many subject columns. Since a whole
// stream can also run to many rows, the captured canvas is sliced
// into page-height chunks and added as multiple PDF pages — the
// same core technique, just paginated instead of single-page.
// ============================================================

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import jsPDF from 'jspdf'
import html2canvas from 'html2canvas'
import { useSchoolStore } from '@/store/schoolStore'
import { fetchAssessments } from '@/lib/supabase/assessments'
import { computeRankings } from '@/lib/supabase/rankings'
import type { RankingResult, StudentRankingRow } from '@/lib/supabase/rankings'
import { Button, SkeletonLoader } from '@/components/ui'
import { IcoFilePdf, IcoHourglass, IcoInfo } from '@/components/ui/icons'
import type { TermType, Assessment } from '@/types/school'
import { getPalette } from '@/components/reports/reportPalette'
import { getSubjectShortLabel } from '@/lib/cbc/subjectAbbreviations'

function safeFilename(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
}

/** Union of every subject appearing across the ranking rows, sorted alphabetically by name. */
function collectSubjectColumns(rows: StudentRankingRow[]): { code: string; name: string; shortLabel: string }[] {
  const byCode = new Map<string, string>()
  for (const row of rows) {
    for (const s of row.subjectScores) {
      if (!byCode.has(s.subjectCode)) byCode.set(s.subjectCode, s.subjectName)
    }
  }
  return Array.from(byCode.entries())
    .map(([code, name]) => ({ code, name, shortLabel: getSubjectShortLabel(code, name) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

function fmtPct(v: number | null | undefined): string {
  return v == null ? '—' : v.toFixed(1)
}

// ── Font import snippet injected into the capture div ────────
// Same fonts/palette as ReportCardView.tsx (Playfair Display for the
// school name, Inter for body copy, JetBrains Mono for tabular data)
// so the Stream Ranking Printout reads as the same document family
// as the report card rather than a plain HTML table.
const FONT_STYLE_TAG = `
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap');
  </style>
`

export default function StreamRankingPrintout() {
  const { school, classes } = useSchoolStore()

  const [selectedTerm, setSelectedTerm] = useState<TermType>('Term 1')
  const [selectedYear, setSelectedYear] = useState<number>(school?.academic_year ?? new Date().getFullYear())
  const [selectedAssessmentId, setSelectedAssessmentId] = useState<string | null>(null)
  const [selectedGrade, setSelectedGrade] = useState<number | null>(null)
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null)

  const [allAssessments, setAllAssessments] = useState<Assessment[]>([])
  const [result, setResult] = useState<RankingResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  // Screen view stays navy/gold; flipped to true for the instant of PDF
  // capture so the export is pure black/white/gray — see reportPalette.ts.
  const [pdfMode, setPdfMode] = useState(false)
  const palette = getPalette(pdfMode)

  const printableRef = useRef<HTMLDivElement>(null)

  // Seed term/year from the school once, same convention as ReportsPage.tsx.
  const didSeedDefaults = useRef(false)
  useEffect(() => {
    if (!didSeedDefaults.current && school?.current_term) {
      const termLabel: TermType =
        school.current_term === 1 ? 'Term 1' :
        school.current_term === 2 ? 'Term 2' : 'Term 3'
      setSelectedTerm(termLabel)
      if (school.academic_year) setSelectedYear(school.academic_year)
      didSeedDefaults.current = true
    }
  }, [school?.current_term, school?.academic_year])

  useEffect(() => {
    if (school?.id) {
      fetchAssessments(school.id).then(setAllAssessments).catch(() => setAllAssessments([]))
    }
  }, [school?.id])

  // Grade levels available at this school, derived from existing classes.
  const gradeLevels = useMemo(
    () => Array.from(new Set(classes.map(c => c.grade))).sort((a, b) => a - b),
    [classes],
  )

  // Classes within the selected grade — the optional "narrow to one class" filter.
  const classesInGrade = useMemo(
    () => classes.filter(c => c.grade === selectedGrade).sort((a, b) => a.stream.localeCompare(b.stream)),
    [classes, selectedGrade],
  )

  // Reset the class filter whenever the grade changes, so a stale
  // classId from a different grade never leaks into computeRankings.
  useEffect(() => {
    setSelectedClassId(null)
  }, [selectedGrade])

  const visibleAssessments = useMemo(
    () => allAssessments.filter(a => a.term === selectedTerm && a.academic_year === selectedYear),
    [allAssessments, selectedTerm, selectedYear],
  )

  const termAssessmentIds = useMemo(
    () => visibleAssessments.map(a => a.id),
    [visibleAssessments],
  )

  const assessmentIds = selectedAssessmentId ? [selectedAssessmentId] : termAssessmentIds
  const selectedAssessment = allAssessments.find(a => a.id === selectedAssessmentId)
  const selectedClass = classesInGrade.find(c => c.id === selectedClassId)

  // ── Run the ranking whenever the scope changes ──────────────
  useEffect(() => {
    if (selectedGrade == null) {
      setResult(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    computeRankings({
      mode: 'overall',
      term: selectedTerm,
      year: selectedYear,
      assessmentIds,
      gradeLevel: selectedGrade,
      classId: selectedClassId ?? undefined,
    })
      .then(r => { if (!cancelled) setResult(r) })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (!cancelled) setLoading(false) })

    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGrade, selectedClassId, selectedTerm, selectedYear, assessmentIds.join(',')])

  const subjectColumns = useMemo(
    () => (result ? collectSubjectColumns(result.rows) : []),
    [result],
  )

  // Whole-stream view (no single class chosen) pools several classes,
  // so a Class column helps tell rows apart; scoped to one class it's redundant.
  const showClassColumn = selectedClassId == null && classesInGrade.length > 1

  const scopeLabel = selectedClass
    ? `Grade ${selectedClass.grade}${selectedClass.stream}`
    : selectedGrade != null
      ? `Grade ${selectedGrade} (whole stream)`
      : ''

  const assessmentLabel = selectedAssessment?.name ?? `${selectedTerm} Summary`

  // ── PDF export — landscape, paginated by slicing the captured canvas ──
  const handleExportPdf = useCallback(async () => {
    const el = printableRef.current
    if (!el || !result) return

    setExporting(true)
    try {
      setPdfMode(true)
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

      const canvas = await html2canvas(el, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false,
      })

      const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
      const marginMM = 8
      const pageWidthMM = pdf.internal.pageSize.getWidth()
      const pageHeightMM = pdf.internal.pageSize.getHeight()
      const imgWidthMM = pageWidthMM - marginMM * 2
      const usableHeightMM = pageHeightMM - marginMM * 2

      const pxPerMM = canvas.width / imgWidthMM
      const pageHeightPx = Math.floor(usableHeightMM * pxPerMM)

      let renderedPx = 0
      let pageIndex = 0
      while (renderedPx < canvas.height) {
        const sliceHeightPx = Math.min(pageHeightPx, canvas.height - renderedPx)

        const pageCanvas = document.createElement('canvas')
        pageCanvas.width = canvas.width
        pageCanvas.height = sliceHeightPx
        const ctx = pageCanvas.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height)
          ctx.drawImage(
            canvas,
            0, renderedPx, canvas.width, sliceHeightPx,
            0, 0, canvas.width, sliceHeightPx,
          )
        }

        const imgData = pageCanvas.toDataURL('image/jpeg', 0.85)
        if (pageIndex > 0) pdf.addPage()
        pdf.addImage(imgData, 'JPEG', marginMM, marginMM, imgWidthMM, (sliceHeightPx / canvas.width) * imgWidthMM)

        renderedPx += sliceHeightPx
        pageIndex++
      }

      const filename = [
        safeFilename(school?.name ?? 'School'),
        safeFilename(scopeLabel),
        safeFilename(assessmentLabel),
        safeFilename(String(selectedYear)),
        'StreamRanking',
      ].join('_') + '.pdf'
      pdf.save(filename)
    } finally {
      setPdfMode(false)
      setExporting(false)
    }
  }, [result, school?.name, scopeLabel, assessmentLabel, selectedYear])

  return (
    <div className="space-y-4">
      {/* ── Filters ── */}
      <div className="no-print flex flex-wrap items-center gap-2 p-3 rounded-xl border border-[--color-accent-light] bg-white">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-[--color-muted]">Year:</span>
          <select
            value={selectedYear}
            onChange={e => { setSelectedYear(Number(e.target.value)); setSelectedAssessmentId(null) }}
            className="text-xs border rounded-lg px-2 py-1.5 bg-white"
          >
            {[selectedYear - 1, selectedYear, selectedYear + 1].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-[--color-muted]">Term:</span>
          <select
            value={selectedTerm}
            onChange={e => { setSelectedTerm(e.target.value as TermType); setSelectedAssessmentId(null) }}
            className="text-xs border rounded-lg px-2 py-1.5 bg-white"
          >
            {['Term 1', 'Term 2', 'Term 3'].map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-[--color-muted]">Assessment:</span>
          <select
            value={selectedAssessmentId || 'summary'}
            onChange={e => setSelectedAssessmentId(e.target.value === 'summary' ? null : e.target.value)}
            className="text-xs border rounded-lg px-2 py-1.5 bg-white font-medium text-[--color-primary] max-w-[10rem]"
          >
            <option value="summary">Term Summary</option>
            {visibleAssessments.map(a => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-[--color-muted]">Grade:</span>
          <select
            value={selectedGrade ?? ''}
            onChange={e => setSelectedGrade(e.target.value === '' ? null : Number(e.target.value))}
            className="text-xs border rounded-lg px-2 py-1.5 bg-white font-medium"
          >
            <option value="">Select grade…</option>
            {gradeLevels.map(g => <option key={g} value={g}>Grade {g}</option>)}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] uppercase font-bold text-[--color-muted]">Class:</span>
          <select
            value={selectedClassId ?? ''}
            onChange={e => setSelectedClassId(e.target.value === '' ? null : e.target.value)}
            disabled={selectedGrade == null}
            className="text-xs border rounded-lg px-2 py-1.5 bg-white disabled:opacity-50"
          >
            <option value="">Whole stream</option>
            {classesInGrade.map(c => (
              <option key={c.id} value={c.id}>Grade {c.grade}{c.stream}</option>
            ))}
          </select>
        </div>

        <div className="ml-auto">
          <Button
            variant="primary"
            size="sm"
            icon={exporting ? <IcoHourglass width={14} height={14} /> : <IcoFilePdf width={14} height={14} />}
            disabled={exporting || loading || !result || result.rows.length === 0}
            onClick={handleExportPdf}
          >
            {exporting ? 'Exporting…' : 'Export PDF'}
          </Button>
        </div>
      </div>

      {/* ── Empty / loading / error states ── */}
      {selectedGrade == null && (
        <div className="no-print flex items-start gap-3 p-4 rounded-xl border border-[--color-accent-light] bg-[--color-surface] text-sm text-[--color-muted]">
          <IcoInfo width={16} height={16} className="flex-shrink-0 mt-0.5" />
          <p>Select a grade level above to view its ranking.</p>
        </div>
      )}

      {selectedGrade != null && loading && (
        <div className="no-print p-6">
          <SkeletonLoader lines={6} />
        </div>
      )}

      {selectedGrade != null && error && (
        <div className="no-print px-3 py-3 rounded-lg text-xs font-medium bg-red-50 border border-red-200 text-red-700">
          Something went wrong: {error}
        </div>
      )}

      {selectedGrade != null && !loading && !error && result && result.rows.length === 0 && (
        <div className="no-print px-3 py-3 rounded-lg text-xs font-medium" style={{ background: 'rgba(200,146,42,0.08)', border: '1px solid rgba(200,146,42,0.3)', color: '#92650A' }}>
          No students or marks found for this scope yet.
        </div>
      )}

      {/* ── Printable table ──
          Styled to match ReportCardView's navy (#16213e) / gold (#c9a227)
          document language — Playfair Display masthead, Inter body copy,
          JetBrains Mono for the numeric grid — so a Stream Ranking
          Printout and a Report Card read as the same family of official
          document rather than two different visual styles. Content is
          unchanged: same columns, same rows, same data. */}
      {selectedGrade != null && !loading && !error && result && result.rows.length > 0 && (
        <div className="bg-white p-3 sm:p-5 rounded-xl border border-[--color-accent-light] print:border-none print:rounded-none print:p-0 overflow-x-auto">
          <div
            ref={printableRef}
            style={{
              fontFamily: "'Inter', sans-serif",
              color: '#1a1a1a',
              background: '#fff',
              padding: '30px 36px',
              fontSize: '11px',
              lineHeight: 1.5,
              width: 'max-content',
              minWidth: '100%',
            }}
          >
            <div dangerouslySetInnerHTML={{ __html: FONT_STYLE_TAG }} style={{ display: 'none' }} />

            {/* Masthead — navy rule with a centered gold accent tab,
                mirrors the report card header exactly (mono in PDF export). */}
            <div style={{ textAlign: 'center', paddingBottom: 14, marginBottom: 14, borderBottom: `4px solid ${palette.ink}`, position: 'relative' }}>
              <div style={{ position: 'absolute', bottom: -4, left: '50%', transform: 'translateX(-50%)', width: 64, height: 4, background: palette.accent }} />
              {school?.logo_url && (
                <img src={school.logo_url} alt="Logo" decoding="async" style={{ width: 48, height: 48, margin: '0 auto 8px', display: 'block', borderRadius: '50%', objectFit: 'cover', border: `2px solid ${palette.ink}` }} />
              )}
              <div style={{ fontFamily: "'Playfair Display', serif", fontSize: '19px', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.05em', color: palette.ink }}>
                {school?.name ?? 'School'}
              </div>
              {(school?.address?.trim() || school?.email?.trim()) && (
                <div style={{ marginTop: 2, fontSize: '8.5px', color: pdfMode ? '#333' : '#666' }}>
                  {[school?.address?.trim(), school?.email?.trim()].filter(Boolean).join('  ·  ')}
                </div>
              )}
              <div style={{ marginTop: 3, fontSize: '9px', letterSpacing: '0.15em', textTransform: 'uppercase', color: palette.muted, fontWeight: 600 }}>
                Stream Ranking Printout
              </div>
              <div style={{ marginTop: 8, display: 'inline-block', padding: '5px 20px', background: palette.headerBg, color: palette.headerText, fontWeight: 700, borderRadius: 20, fontSize: '9.5px', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                {scopeLabel} <span style={{ color: pdfMode ? palette.headerText : '#c9a227' }}>·</span> {selectedTerm.toUpperCase()}, {selectedYear}
              </div>
            </div>

            {/* Summary strip — same facts as before (assessment, term/year,
                student count, generated date), laid out as label/value
                pairs like the report card's biodata card. */}
            <div style={{ border: `1px solid ${palette.border}`, padding: '8px 18px', borderRadius: 10, background: pdfMode ? '#fff' : '#f8f8f5', marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: '6px 28px' }}>
              {[
                ['ASSESSMENT', assessmentLabel],
                ['STUDENTS', `${result.rows.length}`],
                ['GENERATED', new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase()],
              ].map(([label, value]) => (
                <div key={label} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                  <span style={{ fontWeight: 700, fontSize: '8.5px', textTransform: 'uppercase', color: palette.muted, letterSpacing: '0.03em' }}>{label}</span>
                  <span style={{ fontSize: '10px', fontWeight: 600, color: pdfMode ? '#000' : '#222' }}>{value}</span>
                </div>
              ))}
            </div>

            {/* Ranking grid — navy header row, JetBrains Mono figures,
                zebra-striped rows, rounded container with a soft shadow.
                table-layout: fixed + the colgroup below forces every
                subject column to the same width regardless of how long
                the subject's name is — headers show the short label
                (see subjectAbbreviations.ts) with the full name as a
                title tooltip so nothing is actually lost. */}
            <div style={{ border: `1px solid ${palette.ink}`, borderRadius: 10, overflow: 'hidden', boxShadow: pdfMode ? 'none' : '0 1px 3px rgba(0,0,0,0.06)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontFamily: "'JetBrains Mono', monospace", fontSize: '9px' }}>
                <colgroup>
                  <col style={{ width: '64px' }} />
                  <col style={{ width: '150px' }} />
                  {showClassColumn && <col style={{ width: '52px' }} />}
                  {subjectColumns.map(col => <col key={col.code} />)}
                  <col style={{ width: '56px' }} />
                  <col style={{ width: '48px' }} />
                </colgroup>
                <thead>
                  <tr style={{ background: palette.headerBg }}>
                    {['Adm No', 'Name', ...(showClassColumn ? ['Class'] : []), ...subjectColumns.map(c => c.shortLabel), 'Mean %', 'Rank'].map((h, i, arr) => {
                      const isSubjectCol = i >= (showClassColumn ? 3 : 2) && i < arr.length - 2
                      const titleAttr = isSubjectCol ? subjectColumns[i - (showClassColumn ? 3 : 2)].name : undefined
                      return (
                        <th
                          key={h + i}
                          title={titleAttr}
                          style={{
                            padding: '8px 6px',
                            textAlign: i < (showClassColumn ? 3 : 2) ? 'left' : 'center',
                            borderRight: i < arr.length - 1 ? `1px solid ${pdfMode ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.12)'}` : 'none',
                            fontFamily: "'Inter', sans-serif",
                            fontWeight: 700,
                            fontSize: '9px',
                            textTransform: 'uppercase',
                            letterSpacing: '0.04em',
                            color: palette.headerText,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {h}
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, i) => (
                    <tr key={row.studentId} style={{ borderBottom: `1px solid ${palette.border}`, background: i % 2 === 0 ? '#fff' : palette.zebra }}>
                      <td style={{ padding: '6px 6px', borderRight: `1px solid ${palette.border}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 600 }}>{row.admissionNumber}</td>
                      <td style={{ padding: '6px 6px', borderRight: `1px solid ${palette.border}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: "'Inter', sans-serif", fontWeight: 600, fontSize: '9.5px', color: palette.ink }}>{row.studentName}</td>
                      {showClassColumn && (
                        <td style={{ padding: '6px 6px', borderRight: `1px solid ${palette.border}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: "'Inter', sans-serif" }}>{row.className}</td>
                      )}
                      {subjectColumns.map(col => (
                        <td key={col.code} style={{ padding: '6px 6px', textAlign: 'center', borderRight: `1px solid ${palette.border}`, whiteSpace: 'nowrap' }}>
                          {fmtPct(row.subjectPctByCode[col.code])}
                        </td>
                      ))}
                      <td style={{ padding: '6px 6px', textAlign: 'center', borderRight: `1px solid ${palette.border}`, fontWeight: 700, fontSize: '9.5px', whiteSpace: 'nowrap' }}>
                        {fmtPct(row.meanPct)}
                      </td>
                      <td style={{ padding: '6px 6px', textAlign: 'center', fontWeight: 900, fontSize: '10px', whiteSpace: 'nowrap', color: pdfMode ? '#000' : (row.rank === 1 ? '#92650A' : '#111') }}>
                        <span title={row.completenessLabel}>
                          {row.rank ?? '—'}
                          {!row.isComplete && (
                            <span style={{ marginLeft: 3, color: pdfMode ? '#000' : '#92650A' }} title={`Incomplete: ${row.completenessLabel}`}>*</span>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p style={{ marginTop: 8, fontSize: '8.5px', color: palette.muted, fontFamily: "'Inter', sans-serif" }}>
              * Incomplete marks — this student is missing one or more expected subjects for this scope. Hover a subject header for its full name.
            </p>

            {/* Footer — matches the report card's closing rule/caption. */}
            <div style={{ textAlign: 'center', paddingTop: 10, marginTop: 12, borderTop: `2px solid ${palette.ink}`, fontSize: '8.5px', textTransform: 'uppercase', letterSpacing: '0.04em', color: palette.muted, fontWeight: 600, fontFamily: "'Inter', sans-serif" }}>
              {school?.name || 'School'} <span style={{ color: palette.accent }}>·</span> Official Stream Ranking <span style={{ color: palette.accent }}>·</span> {selectedYear}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
