import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { periodBounds } from "@/lib/payroll/period";
import {
  formatKes,
  formatShortDate,
  reversedFootnote,
  type PayslipEmployee,
  type PayslipModel,
} from "@/lib/payroll/payslip-model";

/**
 * Phase 23 (FR-SLP-01 .. FR-SLP-08) — the one-page A4 payslip.
 *
 * Pure presentation: every figure and every line of wording comes from the
 * PayslipModel built in payslip-model.ts, the same model the on-screen
 * /me/payslip page renders. Nothing is computed here.
 *
 * Design rules (from the guide): ONE brand colour plus neutral greys,
 * generous whitespace, right-aligned numerals, legible when printed in
 * greyscale (the brand colour is only ever used as a fill with white text, or
 * as a thin rule — never as the sole carrier of meaning, and Phase 22 already
 * guarantees ≥ 4.5:1 contrast against white), consistent "KES 0.00" money.
 *
 * Renders server-side via renderToBuffer() (Node only). Never imported from a
 * "use client" file.
 */

export type PayslipBranding = {
  name: string;
  brandColor: string; // always a valid #RRGGBB (resolveBrandColor)
  addressLine: string | null;
};

export type PayslipLogo = {
  bytes: Uint8Array;
  type: "png" | "jpg";
  width: number;
  height: number;
};

export type PayslipPdfData = {
  model: PayslipModel;
  employee: PayslipEmployee;
  branding: PayslipBranding;
  logo: PayslipLogo | null;
  /** Already formatted, e.g. "3 Oct 2026, 14:05 EAT". */
  generatedAt: string;
};

const INK = "#1F2933";
const MUTED = "#6B7280";
const RULE = "#E5E7EB";
const TINT = "#F5F6F8";
const MARGIN = 36;

const styles = StyleSheet.create({
  page: {
    paddingTop: 0,
    paddingBottom: 64,
    fontSize: 9.5,
    fontFamily: "Helvetica",
    color: INK,
  },
  band: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 20,
    paddingHorizontal: MARGIN,
  },
  bandLeft: { flexDirection: "row", alignItems: "center", flexShrink: 1 },
  logoChip: { backgroundColor: "#FFFFFF", borderRadius: 3, padding: 3, marginRight: 12 },
  orgName: { fontSize: 14, fontFamily: "Helvetica-Bold", color: "#FFFFFF" },
  address: { fontSize: 8, color: "#FFFFFF", opacity: 0.85, marginTop: 2 },
  bandRight: { alignItems: "flex-end", marginLeft: 16 },
  bandTitle: { fontSize: 11, fontFamily: "Helvetica-Bold", color: "#FFFFFF" },
  provisionalPill: {
    marginTop: 5,
    borderWidth: 0.75,
    borderColor: "#FFFFFF",
    borderRadius: 8,
    paddingVertical: 1.5,
    paddingHorizontal: 7,
  },
  provisionalText: { fontSize: 6.5, color: "#FFFFFF", letterSpacing: 0.8 },

  body: { paddingHorizontal: MARGIN, paddingTop: 22 },

  employeeBlock: { flexDirection: "row", marginBottom: 18 },
  employeeCol: { flex: 1 },
  field: { marginBottom: 8 },
  fieldLabel: { fontSize: 7, color: MUTED, letterSpacing: 0.7, textTransform: "uppercase", marginBottom: 2 },
  fieldValue: { fontSize: 10, fontFamily: "Helvetica-Bold" },

  summary: { flexDirection: "row", marginBottom: 20 },
  summaryBox: { flex: 1, backgroundColor: TINT, borderRadius: 4, paddingVertical: 10, paddingHorizontal: 12 },
  summaryGap: { width: 8 },
  summaryLabel: { fontSize: 7, letterSpacing: 0.7, textTransform: "uppercase", color: MUTED, marginBottom: 4 },
  summaryValue: { fontSize: 12, fontFamily: "Helvetica-Bold", textAlign: "right" },

  section: { marginBottom: 16 },
  sectionTitle: {
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    paddingBottom: 4,
    marginBottom: 2,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    paddingVertical: 4.5,
    borderBottomWidth: 0.5,
    borderBottomColor: RULE,
  },
  rowMain: { flex: 1, paddingRight: 16 },
  rowAmount: { width: 96, textAlign: "right" },
  rowNote: { fontSize: 7.5, color: MUTED, marginTop: 1.5 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingTop: 6 },
  totalLabel: { fontFamily: "Helvetica-Bold" },
  totalValue: { width: 96, textAlign: "right", fontFamily: "Helvetica-Bold" },
  empty: { color: MUTED, paddingVertical: 5 },
  footnote: { fontSize: 7.5, color: MUTED, marginTop: 2 },

  footer: {
    position: "absolute",
    bottom: 26,
    left: MARGIN,
    right: MARGIN,
    borderTopWidth: 0.5,
    borderTopColor: RULE,
    paddingTop: 7,
    fontSize: 7.5,
    color: MUTED,
  },
  footerLine: { flexDirection: "row", justifyContent: "space-between" },
  footerProvisional: { fontFamily: "Helvetica-Bold", color: INK, marginBottom: 2 },
});

const LOGO_BOX_HEIGHT = 30;
const LOGO_MAX_WIDTH = 110;

function logoSize(logo: PayslipLogo): { width: number; height: number } {
  const ratio = logo.width / logo.height;
  const width = Math.min(LOGO_MAX_WIDTH, LOGO_BOX_HEIGHT * ratio);
  return { width, height: width / ratio };
}

function Field({ label, value, capitalise }: { label: string; value: string | null; capitalise?: boolean }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={[styles.fieldValue, capitalise ? { textTransform: "capitalize" } : {}]}>{value ?? "—"}</Text>
    </View>
  );
}

function SummaryBox({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <View style={[styles.summaryBox, accent ? { backgroundColor: accent } : {}]}>
      <Text style={[styles.summaryLabel, accent ? { color: "#FFFFFF" } : {}]}>{label}</Text>
      <Text style={[styles.summaryValue, accent ? { color: "#FFFFFF" } : {}]}>{value}</Text>
    </View>
  );
}

export function PayslipDocument({ data }: { data: PayslipPdfData }) {
  const { model, employee, branding, logo, generatedAt } = data;
  const accent = branding.brandColor;
  const { start, end } = periodBounds(model.period);
  const periodRange = `${formatShortDate(start)} – ${formatShortDate(end)} ${end.slice(0, 4)}`;
  const footnote = reversedFootnote(model.reversedCount);

  return (
    <Document title={`Payslip — ${model.periodLabel} — ${employee.fullName}`} author={branding.name}>
      <Page size="A4" style={styles.page}>
        {/* 1. Header band */}
        <View style={[styles.band, { backgroundColor: accent }]}>
          <View style={styles.bandLeft}>
            {logo && (
              <View style={styles.logoChip}>
                {/* react-pdf <Image> is a PDF primitive with no alt prop; the org name is printed beside it. */}
                {/* eslint-disable-next-line jsx-a11y/alt-text */}
                <Image src={{ data: Buffer.from(logo.bytes), format: logo.type }} style={logoSize(logo)} />
              </View>
            )}
            <View style={{ flexShrink: 1 }}>
              <Text style={styles.orgName}>{branding.name}</Text>
              {branding.addressLine && branding.addressLine.trim() !== "" && (
                <Text style={styles.address}>{branding.addressLine}</Text>
              )}
            </View>
          </View>
          <View style={styles.bandRight}>
            <Text style={styles.bandTitle}>Payslip — {model.periodLabel}</Text>
            {model.provisional && (
              <View style={styles.provisionalPill}>
                <Text style={styles.provisionalText}>PROVISIONAL</Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.body}>
          {/* 2. Employee block */}
          <View style={styles.employeeBlock}>
            <View style={styles.employeeCol}>
              <Field label="Employee" value={employee.fullName} />
              <Field label="Department" value={employee.departmentName} />
              <Field label="Employment type" value={employee.employmentType} capitalise />
            </View>
            <View style={styles.employeeCol}>
              <Field label="Pay period" value={periodRange} />
              <Field label="Position" value={employee.jobTitle} />
            </View>
          </View>

          {/* 3. Summary strip */}
          <View style={styles.summary}>
            <SummaryBox label="Earnings" value={formatKes(model.earnings)} />
            <View style={styles.summaryGap} />
            <SummaryBox label="Deductions" value={formatKes(model.totalDeductions)} />
            <View style={styles.summaryGap} />
            <SummaryBox label="Net pay" value={formatKes(model.netPay)} accent={accent} />
          </View>

          {/* 4. Earnings */}
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: accent, borderBottomWidth: 1, borderBottomColor: accent }]}>
              Earnings
            </Text>
            <View style={styles.row} wrap={false}>
              <Text style={styles.rowMain}>Base salary</Text>
              <Text style={styles.rowAmount}>{formatKes(model.baseSalary)}</Text>
            </View>
            {model.bonuses.map((b, i) => (
              <View style={styles.row} key={i} wrap={false}>
                <Text style={styles.rowMain}>{b.label}</Text>
                <Text style={styles.rowAmount}>{formatKes(b.amount)}</Text>
              </View>
            ))}
            {model.overtime && (
              <View style={styles.row} wrap={false}>
                <View style={styles.rowMain}>
                  <Text>{model.overtime.label}</Text>
                  <Text style={styles.rowNote}>{model.overtime.dateText}</Text>
                </View>
                <Text style={styles.rowAmount}>{formatKes(model.overtime.amount)}</Text>
              </View>
            )}
            {model.nightShift && (
              <View style={styles.row} wrap={false}>
                <View style={styles.rowMain}>
                  <Text>{model.nightShift.label}</Text>
                  <Text style={styles.rowNote}>{model.nightShift.dateText}</Text>
                </View>
                <Text style={styles.rowAmount}>{formatKes(model.nightShift.amount)}</Text>
              </View>
            )}
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>Total earnings</Text>
              <Text style={styles.totalValue}>{formatKes(model.earnings)}</Text>
            </View>
          </View>

          {/* 5. Deductions */}
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: accent, borderBottomWidth: 1, borderBottomColor: accent }]}>
              Deductions
            </Text>
            {model.deductions.length === 0 && <Text style={styles.empty}>No deductions this period.</Text>}
            {model.deductions.map((d, i) => (
              <View style={styles.row} key={i} wrap={false}>
                <View style={styles.rowMain}>
                  <Text>{d.label}</Text>
                  {d.dateText && <Text style={styles.rowNote}>{d.dateText}</Text>}
                </View>
                <Text style={styles.rowAmount}>{formatKes(d.amount)}</Text>
              </View>
            ))}
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>Total deductions</Text>
              <Text style={styles.totalValue}>{formatKes(model.totalDeductions)}</Text>
            </View>
            {footnote && <Text style={styles.footnote}>{footnote}</Text>}
          </View>
        </View>

        {/* 6. Footer */}
        <View style={styles.footer} fixed>
          {model.provisional && (
            <Text style={styles.footerProvisional}>
              Provisional — this pay period is still open, so figures may change until it is closed.
            </Text>
          )}
          <View style={styles.footerLine}>
            <Text>Generated {generatedAt}</Text>
            <Text>Questions? Contact your HR administrator.</Text>
          </View>
        </View>
      </Page>
    </Document>
  );
}
