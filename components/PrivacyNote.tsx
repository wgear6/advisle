// Shown right above every "upload your audit" box, before a file is picked.
// Keep this text TRUE: the list mirrors redactAudit() in lib/audit-redact.ts.
import { radius } from "@/lib/theme";

const REMOVED = [
  "Your name",
  "Your student ID (95/96 number)",
  "Your NetID",
  "GPA numbers",
  "Advisor names",
  "Email addresses",
];

export default function PrivacyNote({ login = "NetID" }: { login?: string }) {
  return (
    <div style={{ marginBottom: 16, padding: "14px 16px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: radius.md, display: "flex", gap: 12, alignItems: "flex-start", textAlign: "left", color: "#374151" }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true">
        <rect x="4" y="11" width="16" height="10" rx="2" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      </svg>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: 15, fontWeight: 650, lineHeight: 1.45, color: "#166534" }}>
          Your name, student ID and GPA are removed before AI reads your audit.
        </p>
        <details style={{ marginTop: 6, fontSize: 13, lineHeight: 1.6 }}>
          <summary style={{ cursor: "pointer", fontWeight: 600, color: "#166534", padding: "4px 0" }}>What gets removed?</summary>
          <ul style={{ margin: "4px 0 8px", paddingLeft: 18, listStyle: "disc" }}>
            {REMOVED.map((item) => <li key={item}>{item}</li>)}
          </ul>
          <p style={{ margin: 0 }}>
            Your major, courses, credits and course grades stay in, because AI needs them to see what you have left.
          </p>
        </details>
        <p style={{ margin: "4px 0 0", fontSize: 13, lineHeight: 1.5 }}>We never ask for your {login} or password.</p>
      </div>
    </div>
  );
}
