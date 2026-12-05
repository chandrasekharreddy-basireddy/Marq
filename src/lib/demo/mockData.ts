export interface DemoAssessmentMark {
  markId: string;
  assessmentId: string;
  courseCode: string;
  courseTitle: string;
  sectionLabel: string;
  sectionKind: "theory" | "lab" | "elective";
  schoolCode: string;
  assessmentTitle: string;
  componentType: string;
  score: number | null;
  maxMarks: number;
  weightagePct: number;
  attendanceStatus: "present" | "absent" | "exempt" | "pending";
  /** Student identifiers carried by the faculty marks feed. */
  prn?: string | null;
  studentName?: string | null;
  status: "draft" | "published";
  workflowState?: "draft" | "submitted" | "approved" | "published" | "rejected";
  /** Group membership and the weight it carries, shown in the student ledger. */
  groupName?: string | null;
  groupWeightPct?: number | null;
  groupBestOf?: number | null;
  pct?: number | null;
  counted?: boolean;
  submissionDeadline?: string | null;
  publishedAt: string | null;
  remarks: string | null;
}

export interface DemoRecheckTicket {
  id: string;
  markId: string;
  courseCode: string;
  assessmentTitle: string;
  studentName: string;
  prn: string;
  reason: string;
  status: "open" | "under_review" | "resolved_updated" | "resolved_unchanged" | "rejected";
  facultyResponse: string | null;
  createdAt: string;
}

export const DEMO_USERS = {
  student: {
    id: "demo-student-01",
    email: "aarav.menon-29@scds.saiuniversity.edu.in",
    fullName: "Aarav Menon",
    role: "student" as const,
    schoolCode: "SCDS",
    prn: "2025SCDS0042",
    provisionalNo: "PROV2025SCDS088",
    applicationNo: "SAI2025APP0412",
    theorySection: "Theory Sec 2",
    labSection: "Lab Sec 8",
    etaGroup: "ETA-1",
    emailVerified: true,
  },
  ta: {
    id: "demo-ta-01",
    email: "vikram.ta-27@scds.saiuniversity.edu.in",
    fullName: "Vikram S. (Teaching Assistant)",
    role: "ta" as const,
    schoolCode: "SCDS",
    emailVerified: true,
  },
  faculty: {
    id: "demo-faculty-01",
    email: "priya.nair@saiuniversity.edu.in",
    fullName: "Dr. Priya Nair",
    role: "faculty" as const,
    schoolCode: "SCDS",
    emailVerified: true,
  },
  admin: {
    id: "demo-admin-01",
    email: "registrar@saiuniversity.edu.in",
    fullName: "Office of the Registrar",
    role: "admin" as const,
    schoolCode: null,
    emailVerified: true,
  },
};

export const DEMO_MARKS: DemoAssessmentMark[] = [
  {
    markId: "m-1",
    assessmentId: "a-1",
    courseCode: "CS201",
    courseTitle: "Design & Analysis of Algorithms (Lab)",
    sectionLabel: "Lab Sec 8",
    sectionKind: "lab",
    schoolCode: "SCDS",
    assessmentTitle: "Lab 1–4 Cumulative",
    componentType: "lab",
    score: 18.5,
    maxMarks: 20,
    weightagePct: 20,
    attendanceStatus: "present",
    status: "published",
    publishedAt: "2026-11-18T10:30:00Z",
    remarks: "Clean DP memoization",
  },
  {
    markId: "m-2",
    assessmentId: "a-2",
    courseCode: "CS204",
    courseTitle: "Foundations of Data Engineering",
    sectionLabel: "Theory Sec 2",
    sectionKind: "theory",
    schoolCode: "SCDS",
    assessmentTitle: "Mid-Semester Exam 1",
    componentType: "midsem",
    score: 26.5,
    maxMarks: 30,
    weightagePct: 25,
    attendanceStatus: "present",
    status: "published",
    publishedAt: "2026-11-12T14:00:00Z",
    remarks: null,
  },
  {
    markId: "m-3",
    assessmentId: "a-3",
    courseCode: "CS208",
    courseTitle: "Web Application Development",
    sectionLabel: "Theory Sec 2",
    sectionKind: "theory",
    schoolCode: "SCDS",
    assessmentTitle: "Continuous Sprint 2",
    componentType: "continuous",
    score: 14,
    maxMarks: 15,
    weightagePct: 15,
    attendanceStatus: "present",
    status: "published",
    publishedAt: "2026-11-24T09:15:00Z",
    remarks: "Strong REST auth design",
  },
  {
    markId: "m-4",
    assessmentId: "a-4",
    courseCode: "ETA102",
    courseTitle: "Ethics, Technology & Aesthetics",
    sectionLabel: "ETA-1",
    sectionKind: "elective",
    schoolCode: "SAS",
    assessmentTitle: "Mid-Term Essay",
    componentType: "midsem",
    score: null,
    maxMarks: 25,
    weightagePct: 25,
    attendanceStatus: "absent",
    status: "published",
    publishedAt: "2026-11-20T16:45:00Z",
    remarks: "Medical leave submitted — makeup scheduled",
  },
  {
    markId: "m-5",
    assessmentId: "a-5",
    courseCode: "CS204",
    courseTitle: "Foundations of Data Engineering",
    sectionLabel: "Theory Sec 2",
    sectionKind: "theory",
    schoolCode: "SCDS",
    assessmentTitle: "Mid-Semester Exam 2 (Draft)",
    componentType: "midsem",
    score: 28,
    maxMarks: 30,
    weightagePct: 25,
    attendanceStatus: "present",
    status: "draft",
    publishedAt: null,
    remarks: "Unpublished — visible to Faculty/Admin only",
  },
];

export const DEMO_RECHECKS: DemoRecheckTicket[] = [
  {
    id: "rc-101",
    markId: "m-2",
    courseCode: "CS204",
    assessmentTitle: "Mid-Semester Exam 1",
    studentName: "Aarav Menon",
    prn: "2025SCDS0042",
    reason: "Question 4(b) window function partial marks appear uncounted in total.",
    status: "under_review",
    facultyResponse: "Reviewing script during office hours on Wednesday.",
    createdAt: "2026-11-25T11:20:00Z",
  },
];

export const DEMO_OFFERINGS = [
  { id: "off-1", courseCode: "CS201", title: "Design & Analysis of Algorithms (Lab)", sectionLabel: "Lab Sec 8", sectionKind: "lab", semester: "Fall 2026", enrolledCount: 38, publishedCount: 1, draftCount: 1 },
  { id: "off-2", courseCode: "CS204", title: "Foundations of Data Engineering", sectionLabel: "Theory Sec 2", sectionKind: "theory", semester: "Fall 2026", enrolledCount: 54, publishedCount: 1, draftCount: 1 },
  { id: "off-3", courseCode: "CS208", title: "Web Application Development", sectionLabel: "Theory Sec 2", sectionKind: "theory", semester: "Fall 2026", enrolledCount: 52, publishedCount: 1, draftCount: 0 },
  { id: "off-4", courseCode: "ETA102", title: "Ethics, Technology & Aesthetics", sectionLabel: "ETA-1", sectionKind: "elective", semester: "Fall 2026", enrolledCount: 64, publishedCount: 1, draftCount: 0 },
];

export const DEMO_STAFF_ALLOWLIST = [
  { email: "registrar@saiuniversity.edu.in", assignedRole: "admin", schoolCode: null, department: "Office of the Registrar" },
  { email: "priya.nair@saiuniversity.edu.in", assignedRole: "faculty", schoolCode: "SCDS", department: "Computing & Data Science" },
  { email: "karthik.subramanian@saiuniversity.edu.in", assignedRole: "faculty", schoolCode: "SoAI", department: "Artificial Intelligence" },
  { email: "meera.iyer@saiuniversity.edu.in", assignedRole: "faculty", schoolCode: "SAS", department: "Arts & Sciences (ETA)" },
];

export const DEMO_AUDIT_LOGS = [
  { id: "aud-1", eventType: "MARKS_PUBLISHED", actor: "priya.nair@saiuniversity.edu.in", target: "CS201 / Lab Sec 8 — Lab 1–4 Cumulative", createdAt: "2026-11-18T10:30:00Z" },
  { id: "aud-2", eventType: "SHEET_UPLOADED", actor: "priya.nair@saiuniversity.edu.in", target: "DAA_Lab_Sec8_Fall2026.xlsx (38 matched, 0 unmatched)", createdAt: "2026-11-18T10:22:00Z" },
  { id: "aud-3", eventType: "STAFF_ALLOWLIST_ADDED", actor: "registrar@saiuniversity.edu.in", target: "meera.iyer@saiuniversity.edu.in → faculty", createdAt: "2026-11-10T08:15:00Z" },
  { id: "aud-4", eventType: "AUTH_DOMAIN_BLOCKED", actor: "anonymous", target: "random.user@gmail.com", createdAt: "2026-11-29T19:41:00Z" },
];
