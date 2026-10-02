import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";

/**
 * Phase 10 (FR-PAY-01/02/03) — the PDF layout for a single employee/pay
 * period payslip. Pure presentation: every number it prints is computed
 * by buildPayslipData() in payslip.ts, not here, so the "what counts as
 * a deduction" logic stays in one place (the same rule the existing
 * /me/payslip page already reads from).
 *
 * @react-pdf/renderer renders this to a Buffer server-side (Node runtime
 * only — it is not an Edge-compatible package) via renderToBuffer(), see
 * generatePayslipPdf() in payslip.ts. It is never imported from a "use
 * client" file.
 */

const styles = StyleSheet.create({
  page: {
    padding: 40,
    fontSize: 10,
    fontFamily: "Helvetica",
    color: "#1a1a1a",
  },
  header: {
    marginBottom: 20,
    borderBottom: "2 solid #1a1a1a",
    paddingBottom: 12,
  },
  orgName: {
    fontSize: 16,
    fontFamily: "Helvetica-Bold",
  },
  title: {
    fontSize: 11,
    marginTop: 4,
    color: "#444444",
  },
  section: {
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 9,
    fontFamily: "Helvetica-Bold",
    textTransform: "uppercase",
    color: "#666666",
    marginBottom: 6,
    letterSpacing: 0.5,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  label: {
    color: "#555555",
  },
  value: {
    fontFamily: "Helvetica-Bold",
  },
  table: {
    marginTop: 4,
  },
  tableHeaderRow: {
    flexDirection: "row",
    borderBottom: "1 solid #cccccc",
    paddingBottom: 4,
    marginBottom: 4,
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 3,
    borderBottom: "0.5 solid #eeeeee",
  },
  colDate: { width: "25%" },
  colType: { width: "40%" },
  colAmount: { width: "35%", textAlign: "right" },
  tableHeaderText: {
    fontFamily: "Helvetica-Bold",
    fontSize: 8,
    textTransform: "uppercase",
    color: "#666666",
  },
  reversedText: {
    color: "#999999",
    textDecoration: "line-through",
  },
  totalsBox: {
    marginTop: 16,
    borderTop: "1 solid #cccccc",
    paddingTop: 8,
  },
  netPayRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
    paddingTop: 6,
    borderTop: "2 solid #1a1a1a",
  },
  netPayLabel: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
  },
  netPayValue: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
  },
  footer: {
    position: "absolute",
    bottom: 30,
    left: 40,
    right: 40,
    fontSize: 8,
    color: "#999999",
    borderTop: "0.5 solid #eeeeee",
    paddingTop: 8,
  },
});

export type PayslipDeductionLine = {
  work_date: string;
  deduction_type: string;
  amount: number;
  is_reversed: boolean;
};

export type PayslipBonusLine = {
  category: string;
  reason: string;
  amount: number;
};

export type PayslipData = {
  organizationName: string;
  employee: {
    fullName: string;
    departmentName: string | null;
    jobTitle: string | null;
    employmentType: string | null;
  };
  periodLabel: string; // e.g. "August 2026"
  baseSalary: number;
  bonuses: PayslipBonusLine[];
  totalBonuses: number;
  deductions: PayslipDeductionLine[];
  totalDeductions: number;
  netPay: number;
  generatedAt: string; // ISO timestamp, formatted at render time
};

function formatKes(amount: number): string {
  return `KES ${amount.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function PayslipDocument({ data }: { data: PayslipData }) {
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.orgName}>{data.organizationName}</Text>
          <Text style={styles.title}>Payslip — {data.periodLabel}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Employee</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Name</Text>
            <Text style={styles.value}>{data.employee.fullName}</Text>
          </View>
          {data.employee.departmentName && (
            <View style={styles.row}>
              <Text style={styles.label}>Department</Text>
              <Text style={styles.value}>{data.employee.departmentName}</Text>
            </View>
          )}
          {data.employee.jobTitle && (
            <View style={styles.row}>
              <Text style={styles.label}>Position</Text>
              <Text style={styles.value}>{data.employee.jobTitle}</Text>
            </View>
          )}
          {data.employee.employmentType && (
            <View style={styles.row}>
              <Text style={styles.label}>Employment type</Text>
              <Text style={[styles.value, { textTransform: "capitalize" }]}>
                {data.employee.employmentType}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Earnings</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Base salary</Text>
            <Text style={styles.value}>{formatKes(data.baseSalary)}</Text>
          </View>
          {data.bonuses.map((b, i) => (
            <View style={styles.row} key={i}>
              <Text style={[styles.label, { textTransform: "capitalize" }]}>
                Bonus — {b.category}: {b.reason.length > 40 ? `${b.reason.slice(0, 39)}…` : b.reason}
              </Text>
              <Text style={styles.value}>+{formatKes(b.amount)}</Text>
            </View>
          ))}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Deductions</Text>
          <View style={styles.table}>
            <View style={styles.tableHeaderRow}>
              <Text style={[styles.colDate, styles.tableHeaderText]}>Date</Text>
              <Text style={[styles.colType, styles.tableHeaderText]}>Type</Text>
              <Text style={[styles.colAmount, styles.tableHeaderText]}>Amount</Text>
            </View>
            {data.deductions.map((d, i) => (
              <View style={styles.tableRow} key={i}>
                <Text style={[styles.colDate, ...(d.is_reversed ? [styles.reversedText] : [])]}>
                  {d.work_date}
                </Text>
                <Text
                  style={[
                    styles.colType,
                    ...(d.is_reversed ? [styles.reversedText] : []),
                    { textTransform: "capitalize" },
                  ]}
                >
                  {d.deduction_type}
                  {d.is_reversed ? " (reversed)" : ""}
                </Text>
                <Text style={[styles.colAmount, ...(d.is_reversed ? [styles.reversedText] : [])]}>
                  {formatKes(d.amount)}
                </Text>
              </View>
            ))}
            {data.deductions.length === 0 && (
              <Text style={{ color: "#999999", marginTop: 4 }}>No deductions this period.</Text>
            )}
          </View>
        </View>

        <View style={styles.totalsBox}>
          {data.totalBonuses > 0 && (
            <View style={styles.row}>
              <Text style={styles.label}>Total bonuses</Text>
              <Text style={styles.value}>+{formatKes(data.totalBonuses)}</Text>
            </View>
          )}
          <View style={styles.row}>
            <Text style={styles.label}>Total deductions</Text>
            <Text style={styles.value}>-{formatKes(data.totalDeductions)}</Text>
          </View>
          <View style={styles.netPayRow}>
            <Text style={styles.netPayLabel}>Net pay</Text>
            <Text style={styles.netPayValue}>{formatKes(data.netPay)}</Text>
          </View>
        </View>

        <Text style={styles.footer}>
          Generated {data.generatedAt} · System-generated payslip — contact your HR administrator with any queries.
        </Text>
      </Page>
    </Document>
  );
}
