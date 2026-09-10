// ============================================================
// ReportCardView.tsx
//
// UPDATED — Single-Assessment Architecture
//
// A report card is now generated for either:
//   1. A specific Assessment (e.g. CAT 1, Mid-Term)
//   2. A Term Summary (Roll-up of all assessments in a term)
//
// This component dynamically adjusts its columns and calculations
// based on whether an 'assessmentName' is provided.
// ============================================================

import React, { useState, useEffect, useMemo, forwardRef } from 'react'
import jsPDF from 'jspdf'
import html2canvas from 'html2canvas'
import { useSchoolStore } from '@/store/schoolStore'
import { getSubjectByCode } from '@/lib/cbc/subjects'
import { getCBCGrade } from '@/lib/grading'
import { fetchReportCardMarksFromLedger, mergeMarksBySubject, ledgerEntryToMarkRecord } from '@/lib/supabase/reports'
import { fetchCurrentMarksForAssessment } from '@/lib/supabase/marksLedger'
import { computeRankings } from '@/lib/supabase/rankings'
import type { RankingResult } from '@/lib/supabase/rankings'
import { getAutoRemark } from '@/lib/reportRemarks'
import { useCompositeSubjectComponentsQuery } from '@/lib/queries'
import { findComponentForParent, findParentForComponent } from '@/lib/supabase/compositeSubjects'
import { computeCompositeMergedPct, computeCompositeTotal } from '@/lib/cbc/compositeGrading'
import type { Student, MarkRecord, TermType } from '@/types/school'
import { getPalette, gradeColorFor } from '@/components/reports/reportPalette'
import {
  IcoFilePdf,
  IcoHourglass,
} from '@/components/ui/icons'

interface AttendanceSummary {
  days_present: number
  total_days: number
}

export interface ReportCardViewProps {
  student: Student
  /**
   * Pre-fetched marks for this report card. Used as-is UNLESS
   * `assessmentIds` is also supplied (see below), in which case this is
   * ignored in favour of a ledger-backed fetch. Kept required so every
   * existing caller (StudentProfile.tsx, TeacherReportsPage.tsx,
   * ReportsPage.tsx — none of which pass `assessmentIds` yet) continues
   * to work completely unchanged.
   */
  marks: MarkRecord[]
  term: TermType
  year: number
  attendance: AttendanceSummary
  assessmentName?: string // NEW: Optional assessment name for single-assessment reports
  /**
   * The specific assessment event(s) this report card is built from
   * (Phase 6 / reproducible report cards). When supplied, ReportCardView
   * fetches its own marks via fetchReportCardMarksFromLedger(student.id,
   * assessmentIds, asOfDate) — reading public.marks_ledger /
   * public.current_marks — instead of using the `marks` prop, so a
   * correction made after the fact can never silently change what an
   * already-generated report shows. Omitted (default) preserves the
   * component's original behaviour: render whatever `marks` the caller
   * passed in.
   */
  assessmentIds?: string[]
  /**
   * Optional historical reference date (ISO/timestamptz string). Only
   * meaningful together with `assessmentIds`. Omitted (default,
   * undefined) means "current" — today's state. When provided, marks
   * are resolved as of that date, and any mark with a newer correction
   * since is flagged inline rather than silently showing today's value.
   */
  asOfDate?: string
  /** When true, the "Export PDF" button is hidden (bulk export controls it). */
  hideExportButton?: boolean
  /**
   * Pre-computed class ranking (mode: 'overall', scoped to the
   * student's class) — see src/lib/supabase/rankings.ts. Pass this
   * in when a caller (e.g. bulk report export) has already computed
   * one RankingResult for the whole class/assessment and wants every
   * student's report card to read its position from it rather than
   * each card independently calling computeRankings(). When omitted,
   * ReportCardView computes it itself from `student`'s class and the
   * assessment(s) this report card is drawn from.
   */
  classRanking?: RankingResult
  /**
   * Pre-computed stream ranking (mode: 'overall', whole grade level
   * pooled across classes) — same idea as `classRanking` above, just
   * without a classId. Omitted (default) computes it internally.
   */
  streamRanking?: RankingResult
}

/** Sanitise a string to be safe in a filename */
function safeFilename(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
}

/**
 * Format a section score for display.
 * Returns "—" if the score or max is null/undefined/zero.
 */
function fmtSection(score: number | null | undefined, outOf: number | null | undefined): string {
  if (score == null || outOf == null || outOf === 0) return '—'
  return `${score}/${outOf}`
}

/**
 * subjectResult
 *
 * Computes the percentage, score, and outOf for a single subject.
 * Every mark on a report card now comes from the assessment ledger
 * (single assessment or merged term-summary — see mergeSubjectRows in
 * reports.ts), so 'score'/'out_of' is always the right source. Falls
 * back to a pre-computed average_pct only for the rare case where a
 * merged record carries one but no raw score (e.g. a historical
 * as-of snapshot). The old three-section (opener/midterm/endterm)
 * model has no data left anywhere — that table was permanently
 * deleted in migration_s50 — so it's no longer read here at all,
 * which is what kept Reports and the Student Directory rendering two
 * visibly different report card layouts.
 */
function subjectResult(m: MarkRecord): { pct: number | null; score: number | null; outOf: number | null } {
  if (m.score != null && m.out_of) {
    return { pct: (m.score / m.out_of) * 100, score: m.score, outOf: m.out_of }
  }
  if (m.average_pct != null) return { pct: m.average_pct, score: null, outOf: null }
  return { pct: null, score: null, outOf: null }
}

// ── Font import snippet injected into the capture div ────────
const FONT_STYLE_TAG = `
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap');
  </style>
`

// ── Ruled blank line helper ──────────────────────────────────
function RuledLines({ count = 2, mt = 6 }: { count?: number; mt?: number }) {
  return (
    <div style={{ marginTop: mt }}>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          style={{
            borderBottom: '1px solid #777',
            height: 22,
            marginBottom: 2,
          }}
        />
      ))}
    </div>
  )
}

/**
 * ReportCardView
 */
const ReportCardView = forwardRef<HTMLDivElement, ReportCardViewProps>(
  function ReportCardView(
    {
      student, marks, term, year, attendance: _attendance, assessmentName, assessmentIds, asOfDate,
      hideExportButton = false, classRanking: classRankingProp, streamRanking: streamRankingProp,
    },
    ref,
  ) {
    const { school, classes } = useSchoolStore()
    const [exporting, setExporting] = useState(false)
    // Screen preview stays navy/gold; flipped to true for the instant
    // of PDF capture so the exported file is pure black/white/gray —
    // see reportPalette.ts and handleExportPdf below.
    const [pdfMode, setPdfMode] = useState(false)
    const palette = getPalette(pdfMode)

    // ── Composite subjects (English/Kiswahili/Integrated Science) ──
    // See supabase/migration_s64_composite_subject_components.sql and
    // src/lib/cbc/compositeGrading.ts. `component` is undefined for
    // every subject that isn't one of the three composite pairings at
    // this student's grade — reportRows (below) falls back to the
    // original single-score rendering in that case, unchanged.
    const { data: compositeComponents = [] } = useCompositeSubjectComponentsQuery()

    // ── Ledger-backed data source (Phase 6) ──────────────────
    // When `assessmentIds` is supplied, marks come from
    // fetchReportCardMarksFromLedger() instead of the `marks` prop, so a
    // report card is a reproducible function of (student, assessment
    // event, subject, point in time). Omitted `assessmentIds` (the
    // default for every existing caller) leaves the original
    // prop-driven behaviour completely untouched.
    const useLedger = !!assessmentIds && assessmentIds.length > 0
    const [ledgerMarks, setLedgerMarks] = useState<MarkRecord[] | null>(null)
    const [ledgerLoading, setLedgerLoading] = useState(false)
    const [ledgerError, setLedgerError] = useState<string | null>(null)
    // Subject codes whose displayed (as-of) entry has since been
    // superseded by a newer ledger entry — i.e. a correction happened
    // AFTER this report's asOfDate. Only ever populated when asOfDate
    // is set; a correction already reflected in today's "current" view
    // is never flagged (see effect below).
    const [correctedSubjectCodes, setCorrectedSubjectCodes] = useState<Set<string>>(new Set())

    useEffect(() => {
      if (!useLedger) return
      let cancelled = false

      setLedgerLoading(true)
      setLedgerError(null)

      ;(async () => {
        try {
          const entries = await fetchReportCardMarksFromLedger(student.id, assessmentIds!, asOfDate)
          const merged = mergeMarksBySubject(entries.map(e => ledgerEntryToMarkRecord(e, term, year)))
          if (cancelled) return
          setLedgerMarks(merged)

          // Flagging only makes sense for a historical snapshot: when
          // asOfDate is undefined this IS the current view, so nothing
          // downstream of it can have been "corrected after" it yet —
          // regardless of whether entry_reason on a mark is
          // 'correction'. That distinction is the entire point of this
          // phase, so it's re-checked here rather than assumed.
          if (!asOfDate) {
            setCorrectedSubjectCodes(new Set())
            return
          }

          const flagged = new Set<string>()
          await Promise.all(
            merged
              .filter(m => m.assessment_id)
              .map(async m => {
                const currentRows = await fetchCurrentMarksForAssessment(m.assessment_id as string, m.subject_code)
                const currentForStudent = currentRows.find(r => r.student_id === student.id)
                if (currentForStudent && currentForStudent.id !== m.id) {
                  flagged.add(m.subject_code)
                }
              })
          )
          if (!cancelled) setCorrectedSubjectCodes(flagged)
        } catch (err) {
          if (!cancelled) setLedgerError(err instanceof Error ? err.message : String(err))
        } finally {
          if (!cancelled) setLedgerLoading(false)
        }
      })()

      return () => { cancelled = true }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [useLedger, student.id, term, year, asOfDate, assessmentIds?.join(',')])

    // The array this component actually renders from: ledger-fetched
    // marks in ledger mode, otherwise exactly the `marks` prop as
    // before — a pure data-source swap, nothing else about rendering
    // changes.
    const effectiveMarks = useMemo(
      () => (useLedger ? (ledgerMarks ?? []) : marks),
      [useLedger, ledgerMarks, marks],
    )

    const studentClass = classes.find(c => c.id === student.stream_id)
    const streamName   = studentClass ? `Grade ${studentClass.grade}${studentClass.stream}` : 'N/A'
    const isSingleAssessment = !!assessmentName

    // ── Class / stream position (this step) ───────────────────
    // Powered by src/lib/supabase/rankings.ts (computeRankings,
    // mode: 'overall'). The assessment event(s) a ranking is scoped
    // to must match whatever this report card is actually showing:
    // prefer the `assessmentIds` prop (ledger mode); otherwise fall
    // back to the distinct assessment_id values carried on the marks
    // actually being rendered, so a Term Summary card (which merges
    // several assessments) still ranks across all of them.
    const rankingAssessmentIds = useMemo(() => {
      if (assessmentIds && assessmentIds.length > 0) return assessmentIds
      const ids = new Set<string>()
      for (const m of effectiveMarks) {
        if (m.assessment_id) ids.add(m.assessment_id)
      }
      return Array.from(ids)
    }, [assessmentIds, effectiveMarks])

    const [computedClassRanking, setComputedClassRanking] = useState<RankingResult | null>(null)
    const [computedStreamRanking, setComputedStreamRanking] = useState<RankingResult | null>(null)
    const [rankingLoading, setRankingLoading] = useState(false)

    useEffect(() => {
      const needClass = !classRankingProp
      const needStream = !streamRankingProp
      if (!needClass && !needStream) return
      if (!studentClass || rankingAssessmentIds.length === 0) return

      let cancelled = false
      setRankingLoading(true)

      ;(async () => {
        try {
          const [classResult, streamResult] = await Promise.all([
            needClass
              ? computeRankings({
                  term, year, assessmentIds: rankingAssessmentIds,
                  gradeLevel: studentClass.grade, classId: studentClass.id, mode: 'overall',
                })
              : Promise.resolve(null),
            needStream
              ? computeRankings({
                  term, year, assessmentIds: rankingAssessmentIds,
                  gradeLevel: studentClass.grade, mode: 'overall',
                })
              : Promise.resolve(null),
          ])
          if (cancelled) return
          if (classResult) setComputedClassRanking(classResult)
          if (streamResult) setComputedStreamRanking(streamResult)
        } catch (err) {
          // Non-fatal — the report card still renders fine without a
          // position; just log it, mirroring the ledger fetch's error
          // handling philosophy of never blocking the whole card.
          console.warn('[ReportCardView] ranking computation failed', err)
        } finally {
          if (!cancelled) setRankingLoading(false)
        }
      })()

      return () => { cancelled = true }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [classRankingProp, streamRankingProp, studentClass?.id, studentClass?.grade, term, year, rankingAssessmentIds.join(',')])

    const effectiveClassRanking = classRankingProp ?? computedClassRanking
    const effectiveStreamRanking = streamRankingProp ?? computedStreamRanking

    const classRankRow = effectiveClassRanking?.rows.find(r => r.studentId === student.id)
    const streamRankRow = effectiveStreamRanking?.rows.find(r => r.studentId === student.id)

    const classPositionLabel = rankingLoading && !effectiveClassRanking
      ? 'Calculating…'
      : classRankRow?.rank != null && effectiveClassRanking
        ? `${classRankRow.rank}/${effectiveClassRanking.rows.length}`
        : '—'
    const streamPositionLabel = rankingLoading && !effectiveStreamRanking
      ? 'Calculating…'
      : streamRankRow?.rank != null && effectiveStreamRanking
        ? `${streamRankRow.rank}/${effectiveStreamRanking.rows.length}`
        : '—'

    // ── Debug guard — catch empty-marks query bugs early ──────
    if (process.env.NODE_ENV !== 'production' && !ledgerLoading && effectiveMarks.length === 0) {
      console.warn(
        '[ReportCardView] marks array is empty for student',
        student.id, student.name,
        '| term:', term, '| year:', year,
        assessmentName ? `| assessmentName: ${assessmentName}` : '| mode: Term Summary',
        '\nIf marks were just saved, the fetch query feeding this component ' +
        'may be filtering by the wrong key (assessment_id, stream_id, or term/year). ' +
        'Check ReportsPage filteredMarks logic and ClassViewPage queryClient.invalidateQueries calls.',
      )
    }

    // ── Compute per-subject / per-row results ──
    // CHANGED (composite subjects) — English/Kiswahili render THREE
    // rows: the parent paper's own mark (e.g. Language), the
    // component's own mark (e.g. Composition/Insha), and a "Total"
    // row carrying the weighted-sum percentage (computeCompositeMergedPct,
    // weighted sum over combined out-of, NOT equal-weight averaging)
    // and CBC grade band that feeds the overall average. Only the
    // Total row carries a pct/grade — both own-mark rows leave
    // pct/grade null so they can never be double-counted in the
    // "average across N subjects" below. Integrated Science still
    // renders no separate Paper 2 row (visible_on_report_card = false)
    // — its own mark/component mark/Total logic is otherwise identical.
    const gradeLevel = studentClass?.grade ?? null
    const marksBySubjectCode = useMemo(
      () => new Map(effectiveMarks.map(m => [m.subject_code, m])),
      [effectiveMarks],
    )

    interface ReportRow {
      key: string
      subjectCode: string
      subjectName: string
      score: number | null
      outOf: number | null
      pct: number | null
      grade: string | null
      gradeColor?: string
      isInfoRow: boolean
      correctionFlagCode: string
    }

    const reportRows: ReportRow[] = useMemo(() => {
      const rows: ReportRow[] = []
      for (const m of effectiveMarks) {
        // Second components (e.g. Composition) are only ever rendered
        // alongside their parent, below — skip here so they don't also
        // get a plain standalone row.
        if (gradeLevel != null && findParentForComponent(compositeComponents, m.subject_code)) continue

        const component = gradeLevel != null
          ? findComponentForParent(compositeComponents, m.subject_code, gradeLevel)
          : undefined

        if (component) {
          const componentMark = marksBySubjectCode.get(component.component_code)
          if (componentMark && m.score != null && m.out_of && componentMark.score != null && componentMark.out_of) {
            // CHANGED — three rows instead of a single merged parent
            // row: the parent's own paper mark (e.g. Language) shown
            // as-is, the component's own mark (e.g. Composition/
            // Insha) shown as-is, then a dedicated "Total" row
            // carrying the weighted-sum percentage and CBC grade that
            // feeds the overall average. Neither own-mark row carries
            // a pct/grade, so only the Total row is ever counted in
            // validPcts below.
            const mergedPct = computeCompositeMergedPct(m.score, m.out_of, componentMark.score, componentMark.out_of)
            const cbc = getCBCGrade(mergedPct)
            const subjectName = getSubjectByCode(m.subject_code)?.name || m.subject_code

            rows.push({
              key: m.subject_code,
              subjectCode: m.subject_code,
              subjectName,
              score: m.score,
              outOf: m.out_of,
              pct: null,
              grade: null,
              isInfoRow: true,
              correctionFlagCode: m.subject_code,
            })
            if (component.visible_on_report_card) {
              rows.push({
                key: component.component_code,
                subjectCode: component.component_code,
                subjectName: component.component_name,
                score: componentMark.score,
                outOf: componentMark.out_of,
                pct: null,
                grade: null,
                isInfoRow: true,
                correctionFlagCode: component.component_code,
              })
            }
            rows.push({
              key: `${m.subject_code}_total`,
              subjectCode: m.subject_code,
              subjectName: `${subjectName} Total`,
              score: computeCompositeTotal(m.score, componentMark.score),
              outOf: m.out_of + componentMark.out_of,
              pct: mergedPct,
              grade: m.cbc_grade ?? cbc.grade,
              gradeColor: cbc.color,
              isInfoRow: false,
              correctionFlagCode: '',
            })
            continue
          }
          // Second component not yet entered for this assessment —
          // fall through and render the parent paper on its own,
          // exactly as it would render today with no composite
          // config at all (backward-compatible default).
        }

        const res = subjectResult(m)
        const cbc = res.pct != null ? getCBCGrade(res.pct) : null
        rows.push({
          key: m.id ?? m.subject_code,
          subjectCode: m.subject_code,
          subjectName: getSubjectByCode(m.subject_code)?.name || m.subject_code,
          score: res.score,
          outOf: res.outOf,
          pct: res.pct,
          grade: m.cbc_grade ?? cbc?.grade ?? null,
          gradeColor: cbc?.color,
          isInfoRow: false,
          correctionFlagCode: m.subject_code,
        })
      }
      return rows
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [effectiveMarks, compositeComponents, gradeLevel, marksBySubjectCode])

    // Overall mean — info rows (Composition/Insha) always carry
    // pct: null, so they're naturally excluded here and can never be
    // double-counted alongside their parent's merged row.
    const validPcts = reportRows.map(r => r.pct).filter((v): v is number => v !== null)
    const meanScoreValue = validPcts.length > 0
      ? validPcts.reduce((a, b) => a + b, 0) / validPcts.length
      : 0
    const meanScore = meanScoreValue.toFixed(1)
    const { grade: overallGrade, label: overallLabel, color: overallColor } = getCBCGrade(meanScoreValue)

    // Auto-preset sign-off remarks (see lib/reportRemarks.ts) — only
    // shown once there's an actual overall grade to base them on, so
    // a student with no marks recorded yet still gets a blank block
    // rather than a remark that doesn't correspond to anything.
    const teacherRemark = validPcts.length > 0 ? getAutoRemark(overallGrade as 'EE' | 'ME' | 'AE' | 'BE', 'teacher') : ''
    const headRemark = validPcts.length > 0 ? getAutoRemark(overallGrade as 'EE' | 'ME' | 'AE' | 'BE', 'head') : ''

    // ── jsPDF export ──
    const handleExportPdf = async () => {
      const el = ref
        ? (ref as React.RefObject<HTMLDivElement>).current
        : document.getElementById('report-card-capture')
      if (!el) return

      setExporting(true)
      try {
        // Switch to the mono palette and let React re-render before
        // capturing, so the PDF is pure black/white/gray regardless of
        // what's shown on screen (see reportPalette.ts).
        setPdfMode(true)
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

        const canvas = await html2canvas(el, {
          scale: 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
        })
        const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
        const imgData = canvas.toDataURL('image/jpeg', 0.85)
        pdf.addImage(imgData, 'JPEG', 8, 8, 194, (canvas.height / canvas.width) * 194)
        pdf.save(`${safeFilename(student.name)}_Report_${safeFilename(assessmentName || term)}_${year}.pdf`)
      } finally {
        setPdfMode(false)
        setExporting(false)
      }
    }

    const reportDate = new Date().toLocaleDateString('en-KE', {
      day: 'numeric', month: 'long', year: 'numeric',
    })

    // Same four columns whether this is a single-assessment report or
    // a Term Summary — both read score/out_of off the ledger now, so
    // there's nothing left to render differently between them. This
    // is what makes the Reports page and Student Directory report
    // cards visually identical again.
    const COL_HEADERS = ['Subject', 'Score', 'Percentage', 'CBC Grade']

    return (
      <div className="space-y-4 max-w-3xl mx-auto p-3 sm:p-6 bg-white min-h-screen sm:shadow-lg rounded-xl print:shadow-none print:p-0 print:m-0 print:max-w-none">
        
        {!hideExportButton && (
          <div className="no-print flex justify-between items-center border-b border-[--color-accent-light] pb-3">
            <div>
              <h2 className="text-lg font-bold text-[--color-text]">Report Card Preview</h2>
              <p className="text-xs text-[--color-muted]">Official academic performance record.</p>
            </div>
            <button
              onClick={handleExportPdf}
              disabled={exporting}
              className="flex items-center gap-2 px-4 py-2 bg-[--color-primary] text-white rounded-lg text-sm font-semibold transition-all hover:opacity-90 disabled:bg-gray-400"
            >
              {exporting ? <IcoHourglass width={14} height={14} /> : <IcoFilePdf width={14} height={14} />}
              {exporting ? 'Exporting…' : 'Export PDF'}
            </button>
          </div>
        )}

        {useLedger && ledgerLoading && (
          <div className="no-print text-xs text-[--color-muted] px-1">Loading marks…</div>
        )}
        {useLedger && ledgerError && (
          <div className="no-print text-xs text-red-600 px-1">Failed to load marks: {ledgerError}</div>
        )}
        {useLedger && !ledgerLoading && !ledgerError && effectiveMarks.length === 0 && (
          <div
            className="text-xs font-medium px-3 py-2 rounded-lg"
            style={{ background: 'rgba(200,146,42,0.08)', border: '1px solid rgba(200,146,42,0.3)', color: '#92650A' }}
          >
            No marks recorded for this assessment.
          </div>
        )}

        <div id="report-card-capture" ref={ref as React.Ref<HTMLDivElement>} style={{ fontFamily: "'Inter', sans-serif", color: palette.text, background: '#fff', padding: '28px 40px', fontSize: '11px', lineHeight: 1.55, width: '794px' }}>
          <div dangerouslySetInnerHTML={{ __html: FONT_STYLE_TAG }} style={{ display: 'none' }} />

          {/* School Header — navy card with a gold accent rule (mono in PDF export) */}
          <div style={{ textAlign: 'center', paddingBottom: 14, marginBottom: 14, borderBottom: `4px solid ${palette.ink}`, position: 'relative' }}>
            <div style={{ position: 'absolute', bottom: -4, left: '50%', transform: 'translateX(-50%)', width: 64, height: 4, background: palette.accent }} />
            {school?.logo_url && <img src={school.logo_url} alt="Logo" decoding="async" style={{ width: 54, height: 54, margin: '0 auto 8px', display: 'block', borderRadius: '50%', objectFit: 'cover', border: `2px solid ${palette.ink}` }} />}
            <div style={{ fontFamily: "'Playfair Display', serif", fontSize: '21px', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.05em', color: palette.ink }}>{school?.name || 'School Name'}</div>
            {school?.motto && school.motto.trim() && (
              <div style={{ marginTop: 2, fontSize: '9.5px', fontStyle: 'italic', letterSpacing: '0.02em', color: pdfMode ? '#333' : '#555' }}>{school.motto.trim()}</div>
            )}
            {/* Address / email — printed below the motto, only when set */}
            {(school?.address?.trim() || school?.email?.trim()) && (
              <div style={{ marginTop: 3, fontSize: '8.5px', color: pdfMode ? '#333' : '#666', letterSpacing: '0.01em' }}>
                {[school?.address?.trim(), school?.email?.trim()].filter(Boolean).join('  ·  ')}
              </div>
            )}
            <div style={{ marginTop: 3, fontSize: '9px', letterSpacing: '0.15em', textTransform: 'uppercase', color: palette.muted, fontWeight: 600 }}>Learner Progress Report</div>
            <div style={{ marginTop: 10, display: 'inline-block', padding: '5px 22px', background: palette.headerBg, color: palette.headerText, fontWeight: 700, borderRadius: 20, fontSize: '9.5px', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
              {isSingleAssessment ? assessmentName.toUpperCase() : 'Term Summary'} <span style={{ color: pdfMode ? palette.headerText : '#c9a227' }}>·</span> {term.toUpperCase()}, {year}
            </div>
          </div>

          {/* Student Biodata — elegant 3-column card */}
          <div style={{ border: `1px solid ${palette.border}`, padding: '11px 18px', borderRadius: 10, background: pdfMode ? '#fff' : '#f8f8f5', marginBottom: 14 }}>
            <div style={{ fontSize: '13px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.02em', color: palette.ink, marginBottom: 8, paddingBottom: 6, borderBottom: `1px dashed ${pdfMode ? '#000' : '#c8c8c0'}` }}>
              {student.name}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '7px 16px' }}>
              {[
                ['ADMISSION NO.',    student.admission_number],
                ['GRADE / STREAM',   streamName.toUpperCase()],
                ['ACADEMIC TERM',    `${term.toUpperCase()}, ${year}`],
                ['TERM OPENS',       school?.next_term_begins_on
                                       ? new Date(school.next_term_begins_on + 'T00:00:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }).toUpperCase()
                                       : '—'],
                ['TERM CLOSES',      school?.current_term_ends_on
                                       ? new Date(school.current_term_ends_on + 'T00:00:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }).toUpperCase()
                                       : '—'],
                ['REPORT DATE',      reportDate.toUpperCase()],
              ].map(([label, value]) => (
                <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <span style={{ fontWeight: 700, fontSize: '7.5px', textTransform: 'uppercase', color: palette.muted, letterSpacing: '0.03em' }}>{label}</span>
                  <span style={{ fontSize: '9.5px', fontWeight: 600, color: pdfMode ? '#000' : '#222' }}>{value}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Performance Grid */}
          <div style={{ border: `1px solid ${palette.ink}`, borderRadius: 10, overflow: 'hidden', marginBottom: 16, pageBreakInside: 'avoid', boxShadow: pdfMode ? 'none' : '0 1px 3px rgba(0,0,0,0.06)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: "'JetBrains Mono', monospace", fontSize: '9px' }}>
              <thead>
                <tr style={{ background: palette.headerBg }}>
                  {COL_HEADERS.map((h, i) => (
                    <th key={h} style={{ padding: '8px 8px', textAlign: i === 0 ? 'left' : 'center', borderRight: i < COL_HEADERS.length - 1 ? `1px solid ${pdfMode ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.12)'}` : 'none', fontFamily: "'Inter', sans-serif", fontWeight: 700, fontSize: '9px', textTransform: 'uppercase', letterSpacing: '0.04em', color: palette.headerText, ...(i === 0 ? {} : { width: i === 2 ? 90 : 70 }) }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {reportRows.map((row, i) => {
                  const gColor = gradeColorFor(pdfMode, row.gradeColor)
                  return (
                    <tr key={row.key} style={{ borderBottom: `1px solid ${palette.border}`, background: row.isInfoRow ? (pdfMode ? '#fff' : '#fbfbf9') : (i % 2 === 0 ? '#fff' : palette.zebra) }}>
                      <td style={{ padding: '6px 8px', paddingLeft: row.isInfoRow ? 18 : 8, borderRight: `1px solid ${palette.border}`, fontWeight: row.isInfoRow ? 500 : 700, fontSize: row.isInfoRow ? '8.5px' : '9.5px', textTransform: row.isInfoRow ? 'none' : 'uppercase', color: row.isInfoRow ? palette.muted : palette.ink, fontStyle: row.isInfoRow ? 'italic' : 'normal' }}>
                        {row.subjectName}
                        {useLedger && asOfDate && correctedSubjectCodes.has(row.correctionFlagCode) && (
                          <div style={{ marginTop: 3, display: 'inline-block', fontWeight: 700, fontSize: '7.5px', textTransform: 'none', color: pdfMode ? '#000' : '#92400e', background: pdfMode ? '#fff' : '#fef3c7', border: `1px solid ${pdfMode ? '#000' : '#f59e0b'}`, borderRadius: 3, padding: '1px 5px' }}>
                            ⚠ Corrected after this date — view latest
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'center', borderRight: `1px solid ${palette.border}`, fontWeight: 600 }}>{fmtSection(row.score, row.outOf)}</td>
                      <td style={{ padding: '6px 8px', textAlign: 'center', borderRight: `1px solid ${palette.border}`, fontWeight: 700, fontSize: '9.5px' }}>{row.pct != null ? `${row.pct.toFixed(1)}%` : '—'}</td>
                      <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 900, fontSize: '10px', color: gColor, border: pdfMode ? '1px solid #000' : 'none', borderRadius: pdfMode ? 4 : 0 }}>{row.grade ?? '—'}</td>
                    </tr>
                  )
                })}
                <tr style={{ background: pdfMode ? '#eaeaea' : '#eeeee6', borderTop: `2px solid ${palette.ink}` }}>
                  <td style={{ padding: '7px 8px', borderRight: '1px solid #ccc', fontWeight: 900, fontSize: '9px', textTransform: 'uppercase', color: palette.ink }}>Overall Mean</td>
                  <td style={{ padding: '7px 8px', textAlign: 'center', borderRight: '1px solid #ccc', fontSize: '9px', color: palette.muted }}>Average across {validPcts.length} subjects</td>
                  <td style={{ padding: '7px 8px', textAlign: 'center', borderRight: '1px solid #ccc', fontWeight: 700, fontSize: '12px', color: palette.ink }}>{validPcts.length > 0 ? `${meanScore}%` : '—'}</td>
                  <td style={{ padding: '7px 8px', textAlign: 'center', fontWeight: 900, fontSize: '11px', color: pdfMode ? '#000' : (validPcts.length > 0 ? overallColor : '#555') }}>{validPcts.length > 0 ? overallGrade : '—'}</td>
                </tr>
                <tr style={{ background: palette.zebra, borderTop: `1px solid ${palette.border}` }}>
                  <td style={{ padding: '5px 8px', borderRight: '1px solid #ccc', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase', color: palette.ink }}>Position in Class</td>
                  <td colSpan={3} style={{ padding: '5px 8px', textAlign: 'center', fontWeight: 700, fontSize: '10px', color: palette.ink }}>{classPositionLabel}</td>
                </tr>
                <tr style={{ background: pdfMode ? '#eaeaea' : '#eeeee6', borderTop: `1px solid ${palette.border}` }}>
                  <td style={{ padding: '5px 8px', borderRight: '1px solid #ccc', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase', color: palette.ink }}>Position in Stream</td>
                  <td colSpan={3} style={{ padding: '5px 8px', textAlign: 'center', fontWeight: 700, fontSize: '10px', color: palette.ink }}>{streamPositionLabel}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Overall Performance Banner */}
          <div style={{ border: `1px solid ${palette.border}`, borderRadius: 10, padding: '9px 16px', background: pdfMode ? '#fff' : 'linear-gradient(135deg, #f8f8f5 0%, #f0f0ea 100%)', marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div><span style={{ fontSize: '9px', textTransform: 'uppercase', fontWeight: 800, color: palette.ink, letterSpacing: '0.03em' }}>Overall Performance </span>{validPcts.length > 0 ? <span style={{ fontSize: '10px', fontWeight: 700, color: pdfMode ? '#000' : overallColor, marginLeft: 6 }}>{overallGrade} — {overallLabel}</span> : <span style={{ fontSize: '9.5px', fontWeight: 600, color: palette.muted, marginLeft: 6 }}>No marks recorded</span>}</div>
            <div style={{ display: 'flex', gap: 14 }}>{[['EE', 'Exceeding'], ['ME', 'Meeting'], ['AE', 'Approaching'], ['BE', 'Below']].map(([c, d]) => <span key={c} style={{ fontSize: '9px', color: pdfMode ? '#333' : '#555' }}><strong style={{ color: palette.ink }}>{c}</strong> {d}</span>)}</div>
          </div>

          {/* Sign-off Block — Class Teacher (left) + Head of Institution (right)
              Respects school.report_card_remarks_enabled (migration_s53): when
              explicitly false, the entire block is omitted from the tree (not
              just visually hidden) so it takes up no layout space and never
              prints blank. Defaults to shown when the field is absent/undefined
              (e.g. not-yet-migrated cached school rows). */}
          {school?.report_card_remarks_enabled !== false && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 14, pageBreakInside: 'avoid' }}>
              {/* Left — Class Teacher */}
              <div style={{ display: 'flex', flexDirection: 'column', border: `1px solid ${palette.border}`, borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontWeight: 800, fontSize: '9px', textTransform: 'uppercase', letterSpacing: '0.04em', color: palette.ink, marginBottom: 5 }}>Class Teacher's Remarks</div>
                {teacherRemark && (
                  <div style={{ fontSize: '9.5px', fontStyle: 'italic', color: pdfMode ? '#000' : '#333', paddingBottom: 4, borderBottom: `1px solid ${palette.border}` }}>{teacherRemark}</div>
                )}
                <RuledLines count={2} mt={teacherRemark ? 5 : 2} />
                <div style={{ width: '100%', marginTop: 8 }}>
                  <div style={{ borderBottom: '1px solid #999', height: 28 }} />
                  <div style={{ fontSize: '8.5px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', marginTop: 4, color: palette.muted }}>Class Teacher · Signature</div>
                </div>
              </div>

              {/* Right — Head of Institution */}
              <div style={{ display: 'flex', flexDirection: 'column', border: `1px solid ${palette.border}`, borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontWeight: 800, fontSize: '9px', textTransform: 'uppercase', letterSpacing: '0.04em', color: palette.ink, marginBottom: 5 }}>Head of Institution Remarks</div>
                {headRemark && (
                  <div style={{ fontSize: '9.5px', fontStyle: 'italic', color: pdfMode ? '#000' : '#333', paddingBottom: 4, borderBottom: `1px solid ${palette.border}` }}>{headRemark}</div>
                )}
                <RuledLines count={2} mt={headRemark ? 5 : 2} />
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 8, gap: 10 }}>
                  <div style={{ flex: 1 }}>
                    {school?.principal_signature_url ? (
                      <img
                        src={school.principal_signature_url}
                        alt="Head of Institution Signature"
                        decoding="async"
                        style={{ height: 28, maxWidth: '100%', objectFit: 'contain', display: 'block' }}
                      />
                    ) : (
                      <div style={{ borderBottom: '1px solid #999', height: 28 }} />
                    )}
                    <div style={{ fontSize: '8.5px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', marginTop: 4, color: palette.muted }}>Head of Institution · Signature</div>
                  </div>
                  {school?.stamp_url ? (
                    <img
                      src={school.stamp_url}
                      alt="Official Stamp"
                      decoding="async"
                      style={{ width: 50, height: 42, objectFit: 'contain', flexShrink: 0 }}
                    />
                  ) : (
                    <div style={{ width: 50, height: 42, border: `1px dashed ${pdfMode ? '#000' : '#bbb'}`, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', color: palette.muted, fontSize: '7.5px', textAlign: 'center', flexShrink: 0 }}>Official Stamp</div>
                  )}
                </div>
              </div>
            </div>
          )}

          <div style={{ textAlign: 'center', paddingTop: 10, borderTop: `2px solid ${palette.ink}`, fontSize: '8.5px', textTransform: 'uppercase', letterSpacing: '0.04em', color: palette.muted, fontWeight: 600 }}>
            {school?.name || 'School'} <span style={{ color: palette.accent }}>·</span> Official Academic Report <span style={{ color: palette.accent }}>·</span> {year}
          </div>
        </div>
      </div>
    )
  }
)

export default ReportCardView