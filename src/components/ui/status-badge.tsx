import { cn } from "@/lib/utils";

export type Status =
  | "on_time"
  | "late"
  | "absent"
  | "on_leave"
  | "approved"
  | "pending"
  | "rejected"
  | "open"
  | "closed"
  | "scheduled"
  | "completed"
  | "cancelled"
  | "resolved"; // Phase 14 — disciplinary cases

const STATUS_LABEL: Record<Status, string> = {
  on_time: "On time",
  late: "Late",
  absent: "Absent",
  on_leave: "On leave",
  approved: "Approved",
  pending: "Pending",
  rejected: "Rejected",
  open: "Open",
  closed: "Closed",
  scheduled: "Scheduled",
  completed: "Completed",
  cancelled: "Cancelled",
  resolved: "Resolved",
};

// Maps every status a user will ever see, across both Attendance and Leave,
// onto the three-color system fixed in SRS 4.1.1. Adding a new status later
// (e.g. a Supervisor-tier state) is one line here, not a new color.
const STATUS_TONE: Record<Status, "green" | "amber" | "red"> = {
  on_time: "green",
  approved: "green",
  on_leave: "green",
  open: "green",
  completed: "green",
  resolved: "green", // Phase 14 — a resolved case is a closed/positive outcome
  late: "amber",
  pending: "amber",
  closed: "amber",
  scheduled: "amber",
  absent: "red",
  rejected: "red",
  cancelled: "red",
};

const TONE_CLASSES = {
  green: "bg-status-green-bg text-status-green",
  amber: "bg-status-amber-bg text-status-amber",
  red: "bg-status-red-bg text-status-red",
};

export function StatusBadge({
  status,
  className,
}: {
  status: Status;
  className?: string;
}) {
  const tone = STATUS_TONE[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium",
        TONE_CLASSES[tone],
        className,
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          tone === "green" && "bg-status-green",
          tone === "amber" && "bg-status-amber",
          tone === "red" && "bg-status-red",
        )}
      />
      {STATUS_LABEL[status]}
    </span>
  );
}
