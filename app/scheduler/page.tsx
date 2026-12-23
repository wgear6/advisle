"use client";

import { useState, useCallback, useEffect } from "react";
import { colors, radius, shadow } from "@/lib/theme";
import PrivacyNote from "@/components/PrivacyNote";

const RATE_LIMIT_MSG = "You've hit the hourly limit — please wait a bit and try again.";

// ─── Types ────────────────────────────────────────────────────────────────────

interface RemainingCourse {
  subject: string;
  number: string;
  title: string;
  credits: number;
  requirement_category: string;
}

interface ParsedAudit {
  remaining_courses: RemainingCourse[];
  in_progress_courses: { subject: string; number: string; title: string; credits: number }[];
  completed_courses: { subject: string; number: string; title: string; credits?: number }[];
  student_name: string | null;
  major: string | null;
  credits_completed: number | null;
  credits_remaining: number | null;
}

interface BlockedTime {
  day: string;
  startTime: string;
  endTime: string;
}

interface ScheduledCourse {
  subject: string;
  number: string;
  title: string;
  crn: string;
  section: string;
  type: string;
  days: string[];
  startTime: string;
  endTime: string;
  instructor: string;
  credits: number;
  building: string;
  room: string;
  requirement_category: string;
  maxEnrollment?: number;
  currentEnrollment?: number;
  seatsAvailable?: number;
  isFull?: boolean;
  companionLab?: boolean;
}

interface RMPRating {
  firstName: string;
  lastName: string;
  avgRating: number;
  avgDifficulty: number;
  numRatings: number;
}

interface SectionOption {
  subject: string;
  number: string;
  title: string;
  crn: string;
  section: string;
  type: string;
  days: string[];
  startTime: string;
  endTime: string;
  instructor: string;
  credits: number;
  building: string;
  room: string;
  maxEnrollment?: number;
  currentEnrollment?: number;
  seatsAvailable?: number;
  isFull?: boolean;
}

interface GeneratedSchedule {
  recommended_schedule: ScheduledCourse[];
  total_credits: number;
  notes: string;
  unscheduled_courses: string[];
}

interface MinorSuggestion {
  name: string;
  courses_needed: number;
  courses_satisfied: number;
  total_specific_courses: number;
  elective_credits: number;
  total_credits_needed: number;
  missing_required: { subject: string; number: string; title: string; credits: number; requirement_category: string }[];
  elective_note: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DAYS = ["M", "T", "W", "R", "F"];
const DAY_LABELS: Record<string, string> = {
  M: "Monday", T: "Tuesday", W: "Wednesday", R: "Thursday", F: "Friday",
};

const TIME_SLOTS = Array.from({ length: 28 }, (_, i) => {
  const totalMin = 7 * 60 + i * 30;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}); // 07:00 – 20:30 in 30-min steps

const CATEGORY_COLORS: Record<string, string> = {
  "Major Core": "#2563eb",
  "Major Elective": "#7c3aed",
  "General Education": "#059669",
  "Free Elective": "#d97706",
  Other: "#6b7280",
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function seatsBadge(max?: number, current?: number, seats?: number): { label: string; bg: string; color: string } | null {
  if (!max || max === 0) return null;
  if (seats === 0) return { label: "Full", bg: "#fee2e2", color: "#dc2626" };
  const pctFull = current! / max;
  if (pctFull >= 0.75) return { label: `${seats} seats left`, bg: "#fff7ed", color: "#c2410c" };
  return { label: `${seats} / ${max} seats`, bg: "#f0fdf4", color: "#15803d" };
}

function formatTime(t: string): string {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  const hour = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return `${hour}:${String(m).padStart(2, "0")} ${ampm}`;
}

// ─── ICS Export ───────────────────────────────────────────────────────────────

const DAY_TO_RRULE: Record<string, string> = { M: "MO", T: "TU", W: "WE", R: "TH", F: "FR" };
const DAY_OFFSET: Record<string, number> = { M: 0, T: 1, W: 2, R: 3, F: 4 };

function icsDateLocal(date: Date, timeStr: string): string {
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const [h, m] = timeStr.split(":");
  return `${y}${mo}${d}T${h}${m}00`;
}

function generateICS(schedule: GeneratedSchedule): string {
  // UVM Spring 2027: Jan 18 (Mon, week of MLK Day) – May 7
  const semesterStart = new Date(2027, 0, 18);
  const untilStr = "20270508T000000Z";

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Advisle//Degree Scheduler//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Advisle Spring 2027",
    "X-WR-TIMEZONE:America/New_York",
  ];

  for (const course of schedule.recommended_schedule) {
    if (!course.days?.length || !course.startTime || course.startTime === "TBA") continue;

    const sortedDays = [...course.days].sort((a, b) => (DAY_OFFSET[a] ?? 0) - (DAY_OFFSET[b] ?? 0));
    const firstDate = new Date(semesterStart);
    firstDate.setDate(semesterStart.getDate() + (DAY_OFFSET[sortedDays[0]] ?? 0));

    const byday = sortedDays.map((d) => DAY_TO_RRULE[d] ?? d).join(",");
    const location = [course.building, course.room].filter(Boolean).join(" ");
    const description = [
      `Instructor: ${course.instructor || "TBA"}`,
      `CRN: ${course.crn}`,
      `Section: ${course.section}`,
      course.companionLab ? `Category: Lab (included in lecture credits)` : `Category: ${course.requirement_category}`,
      course.companionLab ? `Credits: Included with lecture` : `Credits: ${course.credits}`,
    ].join("\\n");

    lines.push("BEGIN:VEVENT");
    lines.push(`DTSTART;TZID=America/New_York:${icsDateLocal(firstDate, course.startTime)}`);
    lines.push(`DTEND;TZID=America/New_York:${icsDateLocal(firstDate, course.endTime)}`);
    lines.push(`RRULE:FREQ=WEEKLY;BYDAY=${byday};UNTIL=${untilStr}`);
    lines.push(`SUMMARY:${course.subject} ${course.number} - ${course.title}`);
    lines.push(`DESCRIPTION:${description}`);
    if (location) lines.push(`LOCATION:${location}`);
    lines.push(`UID:advisle-${course.crn}-spring2027@advisle.com`);
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

function downloadICS(schedule: GeneratedSchedule) {
  const content = generateICS(schedule);
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "advisle-spring2027.ics";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─── Components ───────────────────────────────────────────────────────────────

function Step({ n, label, active, done }: { n: number; label: string; active: boolean; done: boolean }) {
  return (
    <div className="adv-step" style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div style={{
        width: 28, height: 28, borderRadius: "50%",
        background: done ? "#059669" : active ? "#2563eb" : "#e5e7eb",
        color: done || active ? "#fff" : "#9ca3af",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 13, fontWeight: 700, flexShrink: 0,
      }}>
        {done ? "✓" : n}
      </div>
      <span style={{ fontSize: 14, fontWeight: active ? 600 : 400, color: active ? "#111" : "#6b7280" }}>
        {label}
      </span>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function Home() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [file, setFile] = useState<File | null>(null);
  const [audit, setAudit] = useState<ParsedAudit | null>(null);
  const [blockedTimes, setBlockedTimes] = useState<BlockedTime[]>([]);
  const [schedule, setSchedule] = useState<GeneratedSchedule | null>(null);
  const [scheduleId, setScheduleId] = useState<string | null>(null);
  const [shareName, setShareName] = useState("");
  const [shareNameSaved, setShareNameSaved] = useState(false);
  const [shareNameSaving, setShareNameSaving] = useState(false);
  const [rmpRatings, setRmpRatings] = useState<Record<string, RMPRating | null>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [targetCredits, setTargetCredits] = useState(15);

  // Section switcher state
  const [switchingCrn, setSwitchingCrn] = useState<string | null>(null);
  const [altSections, setAltSections] = useState<Record<string, SectionOption[]>>({});
  const [loadingAlt, setLoadingAlt] = useState<string | null>(null);

  // Custom notes
  const [customNotes, setCustomNotes] = useState("");

  // Graduate course option
  const [includeGradCourses, setIncludeGradCourses] = useState(false);

  // Course removal / replacement
  const [excludedCourses, setExcludedCourses] = useState<{ subject: string; number: string }[]>([]);
  const [replacingCourse, setReplacingCourse] = useState(false);

  // Minor explorer
  const [minorSuggestions, setMinorSuggestions] = useState<MinorSuggestion[]>([]);
  const [selectedMinors, setSelectedMinors] = useState<string[]>([]);
  const [minorMissingCourses, setMinorMissingCourses] = useState<Record<string, RemainingCourse[]>>({});
  const [showAllMinors, setShowAllMinors] = useState(false);

  // Handoff from /pathfinder: reuse the already-parsed audit + chosen minors
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem("advisle:pathfinder-handoff");
      sessionStorage.removeItem("advisle:pathfinder-handoff");
    } catch {
      return;
    }
    if (!raw) return;
    try {
      const { audit: a, minors } = JSON.parse(raw) as { audit: ParsedAudit; minors: MinorSuggestion[] };
      if (!a || !Array.isArray(a.remaining_courses)) return;
      setAudit(a);
      setStep(2);
      setMinorSuggestions(minors ?? []);
      setSelectedMinors((minors ?? []).map((m) => m.name));
      setMinorMissingCourses(
        Object.fromEntries(
          (minors ?? []).map((m) => [
            m.name,
            m.missing_required.map((c) => ({ subject: c.subject, number: c.number, title: c.title, credits: c.credits, requirement_category: "Minor" })),
          ])
        )
      );
      fetch("/api/minor-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed_courses: a.completed_courses ?? [], in_progress_courses: a.in_progress_courses ?? [], major: a.major ?? null }),
      })
        .then((r) => r.json())
        .then((d) => {
          const fresh: MinorSuggestion[] = d.suggestions ?? [];
          const names = new Set(fresh.map((f) => f.name));
          // keep selected minors visible even if they're outside the default "close" cutoff
          setMinorSuggestions([...(minors ?? []).filter((m) => !names.has(m.name)), ...fresh]);
        })
        .catch(() => {});
    } catch {
      // bad payload — fall back to normal upload flow
    }
  }, []);

  // Report bad schedule
  const [showReportForm, setShowReportForm] = useState(false);
  const [reportFeedback, setReportFeedback] = useState("");
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);

  // Blocked time form state
  const [blockDay, setBlockDay] = useState("M");
  const [blockStart, setBlockStart] = useState("09:00");
  const [blockEnd, setBlockEnd] = useState("17:00");

  // Pinned CRNs
  const [pinnedCrns, setPinnedCrns] = useState<string[]>([]);
  const [pinnedCrnInput, setPinnedCrnInput] = useState("");

  // ── Step 1: Upload & Parse ──

  const handleFile = useCallback((f: File) => {
    if (f.type !== "application/pdf") {
      setError("Please upload a PDF file.");
      return;
    }
    setFile(f);
    setError(null);
  }, []);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) handleFile(f);
  };

  const parseAudit = async () => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/parse-audit", { method: "POST", body: fd });
      if (res.status === 429) throw new Error(RATE_LIMIT_MSG);
      if (!res.ok) throw new Error("Failed to parse PDF");
      const data: ParsedAudit = await res.json();
      setAudit(data);
      setStep(2);

      // Fetch minor suggestions in background
      fetch("/api/minor-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          completed_courses: data.completed_courses ?? [],
          in_progress_courses: data.in_progress_courses ?? [],
          major: data.major ?? null,
        }),
      })
        .then((r) => r.json())
        .then((d) => setMinorSuggestions(d.suggestions ?? []))
        .catch(() => {});
    } catch (e) {
      setError(e instanceof Error && e.message === RATE_LIMIT_MSG ? RATE_LIMIT_MSG : "Could not parse your degree audit. Make sure it's a UVM audit PDF.");
    } finally {
      setLoading(false);
    }
  };

  // ── Step 2: Block Times ──

  const addBlock = () => {
    if (blockStart >= blockEnd) {
      setError("End time must be after start time.");
      return;
    }
    setBlockedTimes((prev) => [...prev, { day: blockDay, startTime: blockStart, endTime: blockEnd }]);
    setError(null);
  };

  const removeBlock = (i: number) => {
    setBlockedTimes((prev) => prev.filter((_, idx) => idx !== i));
  };

  const addPinnedCrn = () => {
    const crn = pinnedCrnInput.trim();
    if (!crn || pinnedCrns.includes(crn)) return;
    setPinnedCrns((prev) => [...prev, crn]);
    setPinnedCrnInput("");
  };

  // Step 3 inline CRN pinning — adds CRN and immediately regenerates
  const [step3CrnInput, setStep3CrnInput] = useState("");
  const addCrnAndRegenerate = () => {
    const crn = step3CrnInput.trim();
    if (!crn || pinnedCrns.includes(crn)) return;
    setPinnedCrns((prev) => {
      const updated = [...prev, crn];
      // generateSchedule reads pinnedCrns from state which hasn't updated yet,
      // so call it after the state update via a callback pattern
      return updated;
    });
    setStep3CrnInput("");
    // Small timeout to let state flush before regenerating
    setTimeout(() => generateScheduleWithExtraCrn(crn), 0);
  };

  const generateScheduleWithExtraCrn = (extraCrn: string) => {
    if (!audit) return;
    setLoading(true);
    setError(null);
    const allPinned = [...pinnedCrns, extraCrn];
    fetch("/api/generate-schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        remaining_courses: [
          ...Object.values(minorMissingCourses).flat().filter(
            (mc) => !audit.remaining_courses.some(
              (rc) => rc.subject.toUpperCase() === mc.subject.toUpperCase() && rc.number === mc.number
            )
          ),
          ...audit.remaining_courses,
        ].filter((c) => !excludedCourses.some(
          (e) => e.subject.toUpperCase() === c.subject.toUpperCase() && e.number === c.number
        )),
        completed_courses: audit.completed_courses ?? [],
        in_progress_courses: audit.in_progress_courses ?? [],
        blocked_times: blockedTimes,
        pinned_crns: allPinned,
        target_credits: targetCredits,
        credits_completed: audit.credits_completed ?? null,
        major: audit.major ?? null,
        include_grad_courses: includeGradCourses,
        custom_notes: [
          customNotes,
          selectedMinors.length > 0
            ? `Student wants to pursue the following minor(s): ${selectedMinors.join(", ")}. Prioritize scheduling their missing required courses.`
            : "",
        ].filter(Boolean).join(" "),
      }),
    })
      .then((r) => r.json())
      .then((data) => { setSchedule(data); setStep(3); })
      .catch(() => setError("Failed to regenerate schedule"))
      .finally(() => setLoading(false));
  };

  const removePinnedCrn = (crn: string) => {
    setPinnedCrns((prev) => prev.filter((c) => c !== crn));
  };

  const removeCourse = (i: number) => {
    if (!audit) return;
    setAudit({ ...audit, remaining_courses: audit.remaining_courses.filter((_, idx) => idx !== i) });
  };

  const toggleMinor = (suggestion: MinorSuggestion) => {
    const name = suggestion.name;
    if (selectedMinors.includes(name)) {
      setSelectedMinors((prev) => prev.filter((m) => m !== name));
      setMinorMissingCourses((prev) => { const next = { ...prev }; delete next[name]; return next; });
    } else {
      setSelectedMinors((prev) => [...prev, name]);
      setMinorMissingCourses((prev) => ({
        ...prev,
        [name]: suggestion.missing_required.map((c) => ({
          subject: c.subject,
          number: c.number,
          title: c.title,
          credits: c.credits,
          requirement_category: "Minor",
        })),
      }));
    }
  };

  // Optional: put the student's own name on their shared schedule link
  const addNameToShare = async () => {
    if (!schedule || !shareName.trim()) return;
    setShareNameSaving(true);
    try {
      const r = await fetch("/api/save-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schedule, major: audit?.major ?? null, display_name: shareName.trim() }),
      });
      const d = await r.json();
      if (d.id) { setScheduleId(d.id); setShareNameSaved(true); }
    } catch {
      // keep the unnamed link
    } finally {
      setShareNameSaving(false);
    }
  };

  // ── Step 3: Generate Schedule ──

  const generateSchedule = async () => {
    if (!audit) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/generate-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          remaining_courses: [
            ...Object.values(minorMissingCourses).flat().filter(
              (mc) => !audit.remaining_courses.some(
                (rc) => rc.subject.toUpperCase() === mc.subject.toUpperCase() && rc.number === mc.number
              )
            ),
            ...audit.remaining_courses,
          ].filter((c) => !excludedCourses.some(
            (e) => e.subject.toUpperCase() === c.subject.toUpperCase() && e.number === c.number
          )),
          completed_courses: audit.completed_courses ?? [],
          in_progress_courses: audit.in_progress_courses ?? [],
          blocked_times: blockedTimes,
          pinned_crns: pinnedCrns,
          target_credits: targetCredits,
          credits_completed: audit.credits_completed ?? null,
          major: audit.major ?? null,
          include_grad_courses: includeGradCourses,
          custom_notes: [
            customNotes,
            selectedMinors.length > 0
              ? `Student wants to pursue the following minor(s): ${selectedMinors.join(", ")}. Prioritize scheduling their missing required courses.`
              : "",
          ].filter(Boolean).join(" "),
        }),
      });
      if (res.status === 429) throw new Error(RATE_LIMIT_MSG);
      if (!res.ok) throw new Error("Failed to generate schedule");
      const data: GeneratedSchedule = await res.json();
      setSchedule(data);
      setStep(3);

      // Save schedule to get shareable link
      fetch("/api/save-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schedule: data, major: audit?.major ?? null }),
      })
        .then((r) => r.json())
        .then((d) => { if (d.id) { setScheduleId(d.id); setShareNameSaved(false); } })
        .catch(() => {});

      // Fetch RMP ratings for all instructors in background
      const instructors = [...new Set(
        data.recommended_schedule
          .map((c) => c.instructor)
          .filter((i) => i && i !== "TBA" && i !== ".. Staff")
      )];
      if (instructors.length > 0) {
        fetch("/api/rmp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ instructors }),
        })
          .then((r) => r.json())
          .then((d) => setRmpRatings(d.ratings ?? {}))
          .catch(() => {});
      }
    } catch (e) {
      setError(e instanceof Error && e.message === RATE_LIMIT_MSG ? RATE_LIMIT_MSG : "Could not generate schedule. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // ── Section Switcher ──

  const openSectionSwitcher = async (course: ScheduledCourse, index: number) => {
    if (switchingCrn === course.crn) {
      setSwitchingCrn(null);
      return;
    }
    setSwitchingCrn(course.crn);
    if (altSections[course.crn]) return;

    setLoadingAlt(course.crn);
    try {
      const otherScheduled = schedule!.recommended_schedule.filter((_, i) => i !== index);
      const res = await fetch("/api/sections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: course.subject,
          number: course.number,
          blocked_times: blockedTimes,
          other_scheduled: otherScheduled,
        }),
      });
      const data = await res.json();
      setAltSections((prev) => ({ ...prev, [course.crn]: data.sections ?? [] }));
    } catch {
      setAltSections((prev) => ({ ...prev, [course.crn]: [] }));
    } finally {
      setLoadingAlt(null);
    }
  };

  const swapSection = (courseIndex: number, newSection: SectionOption) => {
    if (!schedule) return;
    const currentCourse = schedule.recommended_schedule[courseIndex];
    const updated = [...schedule.recommended_schedule];
    updated[courseIndex] = {
      ...newSection,
      requirement_category: currentCourse.requirement_category,
    };
    setSchedule({ ...schedule, recommended_schedule: updated });
    setSwitchingCrn(null);
    setAltSections({});
  };

  const removeCourseFromSchedule = async (courseIndex: number) => {
    if (!schedule || !audit) return;
    const removed = schedule.recommended_schedule[courseIndex];
    const newExcluded = [...excludedCourses, { subject: removed.subject, number: removed.number }];

    const newSchedule = schedule.recommended_schedule.filter((_, i) => i !== courseIndex);
    setSchedule({
      ...schedule,
      recommended_schedule: newSchedule,
      total_credits: newSchedule.reduce((sum, c) => sum + c.credits, 0),
    });
    setExcludedCourses(newExcluded);
    setSwitchingCrn(null);
    setAltSections({});
    setReplacingCourse(true);

    try {
      const res = await fetch("/api/replace-course", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_schedule: newSchedule,
          remaining_courses: audit.remaining_courses,
          blocked_times: blockedTimes,
          excluded_courses: newExcluded,
          in_progress_courses: audit.in_progress_courses ?? [],
          completed_courses: audit.completed_courses ?? [],
        }),
      });
      const data = await res.json();
      if (data.replacement) {
        setSchedule((prev) => {
          if (!prev) return prev;
          const updated = [...prev.recommended_schedule, data.replacement];
          return { ...prev, recommended_schedule: updated, total_credits: updated.reduce((sum, c) => sum + c.credits, 0) };
        });
      }
    } catch {
      // silently fail — course was already removed
    } finally {
      setReplacingCourse(false);
    }
  };

  const submitReport = async () => {
    if (!schedule || !audit) return;
    setReportLoading(true);
    try {
      await fetch("/api/report-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          feedback: reportFeedback,
          inputs: {
            target_credits: targetCredits,
            major: audit.major,
            credits_completed: audit.credits_completed,
            custom_notes: customNotes,
            blocked_times: blockedTimes,
            remaining_courses: audit.remaining_courses,
            in_progress_courses: audit.in_progress_courses,
          },
          outputs: {
            total_credits: schedule.total_credits,
            recommended_schedule: schedule.recommended_schedule,
            notes: schedule.notes,
            unscheduled_courses: schedule.unscheduled_courses,
          },
          audit_info: {
            major: audit.major,
          },
        }),
      });
      setReportSubmitted(true);
      setShowReportForm(false);
    } catch {
      // silently fail
    } finally {
      setReportLoading(false);
    }
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div style={{ minHeight: "100vh", background: colors.bg, color: "#111827" }}>

      {/* Header */}
      <header style={{
        position: "sticky", top: 0, zIndex: 20,
        background: "rgba(30,58,95,0.85)", backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)",
        color: "#fff", padding: "16px 32px", display: "flex", alignItems: "center", gap: 16,
        borderBottom: "1px solid rgba(255,255,255,0.08)",
      }}>
        <a href="/" style={{ display: "flex", alignItems: "center", gap: 14, textDecoration: "none", color: "inherit" }}>
          <div style={{ width: 32, height: 32, background: colors.accent, borderRadius: radius.sm, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 16, color: colors.ink }}>
            A
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: 650, letterSpacing: "-0.3px" }}>Advisle</h1>
            <p style={{ margin: 0, fontSize: 12, opacity: 0.65 }}>AI-powered course scheduling for University of Vermont students</p>
          </div>
        </a>
        <a href="https://www.instagram.com/advisle?igsh=MWZoc3Z1bTU0d2kydw==" target="_blank" rel="noopener noreferrer" className="adv-fade" style={{ marginLeft: "auto", color: "#fff", opacity: 0.7, display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 500, textDecoration: "none", transition: "opacity 0.2s" }}>
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
            <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
            <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
          </svg>
          <span style={{ display: "none" }} className="sm-show">Instagram</span>
        </a>
      </header>

      <main style={{ maxWidth: 800, margin: "0 auto", padding: "32px 16px" }}>
      {/* Beta banner */}
      <div style={{ background: "#fef9c3", border: "1px solid #fde68a", borderRadius: 8, padding: "10px 16px", marginBottom: 16, fontSize: 13, color: "#854d0e", textAlign: "center" }}>
        🚧 Advisle is in beta — we're improving it daily. If something looks off, try again or check back soon!
      </div>

        

        {/* Steps */}
        <div className="adv-steps" style={{ display: "flex", gap: 24, marginBottom: 32, padding: "16px 24px", background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm }}>
          <Step n={1} label="Upload Audit" active={step === 1} done={step > 1} />
          <div className="adv-step-line" style={{ width: 40, height: 1, background: "#e5e7eb", alignSelf: "center" }} />
          <Step n={2} label="Block Times" active={step === 2} done={step > 2} />
          <div className="adv-step-line" style={{ width: 40, height: 1, background: "#e5e7eb", alignSelf: "center" }} />
          <Step n={3} label="View Schedule" active={step === 3} done={false} />
        </div>
        {loading && (
          <div style={{ textAlign: "center", padding: "40px 16px" }}>
          <div style={{ width: 40, height: 40, border: "4px solid #e5e7eb", borderTop: "4px solid #2563eb", borderRadius: "50%", margin: "0 auto 16px", animation: "spin 1s linear infinite" }} />
          <p style={{ color: "#6b7280", fontSize: 14, margin: 0 }}>
             {step === 1 ? "Analyzing your degree audit… this takes about 30 seconds" : "Building your schedule… hang tight"}
         </p>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
      )}
        {error && (
          <div style={{ background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 8, padding: "12px 16px", marginBottom: 16, color: "#dc2626", fontSize: 14 }}>
            {error}
          </div>
        )}

        {/* ── STEP 1: Upload ── */}
        {step === 1 && (
          <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 32 }}>
            <h2 style={{ margin: "0 0 8px", fontSize: 18, fontWeight: 700, color: "#111827" }}>Upload Your Degree Audit</h2>
            <p style={{ margin: "0 0 12px", color: "#6b7280", fontSize: 14 }}>
              On the audit page, click the <strong>🖨️ print icon</strong> in the top right corner → Save as PDF. Then upload that file here.
            </p>
            <a
              href="https://dw-prod.uvm.edu:8444/"
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "inline-block",
                marginBottom: 24,
                padding: "10px 18px",
                background: "#2563eb",
                color: "#fff",
                borderRadius: 8,
                fontWeight: 600,
                fontSize: 14,
                textDecoration: "none",
              }}
            >
              Open UVM Degree Audit →
            </a>

            <PrivacyNote />

            <div
              onDrop={handleDrop}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onClick={() => document.getElementById("file-input")?.click()}
              style={{
                border: `2px dashed ${dragOver ? "#2563eb" : file ? "#059669" : "#d1d5db"}`,
                borderRadius: 10,
                padding: "48px 32px",
                textAlign: "center",
                cursor: "pointer",
                background: dragOver ? "#eff6ff" : file ? "#f0fdf4" : "#fafafa",
                transition: "all 0.15s",
                marginBottom: 24,
              }}
            >
              <input
                id="file-input"
                type="file"
                accept=".pdf"
                style={{ display: "none" }}
                onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
              />
              <div style={{ fontSize: 36, marginBottom: 12 }}>{file ? "✅" : "📄"}</div>
              {file ? (
                <>
                  <p style={{ margin: "0 0 4px", fontWeight: 600, color: "#059669" }}>{file.name}</p>
                  <p style={{ margin: 0, fontSize: 13, color: "#6b7280" }}>Click to choose a different file</p>
                </>
              ) : (
                <>
                  <p style={{ margin: "0 0 4px", fontWeight: 600, color: "#111827" }}>Drop your degree audit PDF here</p>
                  <p style={{ margin: 0, fontSize: 13, color: "#6b7280" }}>or click to browse</p>
                </>
              )}
            </div>

            <button
              onClick={parseAudit}
              disabled={!file || loading}
              style={{
                width: "100%", padding: "14px", borderRadius: 8, border: "none",
                background: file && !loading ? "#2563eb" : "#e5e7eb",
                color: file && !loading ? "#fff" : "#9ca3af",
                fontWeight: 700, fontSize: 15, cursor: file && !loading ? "pointer" : "not-allowed",
                transition: "background 0.15s",
              }}
            >
              {loading ? "Analyzing your degree audit…" : "Analyze Degree Audit →"}
            </button>
          </div>
        )}

        {/* ── STEP 2: Block Times ── */}
        {step === 2 && audit && (
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>

            {/* Audit summary */}
            <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 24 }}>
              <h2 style={{ margin: "0 0 16px", fontSize: 18, fontWeight: 700 }}>
                {audit.student_name ? `${audit.student_name}'s` : "Your"} Remaining Courses
              </h2>
              {audit.major && <p style={{ margin: "0 0 12px", color: "#6b7280", fontSize: 14 }}>Major: <strong>{audit.major}</strong></p>}
              <p style={{ margin: "0 0 10px", fontSize: 13, color: "#6b7280" }}>
                Remove any courses you{"'"}ve already taken, had waived, or no longer need.
              </p>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {audit.remaining_courses.map((c, i) => (
                  <div key={i} className="adv-course" style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 14px", background: "#f8fafc", borderRadius: 8, border: "1px solid #f1f5f9" }}>
                    <span className="adv-course-code" style={{ fontWeight: 700, color: "#1e3a5f", minWidth: 100, fontSize: 14 }}>{c.subject} {c.number}</span>
                    <span className="adv-course-title" style={{ flex: 1, fontSize: 14, color: "#1f2937" }}>{c.title}</span>
                    <span className="adv-course-cat" style={{ fontSize: 12, padding: "2px 8px", borderRadius: 99, background: CATEGORY_COLORS[c.requirement_category] + "20", color: CATEGORY_COLORS[c.requirement_category], fontWeight: 600, whiteSpace: "nowrap" }}>
                      {c.requirement_category}
                    </span>
                    <span style={{ fontSize: 13, color: "#6b7280", minWidth: 50, textAlign: "right" }}>{c.credits} cr</span>
                    <button onClick={() => removeCourse(i)} className="adv-course-x" title="Remove this course"
                      style={{ background: "none", border: "none", cursor: "pointer", color: "#9ca3af", fontSize: 18, padding: "0 2px", lineHeight: 1, flexShrink: 0 }}
                      onMouseEnter={e => (e.currentTarget.style.color = "#dc2626")}
                      onMouseLeave={e => (e.currentTarget.style.color = "#9ca3af")}>
                      ×
                    </button>
                  </div>
                ))}
                {audit.remaining_courses.length === 0 && (
                  <p style={{ fontSize: 13, color: "#9ca3af", fontStyle: "italic" }}>No remaining courses — all requirements satisfied!</p>
                )}
              </div>
            </div>

            {/* Pathfinder (minor suggestions) */}
            {minorSuggestions.length > 0 && (
              <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 24 }}>
                <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 4 }}>
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Pathfinder: minors you&rsquo;re close to</h2>
                  <a href="/pathfinder" target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, color: "#2563eb", fontWeight: 600, textDecoration: "none" }}>See all minors →</a>
                </div>
                <p style={{ margin: "0 0 16px", fontSize: 14, color: "#6b7280" }}>
                  Based on your completed courses, here are minors sorted by how close you are. Click "Add to plan" to include those courses in your schedule.
                </p>
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {(showAllMinors ? minorSuggestions : minorSuggestions.slice(0, 3)).map((s) => {
                    const isSelected = selectedMinors.includes(s.name);
                    const isComplete = s.courses_needed === 0 && s.elective_credits === 0;
                    const badgeText = (() => {
                      const parts: string[] = [];
                      if (s.courses_needed > 0) parts.push(`${s.courses_needed} course${s.courses_needed !== 1 ? "s" : ""}`);
                      if (s.elective_credits > 0) parts.push(`${s.elective_credits} elective cr.`);
                      return parts.join(" + ") + " needed";
                    })();
                    const isClose = s.courses_needed <= 2 && s.elective_credits <= 9;
                    return (
                      <div key={s.name} style={{ borderRadius: 10, border: `1px solid ${isSelected ? "#2563eb" : "#e5e7eb"}`, background: isSelected ? "#eff6ff" : "#fafafa", padding: "14px 16px" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4, flexWrap: "wrap" }}>
                              <span style={{ fontWeight: 700, fontSize: 15, color: "#1e3a5f" }}>{s.name} Minor</span>
                              {isComplete ? (
                                <span style={{ fontSize: 12, padding: "2px 8px", borderRadius: 99, background: "#dcfce7", color: "#15803d", fontWeight: 600 }}>Already complete!</span>
                              ) : (
                                <span style={{ fontSize: 12, padding: "2px 8px", borderRadius: 99, background: isClose ? "#fef9c3" : "#f1f5f9", color: isClose ? "#854d0e" : "#4b5563", fontWeight: 600 }}>
                                  {badgeText}
                                </span>
                              )}
                            </div>
                            {!isComplete && s.missing_required.length > 0 && (
                              <p style={{ margin: "0 0 2px", fontSize: 13, color: "#374151" }}>
                                <strong>Still need:</strong> {s.missing_required.map((c) => `${c.subject} ${c.number}`).join(", ")}
                              </p>
                            )}
                            {s.elective_note && (
                              <p style={{ margin: 0, fontSize: 12, color: "#9ca3af" }}>{s.elective_note}</p>
                            )}
                          </div>
                          {!isComplete && (
                            <button
                              onClick={() => toggleMinor(s)}
                              style={{ padding: "7px 14px", borderRadius: 8, border: `1px solid ${isSelected ? "#2563eb" : "#d1d5db"}`, background: isSelected ? "#2563eb" : "#fff", color: isSelected ? "#fff" : "#374151", fontWeight: 600, fontSize: 13, cursor: "pointer", flexShrink: 0, whiteSpace: "nowrap" }}>
                              {isSelected ? "✓ Added" : "+ Add to plan"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {minorSuggestions.length > 3 && (
                  <button
                    onClick={() => setShowAllMinors((v) => !v)}
                    style={{ marginTop: 10, background: "none", border: "none", color: "#2563eb", fontWeight: 600, fontSize: 13, cursor: "pointer", padding: 0, textAlign: "left" }}>
                    {showAllMinors ? "▲ Show less" : `▼ Show ${minorSuggestions.length - 3} more minors`}
                  </button>
                )}
                {selectedMinors.length > 0 && (
                  <p style={{ margin: "12px 0 0", fontSize: 13, color: "#2563eb", fontWeight: 500 }}>
                    {selectedMinors.length} minor{selectedMinors.length !== 1 ? "s" : ""} added — missing courses will be prioritized when generating your schedule.
                  </p>
                )}
              </div>
            )}

            {/* Block times */}
            <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 24 }}>
              <h2 style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 700 }}>Block Off Unavailable Times</h2>
              <p style={{ margin: "0 0 20px", fontSize: 14, color: "#6b7280" }}>
                Add times when you can't take classes (work, commute, appointments, etc.)
              </p>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
                <select value={blockDay} onChange={(e) => setBlockDay(e.target.value)}
                  style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14, background: "#fff" }}>
                  {DAYS.map((d) => <option key={d} value={d}>{DAY_LABELS[d]}</option>)}
                </select>
                <select value={blockStart} onChange={(e) => setBlockStart(e.target.value)}
                  style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14, background: "#fff" }}>
                  {TIME_SLOTS.map((t) => <option key={t} value={t}>{formatTime(t)}</option>)}
                </select>
                <span style={{ alignSelf: "center", color: "#6b7280", fontSize: 14 }}>to</span>
                <select value={blockEnd} onChange={(e) => setBlockEnd(e.target.value)}
                  style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14, background: "#fff" }}>
                  {TIME_SLOTS.map((t) => <option key={t} value={t}>{formatTime(t)}</option>)}
                </select>
                <button onClick={addBlock}
                  style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: "#2563eb", color: "#fff", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>
                  + Add Block
                </button>
              </div>

              {blockedTimes.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
                  {blockedTimes.map((b, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: "#fef3c7", borderRadius: 8, border: "1px solid #fde68a" }}>
                      <span style={{ fontSize: 14, flex: 1, color: "#1f2937" }}>
                        🚫 <strong>{DAY_LABELS[b.day]}</strong> · {formatTime(b.startTime)} – {formatTime(b.endTime)}
                      </span>
                      <button onClick={() => removeBlock(i)}
                        style={{ background: "none", border: "none", cursor: "pointer", color: "#d97706", fontSize: 16, padding: "0 4px" }}>×</button>
                    </div>
                  ))}
                </div>
              )}

              {blockedTimes.length === 0 && (
                <p style={{ fontSize: 13, color: "#9ca3af", fontStyle: "italic" }}>No blocked times added — all time slots are open.</p>
              )}
            </div>

            {/* Pinned CRNs */}
            <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 24 }}>
              <h2 style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 700 }}>Pin Specific Sections <span style={{ fontSize: 13, fontWeight: 400, color: "#9ca3af" }}>— optional</span></h2>
              <p style={{ margin: "0 0 20px", fontSize: 14, color: "#6b7280" }}>
                Have a section you absolutely need? Enter its CRN and the schedule will be built around it.
              </p>
              <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
                <input
                  type="text"
                  value={pinnedCrnInput}
                  onChange={(e) => setPinnedCrnInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") addPinnedCrn(); }}
                  placeholder="e.g. 92964"
                  maxLength={6}
                  style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14, flex: 1 }}
                />
                <button onClick={addPinnedCrn}
                  style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: "#2563eb", color: "#fff", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>
                  + Pin Section
                </button>
              </div>
              {pinnedCrns.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {pinnedCrns.map((crn) => (
                    <div key={crn} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: "#f0fdf4", borderRadius: 8, border: "1px solid #bbf7d0" }}>
                      <span style={{ fontSize: 14, flex: 1, color: "#1f2937" }}>
                        📌 CRN <strong>{crn}</strong>
                      </span>
                      <button onClick={() => removePinnedCrn(crn)}
                        style={{ background: "none", border: "none", cursor: "pointer", color: "#16a34a", fontSize: 16, padding: "0 4px" }}>×</button>
                    </div>
                  ))}
                </div>
              )}
              {pinnedCrns.length === 0 && (
                <p style={{ fontSize: 13, color: "#9ca3af", fontStyle: "italic" }}>No sections pinned — the AI will choose all sections for you.</p>
              )}
            </div>

            <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 24 }}>
            <h2 style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 700 }}>Target Credit Load</h2>
            <p style={{ margin: "0 0 16px", fontSize: 14, color: "#6b7280" }}>
              How many credits do you want to take this semester?
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {[12, 13, 14, 15, 16, 17, 18].map((c) => (
                <button key={c} onClick={() => setTargetCredits(c)}
                  style={{ padding: "8px 16px", borderRadius: 8, border: `2px solid ${targetCredits === c ? "#2563eb" : "#e5e7eb"}`, background: targetCredits === c ? "#eff6ff" : "#fff", color: targetCredits === c ? "#2563eb" : "#374151", fontWeight: targetCredits === c ? 700 : 400, fontSize: 14, cursor: "pointer" }}>
                  {c}
                </button>
              ))}
            </div>
          </div>
            
            <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 24 }}>
              <h2 style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 700 }}>Graduate Courses</h2>
              <p style={{ margin: "0 0 16px", fontSize: 14, color: "#6b7280" }}>
                Enable this if you are in grad school or have permission to take 5000-level courses as an undergrad (e.g. seniors with 90+ credits in some programs).
              </p>
              <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
                <div
                  onClick={() => setIncludeGradCourses(!includeGradCourses)}
                  style={{
                    width: 44, height: 24, borderRadius: 12, background: includeGradCourses ? "#2563eb" : "#d1d5db",
                    position: "relative", transition: "background 0.2s", cursor: "pointer", flexShrink: 0,
                  }}
                >
                  <div style={{
                    position: "absolute", top: 3, left: includeGradCourses ? 23 : 3,
                    width: 18, height: 18, borderRadius: "50%", background: "#fff",
                    transition: "left 0.2s", boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
                  }} />
                </div>
                <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>
                  Include graduate-level (5000+) courses
                </span>
              </label>
            </div>

            <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 24 }}>
              <h2 style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 700 }}>Anything else to know?</h2>
              <p style={{ margin: "0 0 12px", fontSize: 14, color: "#6b7280" }}>
                Tell the AI about special circumstances — e.g. "I'm currently taking CALC II so CALC III prereq is satisfied", "I transferred in CS 101", "I want to avoid early morning classes", etc.
              </p>
              <textarea
                value={customNotes}
                onChange={(e) => setCustomNotes(e.target.value)}
                placeholder="Optional: any notes for the AI scheduler…"
                rows={3}
                style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14, color: "#111827", resize: "vertical", boxSizing: "border-box", fontFamily: "inherit" }}
              />
            </div>

            <button
              onClick={generateSchedule}
              disabled={loading}
              className={loading ? "" : "adv-btn"}
              style={{
                padding: "15px", borderRadius: radius.pill, border: "none",
                background: loading ? "#e5e7eb" : colors.ink,
                color: loading ? "#9ca3af" : "#fff",
                fontWeight: 650, fontSize: 15, cursor: loading ? "not-allowed" : "pointer",
                boxShadow: loading ? "none" : shadow.glow,
              }}
            >
              {loading ? "Building your schedule…" : "Generate My Schedule →"}
            </button>
          </div>
        )}

        {/* ── STEP 3: Schedule ── */}
        {step === 3 && schedule && (
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 24 }}>
              <div className="adv-result-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
                <div>
                  <h2 style={{ margin: "0 0 4px", fontSize: 20, fontWeight: 700 }}>Your Recommended Schedule</h2>
                  <p style={{ margin: 0, fontSize: 14, color: "#6b7280" }}>{schedule.total_credits} credits · Spring 2027</p>
                </div>
                <div className="adv-result-actions" style={{ display: "flex", gap: 8 }}>
                  <button
                    onClick={() => downloadICS(schedule)}
                    className="adv-btn"
                    style={{ padding: "8px 16px", borderRadius: radius.pill, border: "none", background: "#059669", color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                    Export to Calendar
                  </button>
                  <button
                    onClick={() => { setReportSubmitted(false); setShowReportForm(false); generateSchedule(); }}
                    disabled={loading}
                    className="adv-btn"
                    style={{ padding: "8px 16px", borderRadius: radius.pill, border: "none", background: "#2563eb", color: "#fff", fontSize: 13, fontWeight: 600, cursor: loading ? "not-allowed" : "pointer", opacity: loading ? 0.7 : 1 }}>
                    ↺ Regenerate
                  </button>
                  <button
                    onClick={() => { setStep(2); setSchedule(null); setScheduleId(null); setShareNameSaved(false); }}
                    className="adv-btn"
                    style={{ padding: "8px 16px", borderRadius: radius.pill, border: "1px solid #d1d5db", background: "#fff", fontSize: 13, cursor: "pointer" }}>
                    ← Adjust
                  </button>
                </div>
              </div>
              {/* Pin a CRN directly from the schedule view */}
              <div style={{ marginBottom: 8, display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  type="text"
                  value={step3CrnInput}
                  onChange={(e) => setStep3CrnInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") addCrnAndRegenerate(); }}
                  placeholder="Pin a CRN (e.g. 92964)"
                  maxLength={6}
                  style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14, width: 200 }}
                />
                <button
                  onClick={addCrnAndRegenerate}
                  disabled={!step3CrnInput.trim() || loading}
                  style={{ padding: "8px 14px", borderRadius: 8, border: "none", background: "#059669", color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer", opacity: !step3CrnInput.trim() || loading ? 0.5 : 1 }}>
                  + Pin & Rebuild
                </button>
                {pinnedCrns.length > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {pinnedCrns.map((crn) => (
                      <span key={crn} style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "4px 10px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 20, fontSize: 12, color: "#166534", fontWeight: 600 }}>
                        📌 {crn}
                        <button onClick={() => { removePinnedCrn(crn); }} style={{ background: "none", border: "none", cursor: "pointer", color: "#16a34a", fontSize: 14, padding: 0, lineHeight: 1 }}>×</button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {schedule.total_credits < targetCredits && (
                <div style={{ marginBottom: 16, padding: "10px 14px", background: "#fff7ed", borderRadius: 8, border: "1px solid #fed7aa", fontSize: 13, color: "#c2410c" }}>
                  <strong>Heads up:</strong> We could only find {schedule.total_credits} credits of non-conflicting courses — {targetCredits - schedule.total_credits} cr short of your {targetCredits}-credit goal. This usually means limited section availability for your remaining requirements. Try removing some blocked times or use the notes field to give the AI more flexibility.
                </div>
              )}
              {scheduleId && (
                <div style={{ marginBottom: 16, padding: "10px 14px", background: "#f0fdf4", borderRadius: 8, border: "1px solid #bbf7d0", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <span style={{ fontSize: 13, color: "#166534" }}>🔗 Share this schedule:</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
                    <code style={{ fontSize: 12, color: "#166534", background: "#dcfce7", padding: "2px 8px", borderRadius: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      advisle.com/schedule/{scheduleId}
                    </code>
                    <button
                      onClick={() => navigator.clipboard.writeText(`https://advisle.com/schedule/${scheduleId}`)}
                      style={{ padding: "4px 10px", borderRadius: 6, border: "none", background: "#16a34a", color: "#fff", fontSize: 12, cursor: "pointer", flexShrink: 0 }}>
                      Copy
                    </button>
                  </div>
                </div>
              )}
              {scheduleId && (
                <div style={{ marginTop: -8, marginBottom: 16, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, color: "#6b7280" }}>
                  {shareNameSaved ? (
                    <span>✓ Your link now shows &ldquo;{shareName.trim()}&rsquo;s Schedule&rdquo;.</span>
                  ) : (
                    <>
                      <span>Your link doesn&rsquo;t show your name. Want it to?</span>
                      <input
                        value={shareName}
                        onChange={(e) => setShareName(e.target.value)}
                        maxLength={40}
                        placeholder="First name (optional)"
                        style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #d1d5db", fontSize: 12, width: 150 }}
                      />
                      <button
                        onClick={addNameToShare}
                        disabled={!shareName.trim() || shareNameSaving}
                        style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #d1d5db", background: "#fff", fontSize: 12, cursor: shareName.trim() ? "pointer" : "default", color: "#374151" }}>
                        {shareNameSaving ? "Saving…" : "Add name"}
                      </button>
                    </>
                  )}
                </div>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {schedule.recommended_schedule.map((c, i) => (
                  <div key={i} style={{ borderRadius: 10, border: `1px solid ${CATEGORY_COLORS[c.requirement_category] ?? "#e5e7eb"}30`, overflow: "hidden" }}>
                    <div style={{ display: "flex", alignItems: "stretch" }}>
                      <div style={{ width: 4, background: c.companionLab ? "#6b7280" : (CATEGORY_COLORS[c.requirement_category] ?? "#6b7280"), flexShrink: 0 }} />
                      <div style={{ padding: "14px 16px", flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 6 }}>
                          <div>
                            <span style={{ fontWeight: 700, color: "#1e3a5f", fontSize: 15 }}>{c.subject} {c.number}</span>
                            <span style={{ fontSize: 15, marginLeft: 8, color: "#1f2937" }}>{c.title}</span>
                            {c.companionLab && <span style={{ marginLeft: 8, fontSize: 12, padding: "1px 7px", borderRadius: 99, background: "#f3f4f6", color: "#6b7280", fontWeight: 600 }}>Lab Section</span>}
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0, marginLeft: 12 }}>
                            {!c.companionLab && <span style={{ fontSize: 13, color: "#6b7280" }}>{c.credits} credits</span>}
                            {!c.companionLab && <button
                              onClick={() => removeCourseFromSchedule(i)}
                              disabled={replacingCourse}
                              title="Remove and find replacement"
                              style={{ background: "none", border: "none", cursor: replacingCourse ? "not-allowed" : "pointer", color: "#d1d5db", fontSize: 18, lineHeight: 1, padding: "0 2px" }}
                              onMouseEnter={e => { if (!replacingCourse) e.currentTarget.style.color = "#dc2626"; }}
                              onMouseLeave={e => { e.currentTarget.style.color = "#d1d5db"; }}
                            >×</button>}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13, color: "#4b5563" }}>
                          <span>📅 {c.days.map((d) => DAY_LABELS[d]?.slice(0, 3)).join(", ")} · {formatTime(c.startTime)} – {formatTime(c.endTime)}</span>
                          {c.section?.startsWith("OL") || c.type === "X"
                            ? <span style={{ padding: "1px 8px", borderRadius: 99, fontSize: 12, fontWeight: 600, background: "#eff6ff", color: "#2563eb" }}>Online</span>
                            : <span>📍 {c.building} {c.room}</span>
                          }
                          <span>👤 {c.instructor || "TBA"}
                            {rmpRatings[c.instructor] && (
                              <span style={{ marginLeft: 8, display: "inline-flex", gap: 6, alignItems: "center" }}>
                                <span style={{ background: rmpRatings[c.instructor]!.avgRating >= 4 ? "#dcfce7" : rmpRatings[c.instructor]!.avgRating >= 3 ? "#fef9c3" : "#fee2e2", color: rmpRatings[c.instructor]!.avgRating >= 4 ? "#166534" : rmpRatings[c.instructor]!.avgRating >= 3 ? "#854d0e" : "#991b1b", padding: "1px 6px", borderRadius: 99, fontSize: 12, fontWeight: 700 }}>
                                  ⭐ {rmpRatings[c.instructor]!.avgRating.toFixed(1)}
                                </span>
                                <span style={{ color: "#9ca3af", fontSize: 12 }}>
                                  😅 {rmpRatings[c.instructor]!.avgDifficulty.toFixed(1)} · {rmpRatings[c.instructor]!.numRatings} ratings
                                </span>
                              </span>
                            )}
                          </span>
                          <span style={{ color: "#6b7280" }}>CRN: {c.crn}</span>
                          {(() => { const b = seatsBadge(c.maxEnrollment, c.currentEnrollment, c.seatsAvailable); return b ? <span style={{ padding: "1px 8px", borderRadius: 99, fontSize: 12, fontWeight: 600, background: b.bg, color: b.color }}>{b.label}</span> : null; })()}
                        </div>
                        <div style={{ marginTop: 8, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 99, background: (c.companionLab ? "#6b7280" : (CATEGORY_COLORS[c.requirement_category] ?? "#6b7280")) + "15", color: c.companionLab ? "#6b7280" : (CATEGORY_COLORS[c.requirement_category] ?? "#6b7280"), fontWeight: 600 }}>
                            {c.companionLab ? "Lab (included in lecture credits)" : c.requirement_category}
                          </span>
                          {!c.companionLab && <button
                            onClick={() => openSectionSwitcher(c, i)}
                            style={{ fontSize: 12, padding: "3px 10px", borderRadius: 6, border: "1px solid #d1d5db", background: switchingCrn === c.crn ? "#eff6ff" : "#fff", color: switchingCrn === c.crn ? "#2563eb" : "#6b7280", cursor: "pointer", fontWeight: 500 }}>
                            {switchingCrn === c.crn ? "▲ Close" : "⇄ Switch section"}
                          </button>}
                        </div>
                      </div>
                    </div>

                    {/* Section picker */}
                    {switchingCrn === c.crn && (
                      <div style={{ borderTop: "1px solid #f1f5f9", background: "#f8fafc", padding: "12px 16px" }}>
                        {loadingAlt === c.crn ? (
                          <p style={{ margin: 0, fontSize: 13, color: "#6b7280" }}>Loading sections…</p>
                        ) : !altSections[c.crn] || altSections[c.crn].length === 0 ? (
                          <p style={{ margin: 0, fontSize: 13, color: "#6b7280" }}>No other sections available without conflicts.</p>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 600, color: "#374151", textTransform: "uppercase", letterSpacing: "0.05em" }}>Available sections</p>
                            {altSections[c.crn].map((sec) => (
                              <div
                                key={sec.crn}
                                onClick={() => swapSection(i, sec)}
                                style={{
                                  display: "flex", alignItems: "center", justifyContent: "space-between",
                                  padding: "8px 12px", borderRadius: 8, border: `1px solid ${sec.crn === c.crn ? "#2563eb" : "#e5e7eb"}`,
                                  background: sec.crn === c.crn ? "#eff6ff" : "#fff",
                                  cursor: sec.crn === c.crn ? "default" : "pointer",
                                  gap: 12,
                                }}>
                                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", flex: 1 }}>
                                  <span style={{ fontWeight: 700, fontSize: 13, color: "#1e3a5f", minWidth: 28 }}>§{sec.section}</span>
                                  <span style={{ fontSize: 13, color: "#374151" }}>
                                    {sec.days.map((d) => DAY_LABELS[d]?.slice(0, 3)).join(", ")} · {formatTime(sec.startTime)} – {formatTime(sec.endTime)}
                                  </span>
                                  <span style={{ fontSize: 13, color: "#6b7280" }}>{sec.instructor || "TBA"}</span>
                                  <span style={{ fontSize: 12, color: "#9ca3af" }}>CRN {sec.crn}</span>
                                  {(() => { const b = seatsBadge(sec.maxEnrollment, sec.currentEnrollment, sec.seatsAvailable); return b ? <span style={{ padding: "1px 6px", borderRadius: 99, fontSize: 11, fontWeight: 600, background: b.bg, color: b.color }}>{b.label}</span> : null; })()}
                                </div>
                                {sec.crn === c.crn ? (
                                  <span style={{ fontSize: 12, color: "#2563eb", fontWeight: 600, flexShrink: 0 }}>Current</span>
                                ) : (
                                  <span style={{ fontSize: 12, color: "#2563eb", fontWeight: 600, flexShrink: 0 }}>Select →</span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {replacingCourse && (
                <div style={{ marginTop: 10, padding: "10px 14px", background: "#eff6ff", borderRadius: 8, border: "1px solid #bfdbfe", fontSize: 13, color: "#1d4ed8", display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ width: 14, height: 14, border: "2px solid #bfdbfe", borderTop: "2px solid #2563eb", borderRadius: "50%", animation: "spin 1s linear infinite", flexShrink: 0 }} />
                  Finding a replacement course…
                </div>
              )}

              {schedule.notes && (
                <div style={{ marginTop: 16, padding: "12px 16px", background: "#f0f9ff", borderRadius: 8, border: "1px solid #bae6fd", fontSize: 14, color: "#0369a1" }}>
                  💡 {schedule.notes}
                </div>
              )}

              {schedule.unscheduled_courses?.length > 0 && (
                <div style={{ marginTop: 12, padding: "12px 16px", background: "#fff7ed", borderRadius: 8, border: "1px solid #fed7aa", fontSize: 14, color: "#9a3412" }}>
                  <strong>⚠️ Not offered Spring 2027:</strong> {schedule.unscheduled_courses.join(", ")}
                  <p style={{ margin: "4px 0 0", fontSize: 13 }}>These courses have no sections in the Spring 2027 schedule. Check back closer to registration or ask your advisor about alternatives.</p>
                </div>
              )}
            </div>

            {/* Summary bar */}
            <div style={{ background: colors.ink, color: "#fff", borderRadius: radius.sm + 2, padding: "16px 24px", display: "flex", gap: 32, boxShadow: shadow.glow }}>
              <div><div style={{ fontSize: 24, fontWeight: 800 }}>{schedule.total_credits}</div><div style={{ fontSize: 12, opacity: 0.7 }}>Total Credits</div></div>
              <div><div style={{ fontSize: 24, fontWeight: 800 }}>{schedule.recommended_schedule.length}</div><div style={{ fontSize: 12, opacity: 0.7 }}>Courses</div></div>
              {blockedTimes.length > 0 && <div><div style={{ fontSize: 24, fontWeight: 800 }}>{blockedTimes.length}</div><div style={{ fontSize: 12, opacity: 0.7 }}>Time Blocks Applied</div></div>}
            </div>

            {/* Report bad schedule */}
            {reportSubmitted ? (
              <div style={{ textAlign: "center", fontSize: 14, color: "#059669", padding: "12px 0" }}>
                Report submitted — thanks for the feedback!
              </div>
            ) : showReportForm ? (
              <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e5e7eb", boxShadow: shadow.sm, padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: "#111827" }}>What went wrong with this schedule?</p>
                <textarea
                  value={reportFeedback}
                  onChange={(e) => setReportFeedback(e.target.value)}
                  placeholder="e.g. Wrong credits, conflict with a class I need, missing required courses..."
                  rows={3}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14, resize: "vertical", boxSizing: "border-box", fontFamily: "inherit" }}
                />
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    onClick={submitReport}
                    disabled={reportLoading}
                    style={{ padding: "8px 18px", borderRadius: 8, border: "none", background: "#dc2626", color: "#fff", fontSize: 13, fontWeight: 600, cursor: reportLoading ? "not-allowed" : "pointer", opacity: reportLoading ? 0.7 : 1 }}>
                    {reportLoading ? "Sending..." : "Send Report"}
                  </button>
                  <button
                    onClick={() => setShowReportForm(false)}
                    style={{ padding: "8px 18px", borderRadius: 8, border: "1px solid #e5e7eb", background: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer", color: "#6b7280" }}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ textAlign: "center" }}>
                <button
                  onClick={() => setShowReportForm(true)}
                  style={{ padding: "7px 16px", borderRadius: 8, border: "1px solid #fca5a5", background: "#fff", color: "#dc2626", fontSize: 13, fontWeight: 500, cursor: "pointer" }}>
                  Report bad schedule
                </button>
              </div>
            )}
          </div>
        )}
        </main>
        {/* Footer */}
        <footer style={{ textAlign: "center", padding: "24px 16px", color: "#9ca3af", fontSize: 12 }}>
  <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 12, marginBottom: 12 }}>
    <a href="https://docs.google.com/forms/d/e/1FAIpQLSeXvQyk9CIsPIAnUdSFGsLS0701bAVXFaaS-Z1wtivma_Um0g/viewform?usp=publish-editor" target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", padding: "8px 20px", background: "#2563eb", color: "#fff", borderRadius: 8, fontSize: 13, fontWeight: 600, textDecoration: "none" }}>Give Feedback</a>
    <a href="https://www.instagram.com/advisle?igsh=MWZoc3Z1bTU0d2kydw==" target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 16px", background: "linear-gradient(135deg, #833ab4, #fd1d1d, #fcb045)", color: "#fff", borderRadius: 8, fontSize: 13, fontWeight: 600, textDecoration: "none" }}>
      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
        <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
        <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
      </svg>
      Follow us
    </a>
  </div>
  <p style={{ margin: 0 }}>Advisle is a student-built tool and is not affiliated with the University of Vermont. Always verify your schedule with your academic advisor before registering.</p>
</footer>
    </div>
  );
}
