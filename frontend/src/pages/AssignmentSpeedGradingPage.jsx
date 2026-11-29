import { loadStudentWorkReports, nextUngradedAssignment } from "../services/studentWorkQueue.js";
import StudentWorkQueue from "../components/StudentWorkQueue.jsx";
import FeedbackFiles from "../components/FeedbackFiles.jsx";
import ClassLateSubmissionApproval from '../components/ClassLateSubmissionApproval';
import PdfMarkup from "../components/PdfMarkup.jsx";
import "./AssignmentSpeedGradingPage.css";
import { calculateTeacherRubric } from '../services/teacherRubricScoring.js';
import { RubricContribution } from '../components/rubrics/RubricContribution.jsx';
import ReadAloudAssignment from "../components/ReadAloudAssignment.jsx";
import AssignmentBatchDownloads from "../components/AssignmentBatchDownloads.jsx";
import { findGradingStudent, firstStudentAwaitingGrade } from "../services/gradingStudent.js";
import LateSubmissionApproval from '../components/LateSubmissionApproval.jsx';
import { downloadStudentWork, printStudentWork } from "../services/studentWorkExport.js";
import { getEarnedPoints } from "../services/gradebookMarks.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import RawMarkEntryPanel from "./RawMarkEntryPanel";
import FloatingTeacherCoach from "../components/FloatingTeacherCoach.jsx";
import { FormattedText } from "../components/RichText.jsx";
import API_BASE from "../apiBase";
import authFetch from "../services/authFetch";
import { speedGradingPath, speedGradingSections } from "../services/gradebookNavigation.js";


function ActionButton({
  children,
  onClick,
  type = "button",
  disabled = false,
  quiet = false,
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      style={{
        padding: "10px 14px",
        borderRadius: "10px",
        border: "1px solid #d7dce5",
        background: quiet ? "#ffffff" : "#f3f4f6",
        font: "inherit",
        fontWeight: 700,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.7 : 1,
      }}
    >
      {children}
    </button>
  );
}

function StatusBanner({ filteredRows, selectedRow, searchText, assignment }) {
  let text = "Ready to grade.";

  if (!filteredRows || filteredRows.length === 0) {
    if (String(searchText || "").trim() !== "") {
      text = "No students match your search.";
    } else {
      text = "No students found for this assignment.";
    }
  } else if (!selectedRow) {
    text = "Select a student to begin grading.";
  } else if (
    !selectedRow.submission_status ||
    selectedRow.submission_status === "None"
  ) {
    text = assignment?.submission_required === false ? "No submission required. Enter the teacher mark below." : "This student has not submitted work yet.";
  }

  return (
    <div
      style={{
        padding: "12px 14px",
        border: "1px solid #d7dce5",
        borderRadius: "10px",
        marginBottom: "16px",
        fontWeight: 700,
        background: "#f8fafc",
      }}
    >
      {text}
    </div>
  );
}

function KduScoreInput({ label, weight, value, onChange, helper }) {
  return (
    <div
      style={{
        border: "1px solid #d7dce5",
        borderRadius: "12px",
        padding: "14px",
        background: "#ffffff",
      }}
    >
      <div style={{ fontWeight: 800, marginBottom: "6px" }}>
        {label} ({weight}%)
      </div>

      <div
        style={{
          fontSize: "0.92rem",
          lineHeight: 1.45,
          color: "#4b5563",
          marginBottom: "10px",
          whiteSpace: "pre-wrap",
        }}
      >
        {helper}
      </div>

      <input
        type="number"
        min="1"
        max="6"
        step="0.1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{
          width: "120px",
          padding: "10px 12px",
          borderRadius: "10px",
          border: "1px solid #cbd5e1",
          font: "inherit",
          fontWeight: 700,
          boxSizing: "border-box",
        }}
      />

      <span style={{ marginLeft: "8px", fontWeight: 700 }}>/ 6</span>
    </div>
  );
}

function toSafeScore(value) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return 0;
  }

  if (parsed < 1) {
    return 1;
  }

  if (parsed > 6) {
    return 6;
  }

  return parsed;
}

function getKduPercent(scoreOutOfSix) {
  return (scoreOutOfSix / 6) * 100;
}

function getProficiencyLabel(scoreOutOfSix) {
  if (scoreOutOfSix >= 5.5) return "Extending";
  if (scoreOutOfSix >= 4) return "Proficient";
  if (scoreOutOfSix >= 2.5) return "Developing";
  return "Emerging";
}

function convertOverallPercentToSixPointScore(percentValue) {
  const percent = Number(percentValue);

  if (!Number.isFinite(percent)) {
    return "";
  }

  return String(Number(((Math.min(100, Math.max(0, percent)) / 100) * 6).toFixed(4)));
}

function getRubricCriterion(criteria, bucket, fallback) {
  const match =
    criteria.find(
      (criterion) =>
        String(criterion.competency_bucket || "").trim().toUpperCase() === bucket
    ) || null;

  return match?.criterion_text || fallback;
}


function getSavedKduSummary(row) {
  if (row?.rubric_selection?.excused === true) return {isGraded:false,label:"EX — Excused",percent:null,scoreOutOfSix:null};
  const rubricSelection = row?.rubric_selection || {};

  if (["teacher_designed_rubric_ho", "teacher_rubric_single_score"].includes(rubricSelection.source) && Number.isFinite(rubricSelection.overallScore)) {
    const percent = rubricSelection.overallScore;
    const scoreOutOfSix = percent / 100 * 6;
    return { isGraded: true, percent, scoreOutOfSix, label: `${getProficiencyLabel(scoreOutOfSix)} (${percent.toFixed(1)}%)` };
  }

  const hasRubricSelection =
    rubricSelection.DO !== undefined ||
    rubricSelection.KNOW !== undefined ||
    rubricSelection.UNDERSTAND !== undefined ||
    rubricSelection.doScore !== undefined ||
    rubricSelection.knowScore !== undefined ||
    rubricSelection.understandScore !== undefined;

  if (!hasRubricSelection) {
    return {
      isGraded: false,
      label: "Not scored",
      percent: null,
      scoreOutOfSix: null,
    };
  }

  const doValue = toSafeScore(
    rubricSelection.DO ?? rubricSelection.doScore ?? rubricSelection.do_score
  );
  const knowValue = toSafeScore(
    rubricSelection.KNOW ?? rubricSelection.knowScore ?? rubricSelection.know_score
  );
  const understandValue = toSafeScore(
    rubricSelection.UNDERSTAND ??
      rubricSelection.understandScore ??
      rubricSelection.understand_score
  );

  const savedOverallPercent = Number(
    rubricSelection.overallScore ?? rubricSelection.overall_score
  );
  const hasSavedOverallPercent =
    Number.isFinite(savedOverallPercent) &&
    savedOverallPercent >= 0 &&
    savedOverallPercent <= 100;
  const calculatedScoreOutOfSix = doValue * 0.5 + knowValue * 0.25 + understandValue * 0.25;
  const scoreOutOfSix = hasSavedOverallPercent
    ? (savedOverallPercent / 100) * 6
    : calculatedScoreOutOfSix;
  const percent = hasSavedOverallPercent
    ? savedOverallPercent
    : getKduPercent(scoreOutOfSix);

  return {
    isGraded: true,
    label: `${getProficiencyLabel(scoreOutOfSix)} (${percent.toFixed(1)}%)`,
    percent,
    scoreOutOfSix,
  };
}

export default function AssignmentSpeedGradingPage() {
  const location = useLocation();
  const gradingQueryParams = new URLSearchParams(location.search);
  const requestedSectionId = gradingQueryParams.get("sectionId") || "";
  const requestedStudentId = gradingQueryParams.get("studentId") || "";
  const requestedStudentEmail = gradingQueryParams.get("studentEmail") || "";
  const { assignmentId } = useParams();
  const navigate = useNavigate();

  const [assignment, setAssignment] = useState(null);
  const sectionId = Number(assignment?.id) === Number(assignmentId) && assignment?.cohort_id ? String(assignment.cohort_id) : requestedSectionId;
  const [availableCourses, setAvailableCourses] = useState([]);
  const [gradingLoadError, setGradingLoadError] = useState("");
  const [advancingAssignment, setAdvancingAssignment] = useState(false);
  const [studentWorkMessage, setStudentWorkMessage] = useState("");
  const [studentWorkRevision, setStudentWorkRevision] = useState(0);
  const [sectionLoadError, setSectionLoadError] = useState("");
  const gradingSections = speedGradingSections(availableCourses, assignment?.class_id).filter(course => !assignment?.cohort_id || Number(course.id) === Number(assignment.cohort_id));

  useEffect(() => {
    let cancelled = false;
    async function loadGradingSections() {
      try {
        const response = await authFetch(`${API_BASE}/api/classes`);
        const data = await response.json();
        if (!response.ok || !Array.isArray(data)) throw new Error("Unable to load class sections. Refresh to try again.");
        if (!cancelled) setAvailableCourses(data);
      } catch (error) {
        if (!cancelled) setSectionLoadError(error.message);
      }
    }
    loadGradingSections();
    return () => { cancelled = true; };
  }, []);
  const [rows, setRows] = useState([]);
  const [selectedRow, setSelectedRow] = useState(null);
  const [excusedDraft, setExcusedDraft] = useState(false);
  const [notSubmittedDraft, setNotSubmittedDraft] = useState(false);
  const [searchText, setSearchText] = useState("");

  const [doScore, setDoScore] = useState("");
  const [knowScore, setKnowScore] = useState("");
  const [understandScore, setUnderstandScore] = useState("");
  const [overallScore, setOverallScore] = useState("");
  const [pointsEarned, setPointsEarned] = useState("");
  const [approvalRevision, setApprovalRevision] = useState(0);
  const [teacherFeedback, setTeacherFeedback] = useState("");
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [feedbackSaveMessage, setFeedbackSaveMessage] = useState("");
  const [savingKduScores, setSavingKduScores] = useState(false);
  const [kduSaveMessage, setKduSaveMessage] = useState("");
  const [kduLastSavedAt, setKduLastSavedAt] = useState("");
  const [declinedOverrideRequired, setDeclinedOverrideRequired] = useState(false);

  const [rubricLoading, setRubricLoading] = useState(false);
  const [rubric, setRubric] = useState(null);
  const [rubricCriteria, setRubricCriteria] = useState([]);
  const [fullRubricLoading, setFullRubricLoading] = useState(false);
  const [fullRubricTitle, setFullRubricTitle] = useState("");
  const [fullRubricRows, setFullRubricRows] = useState([]);
  const [showFullRubric, setShowFullRubric] = useState(true);
  const [saveToastTarget, setSaveToastTarget] = useState(null);
  const [shortcutBucket, setShortcutBucket] = useState(null);
  const [showQuickDemo, setShowQuickDemo] = useState(false);
  const [sectionScoreRows, setSectionScoreRows] = useState([]);
  const [sectionScoresLoading, setSectionScoresLoading] = useState(false);
  const [sectionScoresMessage, setSectionScoresMessage] = useState("");
  const [studentAttachments, setStudentAttachments] = useState([]);
  const [studentAttachmentsLoading, setStudentAttachmentsLoading] = useState(false);
  const [studentAttachmentsMessage, setStudentAttachmentsMessage] = useState("");
  const [deletingAttachmentId, setDeletingAttachmentId] = useState("");
  const [isRecordingFeedback, setIsRecordingFeedback] = useState(false);
  const [recordedFeedbackAudio, setRecordedFeedbackAudio] = useState(null);
  const [recordedFeedbackAudioUrl, setRecordedFeedbackAudioUrl] = useState("");
  const [savingFeedbackAudio, setSavingFeedbackAudio] = useState(false);
  const [feedbackAudioMessage, setFeedbackAudioMessage] = useState("");
  const mediaRecorderRef = useRef(null);
  const feedbackAudioChunksRef = useRef([]);
  const feedbackRecordingStartedAtRef = useRef(0);
  const [checklistFile, setChecklistFile] = useState(null);
  const [checklistImporting, setChecklistImporting] = useState(false);
  const [checklistImportMessage, setChecklistImportMessage] = useState("");
  const [graderLayout, setGraderLayout] = useState(() => {
    try {
      return window.localStorage.getItem("super-lms-speedgrader-layout") === "side-by-side"
        ? "side-by-side"
        : window.localStorage.getItem("super-lms-speedgrader-layout") === "detailed"
          ? "detailed"
          : "side-by-side";
    } catch {
      return "detailed";
    }
  });

  function selectGraderLayout(nextLayout) {
    setGraderLayout(nextLayout);

    try {
      window.localStorage.setItem("super-lms-speedgrader-layout", nextLayout);
    } catch {
      // The layout still changes for this visit if browser storage is unavailable.
    }
  }

  function changeGradingSection(nextSectionId) {
    const saved = selectedRow?.rubric_selection || {};
    const savedOverall = saved.overallScore ?? saved.overall_score ?? selectedRow?.score ?? "";
    const savedPoints = savedOverall === "" ? "" : String(getEarnedPoints(assignment, { ...selectedRow, score: savedOverall }));
    const hasUnsavedChanges = selectedRow && (
      excusedDraft !== (saved.excused === true) || notSubmittedDraft !== (saved.notSubmitted === true) ||
      doScore !== String(saved.DO ?? saved.doScore ?? saved.do_score ?? "") ||
      knowScore !== String(saved.KNOW ?? saved.knowScore ?? saved.know_score ?? "") ||
      understandScore !== String(saved.UNDERSTAND ?? saved.understandScore ?? saved.understand_score ?? "") ||
      overallScore !== String(savedOverall) || pointsEarned !== savedPoints ||
      teacherFeedback !== String(selectedRow.feedback || "") || recordedFeedbackAudio ||
      (isTeacherRubric && JSON.stringify(teacherSelections) !== JSON.stringify(saved.teacherRubric?.selections || {}))
    );
    if (hasUnsavedChanges && !window.confirm("You have unsaved marks or feedback. Switch sections and discard these changes?")) return;
    if (nextSectionId !== "all") window.localStorage.setItem("super-lms-last-course-id", nextSectionId);
    // Reload to clear student-specific marks, attachments, and raw-mark drafts.
    window.location.href = speedGradingPath(assignmentId, nextSectionId);
  }

  function backToAssignmentsPage() {
    const classId = assignment?.class_id || assignment?.course_id || assignment?.classId || "";
    navigate(
      classId
        ? `/assignments?classId=${classId}${sectionId === "all" ? "&view=master" : sectionId ? `&sectionId=${encodeURIComponent(sectionId)}` : ""}${gradingQueryParams.get("studentWorkCourse") ? "&section=student-work" : ""}`
        : "/assignments"
    );
  }

  const [teacherRubric, setTeacherRubric] = useState(null);
  const [teacherRubricError, setTeacherRubricError] = useState("");
  const [teacherRubricLoading, setTeacherRubricLoading] = useState(true);
  const [teacherSelections, setTeacherSelections] = useState({});
  const isTeacherRubric = assignment?.submission_required !== false && ["teacher_designed_rubric_ho", "teacher_rubric_single_score"].includes(assignment?.scoring_method);
  const teacherCalculation = useMemo(() => {
    if (!teacherRubric) return { error: "No teacher rubric is saved. Open Edit Assignment and save the teacher rubric." };
    try { return calculateTeacherRubric(teacherRubric, teacherSelections); }
    catch (error) { return { error: error.message }; }
  }, [teacherRubric, teacherSelections]);

  useEffect(() => {
    let active = true;
    setTeacherRubric(null);
    setTeacherRubricError("");
    setTeacherRubricLoading(true);
    authFetch(`${API_BASE}/api/assignments/${assignmentId}/teacher-designed-rubric`)
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Failed to load teacher rubric.");
        if (active) setTeacherRubric(data.rubric || null);
      })
      .catch(error => { if (active) setTeacherRubricError(error.message); })
      .finally(() => { if (active) setTeacherRubricLoading(false); });
    return () => { active = false; };
  }, [assignmentId]);

  useEffect(() => {
    const saved = selectedRow?.rubric_selection?.teacherRubric;
    setTeacherSelections(saved && saved.revision === teacherRubric?.updated_at ? saved.selections || {} : {});
  }, [assignmentId, selectedRow?.student_email, teacherRubric]);

  const isOneScoreAssignment = assignment?.submission_required === false || assignment?.scoring_method === "single_score_kdu";

  useEffect(() => {
    setSearchText("");
    loadGradebook(requestedStudentEmail || null, true);
    loadKduRubric();
    loadFullKduRubric();
    loadSectionScores();
  }, [assignmentId, sectionId, requestedStudentEmail, requestedStudentId]);

  async function loadGradebook(nextSelectedEmail = null, fromLink = false) {
    setGradingLoadError("");
    try {
      const res = await authFetch(
        `${API_BASE}/api/assignments/${assignmentId}/gradebook${sectionId ? `?sectionId=${encodeURIComponent(sectionId)}` : ""}`
      );

      const data = await res.json();

      if (res.ok && Array.isArray(data.rows)) {
        if (gradingQueryParams.get("studentWorkCourse") && requestedStudentId) {
          data.rows = data.rows.filter(row => String(row.student_user_id) === requestedStudentId);
        }
        setAssignment(data.assignment || null);
        setRows(data.rows);

        const preferredEmail =
          nextSelectedEmail ||
          selectedRow?.student_email ||
          requestedStudentEmail ||
          data.rows[0]?.student_email ||
          null;

        const preferredRow =
          fromLink && (requestedStudentId || requestedStudentEmail)
            ? findGradingStudent(data.rows, requestedStudentId, requestedStudentEmail)
            : fromLink
              ? firstStudentAwaitingGrade(data.rows, data.assignment)
              : findGradingStudent(data.rows, "", preferredEmail) || data.rows[0] || null;
        if (fromLink && (requestedStudentId || requestedStudentEmail) && !preferredRow) {
          setGradingLoadError("The student named in this notice is not in the selected class roster. Choose the correct class section before marking.");
        }

        setSelectedRow(preferredRow);
        return preferredRow;
      } else {
        setRows([]);
        setSelectedRow(null);
        setGradingLoadError(data.error || "Unable to open this assignment in SpeedGrader.");
      }
    } catch (error) {
      setGradingLoadError("Unable to load SpeedGrader. Refresh and try again.");
      console.error("Failed to load gradebook:", error);
      setRows([]);
      setSelectedRow(null);
    }
  }

  async function importChecklistMarks() {
    if (!checklistFile) {
      setChecklistImportMessage("Choose the completed Excel checklist first.");
      return;
    }

    try {
      setChecklistImporting(true);
      setChecklistImportMessage("Importing checklist marks...");
      const formData = new FormData();
      formData.append("file", checklistFile);
      if (sectionId) formData.append("section_id", sectionId);

      const res = await authFetch(
        `${API_BASE}/api/assignments/${assignmentId}/import-checklist-marks`,
        { method: "POST", body: formData }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to import checklist marks");

      const skipped = Array.isArray(data.skipped) ? data.skipped.length : 0;
      setChecklistImportMessage(
        `${data.imported?.length || 0} marks imported from ${data.sheet_name}.${skipped ? ` ${skipped} rows need checking.` : ""}`
      );
      setChecklistFile(null);
      await loadGradebook();
    } catch (error) {
      setChecklistImportMessage(error.message || "Failed to import checklist marks");
    } finally {
      setChecklistImporting(false);
    }
  }

  async function loadKduRubric() {
    try {
      setRubricLoading(true);

      const res = await authFetch(
        `${API_BASE}/api/assignments/${assignmentId}/kdu-rubric`
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to load KDU rubric");
      }

      setRubric(data.rubric || null);
      setRubricCriteria(Array.isArray(data.criteria) ? data.criteria : []);
    } catch (error) {
      console.error("Failed to load KDU rubric:", error);
      setRubric(null);
      setRubricCriteria([]);
    } finally {
      setRubricLoading(false);
    }
  }

  async function loadFullKduRubric() {
    try {
      setFullRubricLoading(true);

      const res = await authFetch(
        `${API_BASE}/api/assignments/${assignmentId}/full-kdu-rubric`
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to load full KDU rubric");
      }

      if (data.rubric === null) {
        setFullRubricTitle("");
        setFullRubricRows([]);
        return;
      }

      setFullRubricTitle(data.title || "Saved 6-Level KDU Rubric");
      setFullRubricRows(Array.isArray(data.rows) ? data.rows : []);
    } catch (error) {
      console.error("Failed to load full KDU rubric:", error);
      setFullRubricTitle("");
      setFullRubricRows([]);
    } finally {
      setFullRubricLoading(false);
    }
  }


  async function loadSectionScores() {
    try {
      setSectionScoresLoading(true);
      setSectionScoresMessage("");

      const sectionQuery = sectionId ? `?sectionId=${encodeURIComponent(sectionId)}` : "";
      const res = await authFetch(`${API_BASE}/api/assignments/${assignmentId}/section-scores${sectionQuery}`);
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to load raw mark sections");
      }

      setSectionScoreRows(Array.isArray(data.rows) ? data.rows : []);
    } catch (error) {
      console.error("Failed to load section scores:", error);
      setSectionScoreRows([]);
      setSectionScoresMessage(error.message || "Failed to load raw mark sections.");
    } finally {
      setSectionScoresLoading(false);
    }
  }

  async function loadStudentAttachments(studentEmail) {
    const cleanStudentEmail = String(studentEmail || "").trim();

    if (!cleanStudentEmail) {
      setStudentAttachments([]);
      setStudentAttachmentsMessage("Select a student to view uploaded files.");
      setStudentAttachmentsLoading(false);
      return;
    }

    try {
      setStudentAttachmentsLoading(true);
      setStudentAttachmentsMessage("");

      const res = await authFetch(
        `${API_BASE}/api/assignments/${assignmentId}/student-attachments?student_email=${encodeURIComponent(cleanStudentEmail)}`
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to load student attachments");
      }

      const nextAttachments =
        Array.isArray(data.attachments)
          ? data.attachments
          : Array.isArray(data.files)
            ? data.files
            : Array.isArray(data.rows)
              ? data.rows
              : [];

      setStudentAttachments(nextAttachments);

      if (nextAttachments.length === 0) {
        setStudentAttachmentsMessage("No uploaded files for this student yet.");
      }
    } catch (error) {
      console.error("Failed to load student attachments:", error);
      setStudentAttachments([]);
      setStudentAttachmentsMessage(error.message || "Failed to load student attachments.");
    } finally {
      setStudentAttachmentsLoading(false);
    }
  }

  async function deleteStudentAttachment(file) {
    const attachmentId = file?.id;

    if (!attachmentId) {
      setStudentAttachmentsMessage("Could not delete this file because its attachment id is missing.");
      return;
    }

    const fileName =
      file.original_name ||
      file.file_name ||
      file.filename ||
      file.stored_name ||
      "this uploaded file";

    const confirmed = window.confirm(`Delete "${fileName}"? This removes it from the student submission.`);

    if (!confirmed) {
      return;
    }

    try {
      setDeletingAttachmentId(String(attachmentId));
      setStudentAttachmentsMessage("Deleting attachment...");

      const res = await authFetch(`${API_BASE}/api/student-attachments/${attachmentId}`, {
        method: "DELETE",
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to delete attachment");
      }

      setStudentAttachments((current) =>
        current.filter((attachment) => String(attachment.id) !== String(attachmentId))
      );
      setStudentAttachmentsMessage("Attachment deleted.");
      await loadStudentAttachments(selectedRow?.student_email || "");
    } catch (error) {
      console.error("Failed to delete student attachment:", error);
      setStudentAttachmentsMessage(error.message || "Failed to delete attachment.");
    } finally {
      setDeletingAttachmentId("");
    }
  }

  async function reloadAfterRawMarkSave(nextSelectedEmail = null, options = {}) {
    const targetEmail = options.advanceToNextStudent
      ? getNextUngradedStudentEmail() || getNextStudentEmail()
      : nextSelectedEmail || selectedRow?.student_email || null;

    await loadSectionScores();
    await loadGradebook(targetEmail);

    if (!targetEmail) {
      return;
    }

    try {
      const res = await authFetch(
        `${API_BASE}/api/assignments/${assignmentId}/gradebook${sectionId ? `?sectionId=${encodeURIComponent(sectionId)}` : ""}`
      );

      const data = await res.json();

      if (res.ok && Array.isArray(data.rows)) {
        const refreshedRow =
          data.rows.find((row) => row.student_email === targetEmail) || null;

        if (refreshedRow) {
          loadKduScoresFromSelectedStudent(refreshedRow);
        }
      }
    } catch (error) {
      console.error("Failed to auto-refresh KDU boxes after raw mark save:", error);
    }
  }

  const filteredRows = useMemo(() => {
    const term = String(searchText || "").trim().toLowerCase();

    if (!term) {
      return rows;
    }

    return rows.filter((row) => {
      const name = String(row.student_name || "").toLowerCase();
      return name.includes(term);
    });
  }, [rows, searchText]);

  const gradedSummary = useMemo(() => {
    const summaries = rows.map((row) => ({
      row,
      summary: getSavedKduSummary(row),
    }));

    const graded = summaries.filter((item) => item.summary.isGraded);
    const gradedCount = graded.length;
    const totalCount = rows.length;

    const averagePercent =
      gradedCount > 0
        ? graded.reduce((sum, item) => sum + Number(item.summary.percent || 0), 0) / gradedCount
        : null;

    const distribution = {
      Extending: graded.filter((item) => item.summary.scoreOutOfSix >= 5.5).length,
      Proficient: graded.filter(
        (item) => item.summary.scoreOutOfSix >= 4 && item.summary.scoreOutOfSix < 5.5
      ).length,
      Developing: graded.filter(
        (item) => item.summary.scoreOutOfSix >= 2.5 && item.summary.scoreOutOfSix < 4
      ).length,
      Emerging: graded.filter((item) => item.summary.scoreOutOfSix < 2.5).length,
      Unscored: totalCount - gradedCount,
    };

    const sortedByPercent = [...graded].sort(
      (a, b) => Number(b.summary.percent || 0) - Number(a.summary.percent || 0)
    );

    const topStudents = sortedByPercent.slice(0, 3).map((item) => ({
      name: item.row.student_name,
      percent: item.summary.percent,
      label: getProficiencyLabel(item.summary.scoreOutOfSix),
    }));

    const needsSupport = [...sortedByPercent].reverse().slice(0, 3).map((item) => ({
      name: item.row.student_name,
      percent: item.summary.percent,
      label: getProficiencyLabel(item.summary.scoreOutOfSix),
    }));

    return {
      gradedCount,
      totalCount,
      averagePercent,
      distribution,
      topStudents,
      needsSupport,
    };
  }, [rows]);

  useEffect(() => {
    if (filteredRows.length === 0) {
      setSelectedRow(null);
      return;
    }

    const selectedStillExists = filteredRows.some(
      (row) => row.student_email === selectedRow?.student_email
    );

    if (!selectedStillExists && !gradingLoadError) {
      setSelectedRow(filteredRows[0]);
    }
  }, [filteredRows, selectedRow, gradingLoadError]);

  function loadKduScoresFromSelectedStudent(row) {
    const rubricSelection = row?.rubric_selection || {};
    setExcusedDraft(rubricSelection.excused === true);
    setNotSubmittedDraft(rubricSelection.notSubmitted === true);

    const nextDoScore =
      rubricSelection.DO ?? rubricSelection.doScore ?? rubricSelection.do_score ?? "";
    const nextKnowScore =
      rubricSelection.KNOW ?? rubricSelection.knowScore ?? rubricSelection.know_score ?? "";
    const nextUnderstandScore =
      rubricSelection.UNDERSTAND ??
      rubricSelection.understandScore ??
      rubricSelection.understand_score ??
      "";

    setDoScore(String(nextDoScore));
    setKnowScore(String(nextKnowScore));
    setUnderstandScore(String(nextUnderstandScore));

    const savedOverallScore =
      rubricSelection.overallScore ??
      rubricSelection.overall_score ??
      row?.score ??
      "";

    setOverallScore(savedOverallScore === null || savedOverallScore === undefined ? "" : String(savedOverallScore));
    const earnedPoints = getEarnedPoints(assignment, { ...row, score: savedOverallScore });
    setPointsEarned(
      savedOverallScore === "" || savedOverallScore === null || savedOverallScore === undefined
        ? ""
        : String(earnedPoints)
    );
    setTeacherFeedback(String(row?.feedback || ""));
    setKduSaveMessage("");
  }

  // Keep feedback confirmation through refreshes of the same student.
  // Editing feedback already clears it; a different grading context must too.
  useEffect(() => {
    setFeedbackSaveMessage("");
    setDeclinedOverrideRequired(false);
  }, [assignmentId, selectedRow?.student_email]);

  async function saveTeacherFeedback(options = {}) {
    if (!selectedRow?.student_email) {
      setFeedbackSaveMessage("Select a student before saving feedback.");
      return false;
    }

    try {
      setSavingFeedback(true);
      setFeedbackSaveMessage("Saving feedback...");

      const res = await authFetch(
        `${API_BASE}/api/assignments/${assignmentId}/teacher-feedback`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            student_email: selectedRow.student_email,
            feedback: teacherFeedback,
          }),
        }
      );
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to save feedback");
      }

      setFeedbackSaveMessage(
        String(teacherFeedback).trim() ? "Feedback saved ✓" : "Feedback cleared ✓"
      );
      await loadGradebook(
        options.advanceToNextStudent
          ? getNextUngradedStudentEmail() || getNextStudentEmail()
          : selectedRow.student_email
      );
      return true;
    } catch (error) {
      console.error("Failed to save teacher feedback:", error);
      setFeedbackSaveMessage(error.message || "Failed to save feedback.");
      return false;
    } finally {
      setSavingFeedback(false);
    }
  }

  async function startAudioFeedbackRecording() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setFeedbackAudioMessage("Audio recording is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMimeType = ["audio/webm;codecs=opus", "audio/mp4"].find(
        (type) => MediaRecorder.isTypeSupported(type)
      );
      const recorder = preferredMimeType
        ? new MediaRecorder(stream, { mimeType: preferredMimeType })
        : new MediaRecorder(stream);
      feedbackAudioChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data?.size) feedbackAudioChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(feedbackAudioChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        const elapsedMs = Date.now() - feedbackRecordingStartedAtRef.current;
        if (blob.size < 1024 || elapsedMs < 500) {
          setRecordedFeedbackAudio(null);
          setFeedbackAudioMessage("No usable audio was recorded. Hold Record for at least one second, then try again.");
          return;
        }
        if (recordedFeedbackAudioUrl) URL.revokeObjectURL(recordedFeedbackAudioUrl);
        setRecordedFeedbackAudio(blob);
        setRecordedFeedbackAudioUrl(URL.createObjectURL(blob));
        setFeedbackAudioMessage("Recording ready. Listen, then save it for the student.");
      };
      mediaRecorderRef.current = recorder;
      feedbackRecordingStartedAtRef.current = Date.now();
      recorder.start(250);
      setIsRecordingFeedback(true);
      setFeedbackAudioMessage("Recording… tap Stop when finished.");
    } catch (_error) {
      setFeedbackAudioMessage("Microphone access was not allowed.");
    }
  }

  function stopAudioFeedbackRecording() {
    if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
    setIsRecordingFeedback(false);
  }

  async function saveAudioFeedback() {
    if (!recordedFeedbackAudio || !selectedRow?.student_email) return;
    try {
      setSavingFeedbackAudio(true);
      setFeedbackAudioMessage("Saving audio feedback…");
      const formData = new FormData();
      const fileName = recordedFeedbackAudio.type.includes("mp4")
        ? "teacher-audio-feedback.m4a"
        : "teacher-audio-feedback.webm";
      formData.append("audio", recordedFeedbackAudio, fileName);
      formData.append("student_email", selectedRow.student_email);
      const res = await authFetch(`${API_BASE}/api/assignments/${assignmentId}/teacher-audio-feedback`, {
        method: "POST", body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save audio feedback");
      setFeedbackAudioMessage("Audio feedback saved ✓ The student can play it with their feedback.");
      setRecordedFeedbackAudio(null);
      if (recordedFeedbackAudioUrl) URL.revokeObjectURL(recordedFeedbackAudioUrl);
      setRecordedFeedbackAudioUrl("");
      await loadGradebook(selectedRow.student_email);
    } catch (error) {
      setFeedbackAudioMessage(error.message || "Failed to save audio feedback.");
    } finally {
      setSavingFeedbackAudio(false);
    }
  }

  const studentWorkRef = useRef(null);
  const studentListRef = useRef(null);

  useEffect(() => {
    if (!selectedRow?.student_email) return;
    // Switch students without moving the page or the independently scrolled roster.
    if (studentWorkRef.current) studentWorkRef.current.scrollTop = 0;
    const list = studentListRef.current;
    const selected = list?.querySelector('[aria-current="true"]');
    if (list && selected) {
      const bounds = list.getBoundingClientRect();
      const item = selected.getBoundingClientRect();
      if (item.top < bounds.top) list.scrollTop -= bounds.top - item.top;
      else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
    }
  }, [assignmentId, selectedRow?.student_email]);

  useEffect(() => {
    loadKduScoresFromSelectedStudent(selectedRow);
  }, [selectedRow?.student_email, assignment?.points_possible]);

  useEffect(() => {
    loadStudentAttachments(selectedRow?.student_email || "");
  }, [assignmentId, selectedRow?.student_email]);

  useEffect(() => {
    function handleKeyboardShortcut(event) {
      if (isTeacherRubric) return;
      const activeTagName = String(document.activeElement?.tagName || "").toLowerCase();

      if (activeTagName === "input" || activeTagName === "textarea" || activeTagName === "select") {
        return;
      }

      const key = String(event.key || "").toUpperCase();

      if (key === "K") {
        setShortcutBucket("KNOW");
        setKduSaveMessage("Keyboard shortcut ready: press 1–6 for KNOW.");
        return;
      }

      if (key === "D") {
        setShortcutBucket("DO");
        setKduSaveMessage("Keyboard shortcut ready: press 1–6 for DO.");
        return;
      }

      if (key === "U") {
        setShortcutBucket("UNDERSTAND");
        setKduSaveMessage("Keyboard shortcut ready: press 1–6 for UNDERSTAND.");
        return;
      }

      if (!["1", "2", "3", "4", "5", "6"].includes(key)) {
        return;
      }

      const nextScore = key;

      if (shortcutBucket === "KNOW") {
        setKnowScore(nextScore);
        setKduSaveMessage(`KNOW set to Level ${nextScore}. Saving...`);
        saveKduScores(
          { knowScore: nextScore },
          { bucket: "KNOW", level: nextScore },
          { advanceToNextStudent: true }
        );
        setShortcutBucket(null);
        return;
      }

      if (shortcutBucket === "DO") {
        setDoScore(nextScore);
        setKduSaveMessage(`DO set to Level ${nextScore}. Saving...`);
        saveKduScores(
          { doScore: nextScore },
          { bucket: "DO", level: nextScore },
          { advanceToNextStudent: true }
        );
        setShortcutBucket(null);
        return;
      }

      if (shortcutBucket === "UNDERSTAND") {
        setUnderstandScore(nextScore);
        setKduSaveMessage(`UNDERSTAND set to Level ${nextScore}. Saving...`);
        saveKduScores(
          { understandScore: nextScore },
          { bucket: "UNDERSTAND", level: nextScore },
          { advanceToNextStudent: true }
        );
        setShortcutBucket(null);
        return;
      }

      setDoScore(nextScore);
      setKnowScore(nextScore);
      setUnderstandScore(nextScore);
      setKduSaveMessage(`DO, KNOW, and UNDERSTAND set to Level ${nextScore}. Saving...`);
      saveKduScores(
        {
          doScore: nextScore,
          knowScore: nextScore,
          understandScore: nextScore,
        },
        { bucket: "ALL", level: nextScore },
        { advanceToNextStudent: true }
      );
    }

    window.addEventListener("keydown", handleKeyboardShortcut);

    return () => {
      window.removeEventListener("keydown", handleKeyboardShortcut);
    };
  }, [shortcutBucket, selectedRow?.student_email, doScore, knowScore, understandScore, isTeacherRubric]);

  function getSelectedStudentIndex() {
    if (!selectedRow?.student_email || filteredRows.length === 0) {
      return -1;
    }

    return filteredRows.findIndex(
      (row) => row.student_email === selectedRow.student_email
    );
  }

  function getNextStudentEmail() {
    const currentIndex = getSelectedStudentIndex();

    if (currentIndex === -1) {
      return filteredRows[0]?.student_email || null;
    }

    const nextRow = filteredRows[currentIndex + 1];

    return nextRow?.student_email || selectedRow.student_email;
  }

  function isStudentGraded(row) {
    return row?.rubric_selection?.excused === true || getSavedKduSummary(row).isGraded;
  }

  function getNextUngradedStudentEmail() {
    if (filteredRows.length === 0) {
      return null;
    }

    const currentIndex = getSelectedStudentIndex();

    const afterCurrent =
      currentIndex === -1
        ? filteredRows
        : filteredRows.slice(currentIndex + 1);

    const beforeOrCurrent =
      currentIndex === -1
        ? []
        : filteredRows.slice(0, currentIndex + 1);

    const nextUngraded =
      [...afterCurrent, ...beforeOrCurrent].find((row) => !isStudentGraded(row)) || null;

    return nextUngraded?.student_email || selectedRow?.student_email || null;
  }

  function getUngradedCount() {
    return filteredRows.filter((row) => !isStudentGraded(row)).length;
  }

  function getPreviousStudentEmail() {
    const currentIndex = getSelectedStudentIndex();

    if (currentIndex === -1) {
      return filteredRows[0]?.student_email || null;
    }

    const previousRow = filteredRows[currentIndex - 1];

    return previousRow?.student_email || selectedRow.student_email;
  }

  function selectStudentByEmail(studentEmail) {
    if (!studentEmail) return;

    const nextRow = filteredRows.find((row) => row.student_email === studentEmail);

    if (nextRow) {
      setSelectedRow(nextRow);
    }
  }

  function goToNextStudent() {
    selectStudentByEmail(getNextStudentEmail());
  }

  function goToNextUngradedStudent() {
    selectStudentByEmail(getNextUngradedStudentEmail());
  }

  function goToPreviousStudent() {
    selectStudentByEmail(getPreviousStudentEmail());
  }

  async function saveKduScores(scoreOverrides = {}, toastTarget = null, options = {}) {
    if (!selectedRow?.student_email) {
      setKduSaveMessage("Select a student before saving KDU scores.");
      return false;
    }

    if (excusedDraft) scoreOverrides = {...scoreOverrides, excused:true};
    const nextDoScore = scoreOverrides.doScore ?? doScore;
    const nextKnowScore = scoreOverrides.knowScore ?? knowScore;
    const nextUnderstandScore = scoreOverrides.understandScore ?? understandScore;
    const nextOverallScore = scoreOverrides.overallScore ?? overallScore;

    const hasCompleteKduScores = [
      nextDoScore,
      nextKnowScore,
      nextUnderstandScore,
    ].every((value) => String(value ?? "").trim() !== "");

    if (!scoreOverrides.excused && !scoreOverrides.directPercentage && isTeacherRubric && (teacherRubricLoading || teacherRubricError || !teacherCalculation.complete)) {
      setKduSaveMessage(teacherRubricError || teacherCalculation.error || "Select a performance level for every criterion before saving.");
      return;
    }

    if (!scoreOverrides.excused && !scoreOverrides.directPercentage && !isTeacherRubric && !hasCompleteKduScores) {
      setKduSaveMessage(
        "Enter DO, KNOW, and UNDERSTAND scores before saving."
      );
      return false;
    }

    try {
      setSavingKduScores(true);
      setKduSaveMessage("Saving...");
      if (toastTarget) {
        setSaveToastTarget({ ...toastTarget, status: "Saving..." });
      }

      const res = await authFetch(`${API_BASE}/api/assignments/${assignmentId}/kdu-scores`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          student_email: selectedRow.student_email,
          ...(scoreOverrides.excused ? {excused:true,directPercentage:true} : {}),
          feedback: teacherFeedback,
          notSubmitted: !scoreOverrides.excused && notSubmittedDraft,
          gradeExistingWork: scoreOverrides.gradeExistingWork === true,
          ...(scoreOverrides.directPercentage ? {directPercentage:true} : {}),
          ...((assignment?.submission_required === false || Object.prototype.hasOwnProperty.call(scoreOverrides, "overallScore"))
            ? { pointsEarned: scoreOverrides.pointsEarned ?? pointsEarned, ...(assignment?.submission_required === false ? {directPercentage: true} : {}) } : {}),
          ...(isTeacherRubric ? {
            teacherRubricSelections: teacherSelections,
            teacherRubricRevision: teacherRubric?.updated_at,
          } : {}),
          doScore: toSafeScore(nextDoScore),
          knowScore: toSafeScore(nextKnowScore),
          understandScore: toSafeScore(nextUnderstandScore),
          overallScore: (assignment?.submission_required === false || Object.prototype.hasOwnProperty.call(scoreOverrides, "overallScore"))
  ? (nextOverallScore === "" ? null : Number(nextOverallScore))
  : null,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        const saveError = new Error(data.error || "Failed to save KDU scores");
        saveError.code = data.code;
        throw saveError;
      }

      const now = new Date();
      const formattedTime = now.toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });

      setKduLastSavedAt(formattedTime);
      setKduSaveMessage(`Saved ✓ at ${formattedTime}`);
      if (toastTarget) {
        setSaveToastTarget({ ...toastTarget, status: "Saved ✓" });
        window.setTimeout(() => {
          setSaveToastTarget((current) =>
            current &&
            current.bucket === toastTarget.bucket &&
            String(current.level) === String(toastTarget.level)
              ? null
              : current
          );
        }, 1400);
      }
      const nextSelectedEmail = options.advanceToNextStudent
        ? getNextUngradedStudentEmail() || getNextStudentEmail()
        : selectedRow?.student_email;
      const refreshed = await loadGradebook(nextSelectedEmail);
      if ((scoreOverrides.excused || notSubmittedDraft) && refreshed) {
        loadKduScoresFromSelectedStudent(refreshed);
        setKduSaveMessage(`${scoreOverrides.excused ? "Excused" : "Not submitted"} saved ✓ at ${formattedTime}`);
      }

      if (options.goToDashboard) {
        navigate("/dashboard");
      }
      return true;
    } catch (error) {
      console.error("Failed to save KDU scores:", error);
      if (error.code === "SUBMISSION_DECLINED") {
        setDeclinedOverrideRequired(true);
      }
      setKduSaveMessage(error.message || "Failed to save KDU scores.");
      return false;
    } finally {
      setSavingKduScores(false);
    }
  }

  function saveDeclinedExistingWork() {
    if (isOneScoreAssignment) {
      const convertedScore = convertOverallPercentToSixPointScore(overallScore);
      return saveKduScores({
        doScore: convertedScore,
        knowScore: convertedScore,
        understandScore: convertedScore,
        overallScore,
        gradeExistingWork: true,
      });
    }

    return saveKduScores({ gradeExistingWork: true });
  }

  async function saveAndNextUngradedAssignment() {
    if (advancingAssignment || savingKduScores || savingFeedback) return;
    setAdvancingAssignment(true);
    setStudentWorkMessage("");
    try {
      // Keep the current page if either save fails. Never navigate on a partial save.
      if (!(await saveTeacherFeedback())) return;
      let overrides = {};
      if (excusedDraft) overrides = { excused: true };
      else if (notSubmittedDraft) overrides = { overallScore: 0, pointsEarned: String(pointsEarned).trim() === "" ? 0 : pointsEarned, directPercentage: true };
      else if (isOneScoreAssignment) {
        if (overallScore === "" || Number(pointsEarned) < 0 || Number(pointsEarned) > Number(assignment?.points_possible || 100)) {
          setStudentWorkMessage("Enter a valid score before continuing.");
          return;
        }
        const converted = convertOverallPercentToSixPointScore(overallScore);
        overrides = { doScore: converted, knowScore: converted, understandScore: converted, overallScore };
      }
      if (!(await saveKduScores(overrides))) return;
      setStudentWorkMessage("Grade saved. Finding the next ungraded assignment…");
      const reports = await loadStudentWorkReports(authFetch, gradingQueryParams.get("studentWorkCourse"), requestedSectionId);
      const next = nextUngradedAssignment(reports, requestedStudentId, assignmentId);
      setStudentWorkRevision(value => value + 1);
      if (!next) {
        setStudentWorkMessage("Grade and feedback saved. All submitted assignments for this student have been graded.");
        return;
      }
      const query = new URLSearchParams(location.search);
      setStudentWorkMessage("");
      navigate(`/assignments/${next.assignment.id}/grade?${query}`);
      window.scrollTo({top: 0, behavior: "smooth"});
    } catch (error) {
      setStudentWorkMessage(`Your saved work is preserved. ${error.message} Stay here and try again.`);
    } finally {
      setAdvancingAssignment(false);
    }
  }

  async function saveAndBackToAssignments() {
    const feedbackSaved = await saveTeacherFeedback();

    if (!feedbackSaved) {
      return;
    }

    if (notSubmittedDraft && !excusedDraft) {
      if (await saveKduScores({overallScore:0,pointsEarned:String(pointsEarned).trim() === "" ? 0 : pointsEarned,directPercentage:true})) backToAssignmentsPage();
      return;
    }
    if (excusedDraft) {
      if (await saveKduScores({excused:true})) backToAssignmentsPage();
      return;
    }
    const scoresAreComplete = [doScore, knowScore, understandScore].every(
      (value) => String(value ?? "").trim() !== ""
    );

    if (scoresAreComplete) {
      const scoresSaved = await saveKduScores();

      if (!scoresSaved) {
        return;
      }
    }

    backToAssignmentsPage();
  }

  const doCriterionText = getRubricCriterion(
    rubricCriteria,
    "DO",
    "What the student produces or demonstrates through the assignment."
  );

  const knowCriterionText = getRubricCriterion(
    rubricCriteria,
    "KNOW",
    "What the student knows, identifies, applies, or uses accurately."
  );

  const understandCriterionText = getRubricCriterion(
    rubricCriteria,
    "UNDERSTAND",
    "How well the student explains the why/how behind their choices and learning."
  );

  const hasCompleteKduScores = [doScore, knowScore, understandScore].every(
    (value) => String(value ?? "").trim() !== ""
  );

  const kduFinalScore = useMemo(() => {
    if (!hasCompleteKduScores) {
      return null;
    }

    const doValue = toSafeScore(doScore);
    const knowValue = toSafeScore(knowScore);
    const understandValue = toSafeScore(understandScore);

    return doValue * 0.5 + knowValue * 0.25 + understandValue * 0.25;
  }, [doScore, knowScore, understandScore, hasCompleteKduScores]);

  const kduPercent =
    kduFinalScore === null ? null : getKduPercent(kduFinalScore);
  const proficiencyLabel =
    kduFinalScore === null
      ? "Not Yet Graded"
      : getProficiencyLabel(kduFinalScore);

  const speedGradingCoachRecommendation = useMemo(() => {
    if (!rows || rows.length === 0) {
      return {
        title: "Check student enrollment",
        reason:
          "No students are showing for this assignment. The teacher cannot grade until students are enrolled and visible here.",
        action:
          "Go back to the course and confirm students are enrolled before entering marks.",
        buttonLabel: "Back to Assignments",
        buttonAction: () => backToAssignmentsPage(),
      };
    }

    if (!selectedRow) {
      return {
        title: "Select a student",
        reason:
          "SUPER LMS needs a selected student before raw marks, KDU scores, feedback, or attachments can be reviewed.",
        action:
          "Choose a student from the class list to begin grading.",
        buttonLabel: "",
        buttonAction: null,
      };
    }

    if (sectionScoresLoading) {
      return {
        title: "Wait for raw mark sections",
        reason:
          "SUPER LMS is loading the raw mark sections for this assignment.",
        action:
          "Wait until the raw mark panel finishes loading, then enter or review the student's marks.",
        buttonLabel: "",
        buttonAction: null,
      };
    }

    if (Array.isArray(sectionScoreRows) && sectionScoreRows.length > 0) {
      return {
        title: "Enter raw marks, then save",
        reason:
          "This assignment has raw mark sections. Raw marks can convert into KNOW, DO, and UNDERSTAND evidence automatically.",
        action:
          "Use the Raw Mark Entry panel for the selected student. Then save and move to the next student when ready.",
        buttonLabel: "",
        buttonAction: null,
      };
    }

    if (isTeacherRubric) {
      return {
        title: "Score the teacher rubric",
        reason: "Select a performance level for every criterion. Scores use the saved criterion weights and KDU mappings.",
        action: "Save the completed rubric before moving to the next student.",
        buttonLabel: "", buttonAction: null,
      };
    }
    if (!rubric && !rubricLoading) {
      return {
        title: "Check the assignment setup",
        reason:
          "No teacher-built rubric is loaded here yet. You can still score manually, but the stronger workflow is to build the rubric and sections first.",
        action:
          "Go back to Edit Assignment if you need to build the KDU rubric or raw mark sections before grading.",
        buttonLabel: "Edit Assignment",
        buttonAction: () => navigate(`/assignments/${assignmentId}/edit${sectionId ? `?sectionId=${encodeURIComponent(sectionId)}` : ""}#exam-sections`),
      };
    }

    return {
      title: "Review KDU scores and save",
      reason:
        "A student is selected and the grading screen is ready. Review DO, KNOW, and UNDERSTAND evidence before saving.",
      action:
        "Enter or adjust the scores, review feedback, then save. Use Save & Back to Assignments when you are finished.",
      buttonLabel: "",
      buttonAction: null,
    };
  }, [
    rows,
    selectedRow,
    sectionScoresLoading,
    sectionScoreRows,
    rubric,
    rubricLoading,
    isTeacherRubric,
    assignmentId,
    sectionId,
    navigate,
  ]);

  return (
    <>
    <div className="content-area">
      {gradingQueryParams.get("studentWorkCourse") && <>
        <div style={{marginBottom: 12}}>
          <ActionButton onClick={saveAndNextUngradedAssignment} disabled={advancingAssignment || savingKduScores || savingFeedback}>
            {advancingAssignment ? "Saving and finding next assignment…" : "Save & Next Ungraded Assignment"}
          </ActionButton>
          {studentWorkMessage && <p role="status">{studentWorkMessage}</p>}
        </div>
        <StudentWorkQueue
        key={`student-work:${studentWorkRevision}`}
        courseId={gradingQueryParams.get("studentWorkCourse")}
        sectionId={requestedSectionId}
        initialStudentId={requestedStudentId}
        currentAssignmentId={assignmentId}
      /></>}
      <div style={floatingDashboardButtonWrapStyle}>
        <ActionButton
          onClick={gradingQueryParams.get("studentWorkCourse") ? saveAndNextUngradedAssignment : saveAndBackToAssignments}
          disabled={advancingAssignment || savingKduScores || savingFeedback}
        >
          {advancingAssignment || savingKduScores || savingFeedback ? "Saving..." : gradingQueryParams.get("studentWorkCourse") ? "Save & Next Ungraded Assignment" : "Save & Back to Assignments"}
        </ActionButton>
      </div>

      {assignment?.submission_required !== false && <ReadAloudAssignment assignmentId={assignmentId} sectionId={sectionId} teacher reviewOnly onPublished={async () => { const row = await loadGradebook(); if (row) loadKduScoresFromSelectedStudent(row); }} />}
      <section className="panel">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
            marginBottom: "16px",
          }}
        >
          <ActionButton quiet onClick={() => backToAssignmentsPage()}>
            ← Back to Assignments
          </ActionButton>

          <div
            style={{
              fontSize: "0.95rem",
              fontWeight: 700,
            }}
          >
            Assignment ID: {assignmentId}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
            marginBottom: "8px",
          }}
        >
          <h1 style={{ marginTop: 0, marginBottom: 0 }}>Speed Grading</h1>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => selectGraderLayout("detailed")}
              aria-pressed={graderLayout === "detailed"}
              style={graderLayout === "detailed" ? activeLayoutButtonStyle : layoutButtonStyle}
            >
              Detailed View
            </button>
            <button
              type="button"
              onClick={() => selectGraderLayout("side-by-side")}
              aria-pressed={graderLayout === "side-by-side"}
              style={graderLayout === "side-by-side" ? activeLayoutButtonStyle : layoutButtonStyle}
            >
              Side-by-Side View
            </button>
            <ActionButton quiet onClick={() => setShowQuickDemo(true)}>
              ▶ Quick Demo
            </ActionButton>
          </div>
        </div>

        <div
          style={{
            marginBottom: "16px",
            fontSize: "1rem",
          }}
        >
          Review student submission status, score, feedback, and KDU competency
          scoring in one place.
        </div>

        {gradingSections.length > 0 ? (
          <label style={{ display: "grid", gap: "6px", maxWidth: "420px", marginBottom: "16px", fontWeight: 700 }}>
            Class section
            <select
              aria-label="Class section"
              value={sectionId || String(assignment?.cohort_id || assignment?.class_id || "")}
              onChange={(event) => changeGradingSection(event.target.value)}
              disabled={savingFeedback || savingKduScores || savingFeedbackAudio || isRecordingFeedback || checklistImporting}
              className="form-input"
            >
              {!assignment?.cohort_id ? <option value="all">All sections</option> : null}
              {gradingSections.map((course) => (
                <option key={course.id} value={String(course.id)}>{course.title || course.class_name}</option>
              ))}
            </select>
          </label>
        ) : null}
        <AssignmentBatchDownloads key={`downloads:${assignmentId}:${sectionId}`} assignmentId={assignmentId} sectionId={sectionId} />
        {gradingLoadError ? <p role="alert">{gradingLoadError}</p> : null}
        {sectionLoadError ? <p role="alert">{sectionLoadError}</p> : null}
        <ClassLateSubmissionApproval key={`late-approval:${assignmentId}:${sectionId}`} assignment={assignment} sectionId={sectionId || String(assignment?.cohort_id || assignment?.class_id || '')} classTitle={gradingSections.find(c => String(c.id) === String(sectionId || assignment?.cohort_id || assignment?.class_id))?.title || 'Selected class'} studentCount={rows.length} onApproved={async () => { await reloadAfterRawMarkSave(selectedRow?.student_email); await loadStudentAttachments(selectedRow?.student_email); setApprovalRevision(value => value + 1); }} />

        {isOneScoreAssignment ? (
          <div
            style={{
              border: "1px solid #cbd5e1",
              borderRadius: "12px",
              padding: "14px",
              background: "#f8fafc",
              display: "grid",
              gap: "10px",
              marginBottom: "16px",
            }}
          >
            <strong>Import completed PE checklist</strong>
            <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
              {sectionId === "all" ? "Choose an individual class section above to import its checklist." : "Choose this section's Excel sheet after entering marks. Marks out of 10 are converted and saved directly to this assignment's gradebook."}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <input
                type="file"
                accept=".xlsx"
                onChange={(event) => setChecklistFile(event.target.files?.[0] || null)}
              />
              <ActionButton onClick={importChecklistMarks} disabled={checklistImporting || sectionId === "all"}>
                {checklistImporting ? "Importing..." : "Import Checklist Marks"}
              </ActionButton>
            </div>
            {checklistImportMessage ? <div style={{ fontWeight: 700 }}>{checklistImportMessage}</div> : null}
          </div>
        ) : null}

        <div
          style={{
            border: "1px solid #d7dce5",
            borderRadius: "10px",
            padding: "10px 12px",
            background: "#ffffff",
            marginBottom: "16px",
            lineHeight: 1.5,
          }}
        >
          <strong>Keyboard shortcuts:</strong> Press <strong>1–6</strong> to set all KDU scores.
          Press <strong>K</strong>, <strong>D</strong>, or <strong>U</strong>, then <strong>1–6</strong>,
          to set only KNOW, DO, or UNDERSTAND. Decimal scores still work in the input boxes.
          {shortcutBucket ? (
            <div style={{ marginTop: "6px", fontWeight: 800 }}>
              Shortcut ready: {shortcutBucket}. Press 1–6.
            </div>
          ) : null}
        </div>

        {showQuickDemo ? (
          <div style={quickDemoOverlayStyle}>
            <div style={quickDemoModalStyle}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "start",
                  gap: "12px",
                  marginBottom: "12px",
                }}
              >
                <div>
                  <h2 style={{ marginTop: 0, marginBottom: "6px" }}>
                    Quick Demo: Speed Grading
                  </h2>
                  <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
                    Built-in help works without YouTube or VPN. Later this can become a local video or animated clip.
                  </div>
                </div>

                <ActionButton quiet onClick={() => setShowQuickDemo(false)}>
                  Close
                </ActionButton>
              </div>

              <div style={{ display: "grid", gap: "12px", lineHeight: 1.55 }}>
                <div style={quickDemoStepStyle}>
                  <strong>1. Fast score:</strong> Press <strong>1–6</strong> to set DO, KNOW, and UNDERSTAND together.
                </div>

                <div style={quickDemoStepStyle}>
                  <strong>2. Score one competency:</strong> Press <strong>K</strong>, <strong>D</strong>, or <strong>U</strong>, then press <strong>1–6</strong>.
                </div>

                <div style={quickDemoStepStyle}>
                  <strong>3. Use the rubric:</strong> Click any <strong>Set KNOW / DO / UNDERSTAND</strong> button inside the saved 6-level rubric.
                </div>

                <div style={quickDemoStepStyle}>
                  <strong>4. Use decimals:</strong> Click inside a score box and type scores like <strong>4.3</strong> or <strong>5.6</strong>.
                </div>

                <div style={quickDemoStepStyle}>
                  <strong>5. Move quickly:</strong> Use <strong>Save & Next Student</strong>, or use keyboard shortcuts to save and advance.
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <StatusBanner
          assignment={assignment}
          filteredRows={filteredRows}
          selectedRow={selectedRow}
          searchText={searchText}
        />

        <div style={gradeSummaryPanelStyle}>
          <div>
            <div style={gradeSummaryTitleStyle}>Class Grade Snapshot</div>
            <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
              Live summary from saved KDU scores for this assignment.
            </div>
          </div>

          <div style={gradeSummaryCardsGridStyle}>
            <div style={gradeSummaryCardStyle}>
              <div style={gradeSummaryLabelStyle}>Class Average</div>
              <div style={gradeSummaryValueStyle}>
                {gradedSummary.averagePercent === null
                  ? "—"
                  : `${gradedSummary.averagePercent.toFixed(1)}%`}
              </div>
            </div>

            <div style={gradeSummaryCardStyle}>
              <div style={gradeSummaryLabelStyle}>Scored</div>
              <div style={gradeSummaryValueStyle}>
                {gradedSummary.gradedCount} / {gradedSummary.totalCount}
              </div>
            </div>

            {Object.entries(gradedSummary.distribution).map(([label, count]) => (
              <div key={label} style={gradeSummaryCardStyle}>
                <div style={gradeSummaryLabelStyle}>{label}</div>
                <div style={gradeSummaryValueStyle}>{count}</div>
              </div>
            ))}
          </div>

          <div style={gradeInsightGridStyle}>
            <div style={gradeInsightBoxStyle}>
              <div style={gradeInsightTitleStyle}>Top Performing</div>
              {gradedSummary.topStudents.length === 0 ? (
                <div style={{ color: "#4b5563" }}>No scored students yet.</div>
              ) : (
                <div style={{ display: "grid", gap: "8px" }}>
                  {gradedSummary.topStudents.map((student) => (
                    <div key={student.name} style={gradeInsightRowStyle}>
                      <strong>{student.name}</strong>
                      <span>
                        {student.percent.toFixed(1)}% ({student.label})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={gradeInsightBoxStyle}>
              <div style={gradeInsightTitleStyle}>Needs Support</div>
              {gradedSummary.needsSupport.length === 0 ? (
                <div style={{ color: "#4b5563" }}>No scored students yet.</div>
              ) : (
                <div style={{ display: "grid", gap: "8px" }}>
                  {gradedSummary.needsSupport.map((student) => (
                    <div key={student.name} style={gradeInsightRowStyle}>
                      <strong>{student.name}</strong>
                      <span>
                        {student.percent.toFixed(1)}% ({student.label})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div style={{ marginBottom: "16px" }}>
          <input
            placeholder="Search student..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{
              padding: "12px",
              width: "100%",
              maxWidth: "375px",
              borderRadius: "10px",
              border: "1px solid #ccc",
              boxSizing: "border-box",
              font: "inherit",
              background: "#ffffff",
            }}
          />
        </div>

        {filteredRows.length === 0 ? (
          <div
            style={{
              border: "1px solid #d7dce5",
              borderRadius: "10px",
              padding: "16px",
              background: "#ffffff",
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: "10px" }}>
              No students to display.
            </div>
            <ActionButton quiet onClick={() => backToAssignmentsPage()}>
              ← Back to Assignments
            </ActionButton>
          </div>
        ) : (
          <div className="speed-grader-workspace">
            <aside className="speed-grader-roster" aria-label="Student selection">
              <div
                style={{
                  border: "1px solid #d7dce5",
                  borderRadius: "12px",
                  padding: "12px",
                  background: "#f8fafc",
                  marginBottom: "12px",
                  fontWeight: 800,
                }}
              >
                KDU Scores Saved: {gradedSummary.gradedCount} /{" "}
                {gradedSummary.totalCount}
              </div>

              <div ref={studentListRef} className="speed-grader-student-list striped-list" role="region" aria-label="Scrollable student names" tabIndex={0}>
              {filteredRows.map((row) => {
                const isSelected =
                  selectedRow?.student_email === row.student_email;
                const savedSummary = getSavedKduSummary(row);

                return (
                  <button
                    key={row.student_email}
                    aria-current={isSelected ? "true" : undefined}
                    type="button"
                    onClick={() => setSelectedRow(row)}
                    style={{
                      display: "block",
                      width: "100%",
                      textAlign: "left",
                      padding: "16px",
                      borderRadius: "0",
                      border: "1px solid #cbd5e1",
                      marginBottom: "10px",
                      cursor: "pointer",
                      font: "inherit",
                      fontWeight: isSelected ? 700 : 500,
                      background: isSelected ? "#eef2f7" : "#ffffff",
                    }}
                  >
                    <div style={{ marginBottom: "6px", fontWeight: 800 }}>
                      {row.student_name}
                    </div>
                    {row.section_title ? <div style={{ marginBottom: "6px" }}>{row.section_title}</div> : null}

                    <div style={{ fontSize: "0.95rem", marginBottom: "6px" }}>
                      Status: {row.submission_status || "None"}
                    </div>

                    <div
                      style={{
                        fontSize: "0.95rem",
                        fontWeight: 800,
                        lineHeight: 1.4,
                      }}
                    >
                      KDU: {savedSummary.label}
                    </div>

                    {savedSummary.isGraded ? (
                      <div
                        style={{
                          fontSize: "0.88rem",
                          color: "#4b5563",
                          marginTop: "4px",
                        }}
                      >
                        Saved score: {savedSummary.scoreOutOfSix.toFixed(2)} / 6
                      </div>
                    ) : null}
                  </button>
                );
              })}
              </div>
            </aside>

            <div ref={studentWorkRef} className="speed-grader-details" role="region" aria-label="Assignment and grading" tabIndex={0}>
              {!selectedRow ? (
                <div
                  style={{
                    border: "1px solid #d7dce5",
                    borderRadius: "10px",
                    padding: "16px",
                    background: "#ffffff",
                  }}
                >
                  Select a student.
                </div>
              ) : (
                <>
                  <div
                    style={{
                      border: "1px solid #d7dce5",
                      borderRadius: "14px",
                      padding: "16px",
                      background: "#ffffff",
                      marginBottom: "16px",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "14px",
                        color: "#6b7280",
                        fontWeight: 800,
                        marginBottom: "6px",
                      }}
                    >
                      Assignment
                    </div>

                    <div
                      style={{
                        fontSize: "26px",
                        fontWeight: 900,
                        color: "#111827",
                        lineHeight: 1.2,
                      }}
                    >
                      {assignment?.title || assignment?.name || `Assignment ${assignmentId}`}
                    </div>

                    <div
                      style={{
                        marginTop: "10px",
                        display: "flex",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={contextPillStyle}>
                        Class ID: {assignment?.class_id || assignment?.course_id || "—"}
                      </span>

                      <span style={contextPillStyle}>
                        Student {rows.findIndex((row) => row.student_email === selectedRow.student_email) + 1} of {rows.length}
                      </span>

                      <span style={contextPillStyle}>
                        Submission: {selectedRow.submission_status || "None"}
                      </span>

                      <span style={contextPillStyle}>
                        Files: {studentAttachments.length}
                      </span>

                      <span style={contextPillStyle}>
                        {isTeacherRubric ? (assignment?.scoring_method === "teacher_rubric_single_score" ? "Teacher Rubric → Single Score" : "Teacher Designed Rubric") : isOneScoreAssignment ? "Single Score KDU" : "KDU Rubric"}
                      </span>
                    </div>

                    <div
                      style={{
                        marginTop: "10px",
                        color: "#4b5563",
                        fontSize: "14px",
                      }}
                    >
                      {assignment?.category_name || assignment?.subcategory_name
                        ? `${assignment?.category_name || "Assessment"}${assignment?.subcategory_name ? ` • ${assignment.subcategory_name}` : ""}`
                        : "Speed Grader"}
                    </div>
                  </div>

                  <div style={speedGraderToolbarStyle}>
                    <ActionButton
                      quiet
                      onClick={goToPreviousStudent}
                      disabled={getSelectedStudentIndex() <= 0}
                    >
                      ← Previous Student
                    </ActionButton>

                    <div style={speedGraderToolbarCenterStyle}>
                      <div style={speedGraderToolbarLabelStyle}>
                        Student {getSelectedStudentIndex() + 1} of {filteredRows.length}
                      </div>
                      <div style={speedGraderToolbarNameStyle}>
                        {selectedRow.student_name}{sectionId === "all" && selectedRow.section_title ? ` — ${selectedRow.section_title}` : ""}
                      </div>
                    </div>

                    <div style={speedGraderToolbarButtonGroupStyle}>
                      <ActionButton
                        quiet
                        onClick={goToNextUngradedStudent}
                        disabled={getUngradedCount() === 0}
                      >
                        Next Ungraded ({getUngradedCount()})
                      </ActionButton>

                      <ActionButton
                        quiet
                        onClick={goToNextStudent}
                        disabled={
                          getSelectedStudentIndex() === -1 ||
                          getSelectedStudentIndex() >= filteredRows.length - 1
                        }
                      >
                        Next Student →
                      </ActionButton>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      flexWrap: "wrap",
                      marginBottom: "16px",
                    }}
                  >
                    <h2
                      style={{
                        marginTop: 0,
                        marginBottom: 0,
                        fontSize: "3rem",
                        fontWeight: 800,
                      }}
                    >
                      {selectedRow.student_name}{sectionId === "all" && selectedRow.section_title ? ` — ${selectedRow.section_title}` : ""}
                    </h2>

                    {kduSaveMessage ? (
                      <div
                        style={{
                          border: "2px solid #111",
                          borderRadius: "999px",
                          padding: "8px 14px",
                          fontWeight: 900,
                          background: "#ffffff",
                        }}
                      >
                        {kduSaveMessage}
                      </div>
                    ) : null}
                  </div>

                  <div style={{ marginBottom: "14px", fontSize: "1rem" }}>
                    <strong>Submission:</strong>{" "}
                    {selectedRow.submission_status || "None"}
                  </div>

                  {String(selectedRow.submission_status || "").toLowerCase() === "declined" || declinedOverrideRequired ? (
                    <div style={declinedSpeedGraderOverrideStyle}>
                      <strong>The latest resubmission was declined.</strong>
                      <div style={{ marginTop: 4 }}>
                        You can still grade the existing work without approving that resubmission.
                      </div>
                      <ActionButton
                        onClick={saveDeclinedExistingWork}
                        disabled={savingKduScores || (isOneScoreAssignment && overallScore === "")}
                      >
                        {savingKduScores ? "Saving..." : "Override declined resubmission and save this mark"}
                      </ActionButton>
                    </div>
                  ) : null}

                    <LateSubmissionApproval workAfterActions key={`${assignmentId}:${selectedRow.student_email}:${approvalRevision}`} assignmentId={assignmentId} studentEmail={selectedRow.student_email} onApproved={async () => { await reloadAfterRawMarkSave(selectedRow.student_email); await loadStudentAttachments(selectedRow.student_email); }} />

                  <div style={graderLayout === "side-by-side" ? sideBySideGraderStyle : undefined}>
                    {graderLayout === "side-by-side" ? (
                      <SubmissionPreviewPanel
                        assignment={assignment}
                        selectedRow={selectedRow}
                        studentAttachments={studentAttachments}
                        studentAttachmentsLoading={studentAttachmentsLoading}
                        studentAttachmentsMessage={studentAttachmentsMessage}
                        onRefresh={() => loadStudentAttachments(selectedRow.student_email)}
                      />
                    ) : null}
                    <div style={{ minWidth: 0 }}>
                  {graderLayout === "detailed" ? <div style={teacherAttachmentViewerStyle}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "start",
                        gap: "12px",
                        flexWrap: "wrap",
                        marginBottom: "10px",
                      }}
                    >
                      <div>
                        <h3 style={{ marginTop: 0, marginBottom: "4px" }}>
                          Student Uploaded Files
                        </h3>
                        <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
                          Files submitted by {selectedRow.student_name}{sectionId === "all" && selectedRow.section_title ? ` — ${selectedRow.section_title}` : ""} for this assignment.
                        </div>
                      </div>

                      <ActionButton
                        quiet
                        onClick={() => loadStudentAttachments(selectedRow.student_email)}
                        disabled={studentAttachmentsLoading}
                      >
                        {studentAttachmentsLoading ? "Refreshing..." : "Refresh Files"}
                      </ActionButton>
                    </div>

                    {studentAttachmentsLoading ? (
                      <div style={{ fontWeight: 800 }}>
                        Loading uploaded files...
                      </div>
                    ) : null}

                    {!studentAttachmentsLoading && studentAttachmentsMessage ? (
                      <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
                        {studentAttachmentsMessage}
                      </div>
                    ) : null}

                    {!studentAttachmentsLoading && studentAttachments.length > 0 ? (
                      <div style={{ display: "grid", gap: "10px" }}>
                        {studentAttachments.map((file, index) => {
                          const fileName =
                            file.original_name ||
                            file.file_name ||
                            file.filename ||
                            file.stored_name ||
                            `Uploaded file ${index + 1}`;
                          const filePath = file.file_path || file.url || "";
                          const href = filePath.startsWith("http")
                            ? filePath
                            : filePath
                              ? `${API_BASE}${filePath}`
                              : "";
                          const mimeType = String(file.mime_type || "").toLowerCase();
                          const isPdfFile = mimeType === "application/pdf" || fileName.toLowerCase().endsWith(".pdf");
                          const isAudioFile = mimeType.startsWith("audio/");
                          const isVideoFile = mimeType.startsWith("video/");
                          const sizeText = formatAttachmentSize(file.size_bytes || file.size || 0);
                          const uploadedAt = file.created_at
                            ? new Date(file.created_at).toLocaleString()
                            : "";

                          return (
                            <div key={file.id || `${fileName}-${index}`} style={teacherAttachmentFileRowStyle}>
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 900, marginBottom: "4px", overflowWrap: "anywhere" }}>
                                  {fileName}
                                </div>
                                <div style={{ color: "#4b5563", lineHeight: 1.45 }}>
                                  {file.mime_type || "File"}
                                  {sizeText ? ` · ${sizeText}` : ""}
                                  {uploadedAt ? ` · Uploaded ${uploadedAt}` : ""}
                                </div>
                              </div>

                              <div style={teacherAttachmentActionWrapStyle}>
                                {isPdfFile && file.id ? <PdfMarkup attachmentId={file.id} fileName={fileName}/> : null}
                                {href && isAudioFile ? (
                                  <audio
                                    controls
                                    preload="metadata"
                                    src={href}
                                    style={{ width: "min(100%, 420px)" }}
                                  >
                                    Your browser does not support audio playback.
                                  </audio>
                                ) : null}

                                {href && isVideoFile ? (
                                  <video
                                    controls
                                    preload="metadata"
                                    src={href}
                                    style={{
                                      width: "min(100%, 560px)",
                                      maxHeight: "360px",
                                      borderRadius: "10px",
                                      background: "#000000",
                                    }}
                                  >
                                    Your browser does not support video playback.
                                  </video>
                                ) : null}

                                {href ? (
                                  <a
                                    href={href}
                                    target="_blank"
                                    rel="noreferrer"
                                    style={teacherAttachmentLinkStyle}
                                  >
                                    Open File
                                  </a>
                                ) : (
                                  <span style={{ color: "#4b5563", fontWeight: 800 }}>
                                    No file link
                                  </span>
                                )}

                                <button
                                  type="button"
                                  onClick={() => deleteStudentAttachment(file)}
                                  disabled={String(deletingAttachmentId) === String(file.id)}
                                  style={teacherAttachmentDeleteButtonStyle}
                                >
                                  {String(deletingAttachmentId) === String(file.id) ? "Deleting..." : "Delete"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div> : null}

                  {graderLayout === "detailed" ? <div
                    style={{
                      marginBottom: "20px",
                      padding: "16px",
                      border: "1px solid #d7dce5",
                      borderRadius: "12px",
                      background: "#ffffff",
                    }}
                  >
                    <h3 style={{ marginTop: 0, marginBottom: "8px" }}>
                      Student Written Response
                    </h3>
                    <WrittenWorkActions assignment={assignment} student={selectedRow} />
                    <div
                      style={{
                        color: selectedRow.content ? "#111827" : "#6b7280",
                        lineHeight: 1.6,
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {selectedRow.content || "No written response was submitted."}
                    </div>
                  </div> : null}


                  <div style={{ marginBottom: "20px", fontSize: "1rem" }}>
                    <strong>Existing Feedback:</strong>
                    <div>{selectedRow.feedback || "No feedback yet."}</div>
                  </div>

                  <div style={teacherFeedbackPanelStyle}>
                    <div>
                      <h3 style={{ margin: "0 0 6px" }}>Teacher Feedback</h3>
                      <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
                        Add a note the student can review—for example, explain that the uploaded document is incomplete or contains no completed work.
                      </div>
                    </div>

                    <textarea
                      value={teacherFeedback}
                      onChange={(event) => {
                        setTeacherFeedback(event.target.value);
                        setFeedbackSaveMessage("");
                      }}
                      maxLength={5000}
                      rows={5}
                      placeholder="Example: The uploaded file appears to be the original document and does not contain completed work. Please finish the assignment and resubmit it."
                      aria-label="Teacher feedback for this student"
                      style={teacherFeedbackTextareaStyle}
                    />

                    <div style={teacherFeedbackActionsStyle}>
                      <ActionButton
                        onClick={() => saveTeacherFeedback()}
                        disabled={savingFeedback}
                      >
                        {savingFeedback ? "Saving Feedback..." : "Save Feedback"}
                      </ActionButton>
                      {!feedbackSaveMessage ? <span style={{ color: "#4b5563", fontWeight: 700 }}>
                        {teacherFeedback.length}/5000 characters
                      </span> : null}
                      <span role="status" aria-atomic="true" style={{ color: "#4b5563", fontWeight: 700 }}>
                        {feedbackSaveMessage}
                      </span>
                    </div>

                    <FeedbackFiles
                      key={`${assignmentId}:${selectedRow.student_email}`}
                      assignmentId={assignmentId}
                      studentEmail={selectedRow.student_email}
                      studentName={selectedRow.student_name}
                      editable
                    />

                    <div style={{ marginTop: "14px", paddingTop: "14px", borderTop: "1px solid #e2e8f0", display: "grid", gap: "10px" }}>
                      <strong>Audio Feedback</strong>
                      <div style={{ color: "#4b5563", lineHeight: 1.45 }}>
                        Record a short message. The student can play it beside this written feedback.
                      </div>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        {!isRecordingFeedback ? (
                          <ActionButton quiet onClick={startAudioFeedbackRecording} disabled={savingFeedbackAudio}>
                            Record Audio
                          </ActionButton>
                        ) : (
                          <ActionButton onClick={stopAudioFeedbackRecording}>Stop Recording</ActionButton>
                        )}
                        {recordedFeedbackAudio ? (
                          <ActionButton onClick={saveAudioFeedback} disabled={savingFeedbackAudio}>
                            {savingFeedbackAudio ? "Saving Audio..." : "Save Audio for Student"}
                          </ActionButton>
                        ) : null}
                      </div>
                      {recordedFeedbackAudioUrl ? <audio controls src={recordedFeedbackAudioUrl} style={{ width: "100%" }} /> : null}
                      {selectedRow.audio_feedback_url ? <audio controls src={`${API_BASE}${selectedRow.audio_feedback_url}`} style={{ width: "100%" }} /> : null}
                      {feedbackAudioMessage ? <div style={{ color: "#4b5563", fontWeight: 700 }}>{feedbackAudioMessage}</div> : null}
                    </div>
                  </div>

                  <div style={{ marginBottom: "14px", fontSize: "1rem" }}>
                    <strong>Existing Score:</strong> {selectedRow.rubric_selection?.excused ? "EX — Excused" : selectedRow.score ?? "—"}
                  </div>

                  <div style={{padding:"16px",border:"1px solid #d7dce5",borderRadius:"12px",marginBottom:"14px"}}>
                    <label style={{fontWeight:800}}><input type="checkbox" checked={excusedDraft} disabled={savingKduScores} onChange={event=>{setExcusedDraft(event.target.checked); if(event.target.checked) setNotSubmittedDraft(false);}} /> Excused — exclude this assignment from the student's grade</label>
                    <p>No score or assignment weight is included when saved as excused. Student work is retained.</p>
                    {excusedDraft ? <ActionButton onClick={()=>saveKduScores({excused:true})} disabled={savingKduScores}>{savingKduScores ? "Saving..." : "Save Excused"}</ActionButton> : selectedRow.rubric_selection?.excused ? <p>Enter and save a mark below to replace the saved excuse.</p> : null}
                    {excusedDraft && kduSaveMessage ? <p role="status">{kduSaveMessage}</p> : null}
                  </div>
                  <section style={{marginBottom:16}}>
                    <label><input type="checkbox" checked={notSubmittedDraft} disabled={savingKduScores} onChange={event => {setNotSubmittedDraft(event.target.checked); if(event.target.checked) setExcusedDraft(false);}} /> Not submitted</label>
                    <p>Record missing work separately from its mark. A zero counts in the grade and appears beside “Work not submitted” in the IE report. Student files are retained.</p>
                    {notSubmittedDraft && <ActionButton disabled={savingKduScores} onClick={()=>saveKduScores({overallScore:0,pointsEarned:0,directPercentage:true})}>Save Not submitted with zero</ActionButton>}
                    {notSubmittedDraft && kduSaveMessage && <p role="status">{kduSaveMessage}</p>}
                  </section>
                  {!excusedDraft && <>
                  {!isOneScoreAssignment && !isTeacherRubric ? (
                    <>
                      <RawMarkEntryPanel
                        assignmentId={assignmentId}
                        selectedRow={selectedRow}
                        sectionScoreRows={sectionScoreRows}
                        onReload={reloadAfterRawMarkSave}
                      />

                      {sectionScoresLoading ? (
                        <div style={{ marginBottom: "18px", fontWeight: 800 }}>
                          Loading raw mark sections...
                        </div>
                      ) : null}

                      {sectionScoresMessage ? (
                        <div style={{ marginBottom: "18px", color: "#4b5563" }}>
                          {sectionScoresMessage}
                        </div>
                      ) : null}
                    </>
                  ) : null}

                  {isTeacherRubric ? (
                    <div style={{ padding: "18px", border: "1px solid #d7dce5", borderRadius: "14px", marginBottom: "18px" }}>
                      <h3>Teacher Designed Rubric — {teacherRubric?.title || "Assignment Rubric"}</h3>
                      {teacherRubricLoading ? <p>Loading saved teacher rubric...</p> : teacherRubricError ? <p role="alert">{teacherRubricError}</p> : (
                        <>
                          {selectedRow?.rubric_selection?.teacherRubric && selectedRow.rubric_selection.teacherRubric.revision !== teacherRubric?.updated_at ?
                            <p role="status">The rubric has changed since this student's saved grade. Their saved grade is retained until you score and save the current rubric.</p> : null}
                          {teacherCalculation.error ? <p role="alert">{teacherCalculation.error}</p> : null}
                          {teacherCalculation.complete && selectedRow?.rubric_selection?.teacherRubric && selectedRow.rubric_selection.teacherRubric.scoringVersion !== 'numbered_level_labels' && Math.abs(Number(selectedRow.rubric_selection.overallScore) - teacherCalculation.percent) > 0.01 && <p role="status">Saved grade: {Number(selectedRow.rubric_selection.overallScore).toFixed(2)}%. The printed level numbers calculate to {teacherCalculation.percent.toFixed(2)}%. Review the selections and save to update this older grade. Saved marks have not been changed automatically.</p>}
                          {(teacherRubric?.criteria_json || []).map(criterion => (
                            <fieldset key={criterion.id} disabled={savingKduScores} style={{ marginBottom: "14px", border: "1px solid #d7dce5", borderRadius: "10px" }}>
                              <legend>{criterion.name} — {criterion.weight}% — {assignment?.scoring_method === "teacher_rubric_single_score" ? "Single Score" : criterion.competency_bucket || "KDU not mapped"}</legend>
                              <div className="rubric-criterion-row"><div className="rubric-levels">
                                {Array.from({ length: teacherRubric.level_count }, (_, i) => i + 1).map(level => (
                                  <button key={level} type="button" aria-pressed={Number(teacherSelections[criterion.id]) === level}
                                    onClick={() => { setTeacherSelections(current => ({ ...current, [criterion.id]: level })); setKduSaveMessage("Unsaved rubric selections."); }}
                                    style={{ padding: "12px", maxWidth: "220px", borderRadius: "8px", border: "1px solid #94a3b8", background: Number(teacherSelections[criterion.id]) === level ? "#dbeafe" : "white" }}>
                                    <strong>{criterion.level_labels?.[level - 1] || `Level ${level}`}</strong><div>{criterion.descriptors?.[`level_${level}`] || ""}</div>
                                  </button>
                                ))}
                              </div><RubricContribution result={teacherCalculation.criterionResults?.find(item => item.id === String(criterion.id))} levelCount={teacherRubric.level_count} /></div>
                            </fieldset>
                          ))}
                          <p className="rubric-total" aria-live="polite"><strong>Overall:</strong> {teacherCalculation.complete ? `${teacherCalculation.percent.toFixed(2)}%` : teacherCalculation.partialPercent !== undefined ? `${teacherCalculation.partialPercent.toFixed(2)}% from ${teacherCalculation.selectedCount} of ${teacherCalculation.criterionCount} criteria selected. Select every criterion to save.` : "Select a level for every criterion"}</p>
                          {assignment?.scoring_method !== "teacher_rubric_single_score" && teacherCalculation.unmappedWeight > 0 && <p role="status">The overall grade can be saved without KDU mappings. Map every criterion to DO, KNOW or UNDERSTAND in Edit Assignment to enable the KDU breakdown. Currently {teacherCalculation.unmappedWeight}% of the rubric is unmapped.</p>}
                          {assignment?.scoring_method !== "teacher_rubric_single_score" && teacherCalculation.buckets ? ["DO", "KNOW", "UNDERSTAND"].map(bucket => {
                            const value = teacherCalculation.buckets[bucket];
                            return <p key={bucket}><strong>{bucket} ({value.weight}% weight):</strong> {value.percent === null ? (value.weight ? "—" : "Not assessed") : `${value.percent.toFixed(2)}% · ${value.level.toFixed(2)} / 6 · ${value.contribution.toFixed(2)} percentage points overall`}</p>;
                          }) : null}
                          <p>Each criterion contributes its selected level ÷ {teacherRubric?.level_count || 6} × its weight.{assignment?.scoring_method === "teacher_rubric_single_score" ? " The total is saved as one assignment score." : " KDU scores average the mapped criteria using their weights."}</p>
                          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                            <ActionButton onClick={() => saveKduScores()} disabled={savingKduScores || !teacherCalculation.complete}>Save Rubric Scores</ActionButton>
                            <ActionButton quiet onClick={() => gradingQueryParams.get("studentWorkCourse") ? saveAndNextUngradedAssignment() : saveKduScores({}, null, { advanceToNextStudent: true })} disabled={advancingAssignment || savingKduScores || savingFeedback || !teacherCalculation.complete}>{gradingQueryParams.get("studentWorkCourse") ? "Save & Next Ungraded Assignment" : "Save & Next Student"}</ActionButton>
                            <ActionButton quiet onClick={() => { setTeacherSelections({}); setKduSaveMessage("Selections cleared locally. The saved grade remains until you save a completed rubric."); }} disabled={savingKduScores}>Clear Selections</ActionButton>
                          </div>
                        </>
                      )}
                      {kduSaveMessage ? <p role="status">{kduSaveMessage}</p> : null}
                    </div>
                  ) : (
                  <div
                    style={{
                      border: "1px solid #d7dce5",
                      borderRadius: "14px",
                      padding: "18px",
                      background: "#f8fafc",
                      marginBottom: "18px",
                    }}
                  >
                    <h3 style={{ marginTop: 0, marginBottom: "8px" }}>
                      KDU Competency Rubric
                    </h3>

                    <div
                      style={{
                        fontSize: "0.95rem",
                        lineHeight: 1.5,
                        color: "#4b5563",
                        marginBottom: "16px",
                      }}
                    >
                      {rubricLoading
                        ? "Loading teacher-built rubric criteria..."
                        : rubric
                          ? "Scores save to this student and use the teacher-built rubric criteria below."
                          : "No teacher-built rubric was found yet. You can still score here, or go back to Edit Assignment and build the KDU rubric."}
                    </div>

                    <div
                      style={{
                        border: "1px solid #cbd5e1",
                        borderRadius: "12px",
                        padding: "14px",
                        background: "#ffffff",
                        marginBottom: "16px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "12px",
                          flexWrap: "wrap",
                          marginBottom: "10px",
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 800 }}>
                            Saved Full 6-Level Rubric
                          </div>
                          <div style={{ color: "#4b5563", lineHeight: 1.4 }}>
                            {fullRubricTitle || "Use this as the provincial-style descriptor guide while scoring 1–6."}
                          </div>
                        </div>

                        <ActionButton
                          quiet
                          onClick={() => setShowFullRubric((current) => !current)}
                          disabled={fullRubricRows.length === 0}
                        >
                          {showFullRubric ? "Hide Rubric" : "View Rubric"}
                        </ActionButton>
                      </div>

                      {fullRubricLoading ? (
                        <div>Loading saved full rubric...</div>
                      ) : null}

                      {!fullRubricLoading && fullRubricRows.length === 0 ? (
                        <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
                          No saved full 6-level rubric is attached yet. Go back to Edit Assignment,
                          generate the full rubric, and click Save Full Rubric.
                        </div>
                      ) : null}

                      {showFullRubric && fullRubricRows.length > 0 ? (
                        <div style={{ display: "grid", gap: "12px" }}>
                          {fullRubricRows.map((row) => (
                            <div key={row.level} style={fullRubricLevelCardStyle}>
                              <div style={{ fontWeight: 900, fontSize: "1.1rem" }}>
                                Level {row.level}
                              </div>

                              <div style={fullRubricDescriptorGridStyle}>
                                <div
                                  style={{
                                    ...fullRubricDescriptorBoxStyle,
                                    border: String(knowScore) === String(row.level) ? "2px solid #111" : fullRubricDescriptorBoxStyle.border,
                                    background:
                                      saveToastTarget &&
                                      saveToastTarget.bucket === "KNOW" &&
                                      String(saveToastTarget.level) === String(row.level)
                                        ? "#f3f4f6"
                                        : fullRubricDescriptorBoxStyle.background,
                                    position: "relative",
                                  }}
                                >
                                  {saveToastTarget &&
                                  saveToastTarget.bucket === "KNOW" &&
                                  String(saveToastTarget.level) === String(row.level) ? (
                                    <div style={floatingSaveToastStyle}>
                                      {saveToastTarget.status}
                                    </div>
                                  ) : null}
                                  <div style={{ fontWeight: 800, marginBottom: "6px" }}>
                                    KNOW
                                  </div>
                                  <div style={{ lineHeight: 1.45, marginBottom: "10px" }}>
                                    {row.know || ""}
                                  </div>
                                  <ActionButton
                                    quiet
                                    onClick={() => {
                                      const nextScore = String(row.level);
                                      setKnowScore(nextScore);
                                      setKduSaveMessage(`KNOW set to Level ${row.level}. Saving...`);
                                      saveKduScores({ knowScore: nextScore }, { bucket: "KNOW", level: row.level });
                                    }}
                                  >
                                    Set KNOW to {row.level}
                                  </ActionButton>
                                </div>

                                <div
                                  style={{
                                    ...fullRubricDescriptorBoxStyle,
                                    border: String(doScore) === String(row.level) ? "2px solid #111" : fullRubricDescriptorBoxStyle.border,
                                    background:
                                      saveToastTarget &&
                                      saveToastTarget.bucket === "DO" &&
                                      String(saveToastTarget.level) === String(row.level)
                                        ? "#f3f4f6"
                                        : fullRubricDescriptorBoxStyle.background,
                                    position: "relative",
                                  }}
                                >
                                  {saveToastTarget &&
                                  saveToastTarget.bucket === "DO" &&
                                  String(saveToastTarget.level) === String(row.level) ? (
                                    <div style={floatingSaveToastStyle}>
                                      {saveToastTarget.status}
                                    </div>
                                  ) : null}
                                  <div style={{ fontWeight: 800, marginBottom: "6px" }}>
                                    DO
                                  </div>
                                  <div style={{ lineHeight: 1.45, marginBottom: "10px" }}>
                                    {row.do || ""}
                                  </div>
                                  <ActionButton
                                    quiet
                                    onClick={() => {
                                      const nextScore = String(row.level);
                                      setDoScore(nextScore);
                                      setKduSaveMessage(`DO set to Level ${row.level}. Saving...`);
                                      saveKduScores({ doScore: nextScore }, { bucket: "DO", level: row.level });
                                    }}
                                  >
                                    Set DO to {row.level}
                                  </ActionButton>
                                </div>

                                <div
                                  style={{
                                    ...fullRubricDescriptorBoxStyle,
                                    border: String(understandScore) === String(row.level) ? "2px solid #111" : fullRubricDescriptorBoxStyle.border,
                                    background:
                                      saveToastTarget &&
                                      saveToastTarget.bucket === "UNDERSTAND" &&
                                      String(saveToastTarget.level) === String(row.level)
                                        ? "#f3f4f6"
                                        : fullRubricDescriptorBoxStyle.background,
                                    position: "relative",
                                  }}
                                >
                                  {saveToastTarget &&
                                  saveToastTarget.bucket === "UNDERSTAND" &&
                                  String(saveToastTarget.level) === String(row.level) ? (
                                    <div style={floatingSaveToastStyle}>
                                      {saveToastTarget.status}
                                    </div>
                                  ) : null}
                                  <div style={{ fontWeight: 800, marginBottom: "6px" }}>
                                    UNDERSTAND
                                  </div>
                                  <div style={{ lineHeight: 1.45, marginBottom: "10px" }}>
                                    {row.understand || ""}
                                  </div>
                                  <ActionButton
                                    quiet
                                    onClick={() => {
                                      const nextScore = String(row.level);
                                      setUnderstandScore(nextScore);
                                      setKduSaveMessage(`UNDERSTAND set to Level ${row.level}. Saving...`);
                                      saveKduScores({ understandScore: nextScore }, { bucket: "UNDERSTAND", level: row.level });
                                    }}
                                  >
                                    Set UNDERSTAND to {row.level}
                                  </ActionButton>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    {isOneScoreAssignment ? (
                      <div
                        style={{
                          border: "1px solid #cbd5e1",
                          borderRadius: "12px",
                          padding: "14px",
                          background: "#ffffff",
                          display: "grid",
                          gap: "12px",
                          marginBottom: "16px",
                        }}
                      >
                        <div style={{ fontWeight: 900 }}>{assignment?.submission_required === false ? "Teacher entered mark" : "One Score → KDU Split"}</div>
                        <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
                          {assignment?.submission_required === false ? 'Enter a score out of the assignment total or a percentage. Save to publish the mark and feedback to the student and gradebook. No student upload is needed.' : <>Enter one overall percentage score. SUPER LMS will save it using this assignment's configured evidence split:
                          KNOW {Number(assignment?.single_score_know_percent ?? 25)}%,
                          DO {Number(assignment?.single_score_do_percent ?? 50)}%,
                          UNDERSTAND {Number(assignment?.single_score_understand_percent ?? 25)}%.</>}
                        </div>

                        <div style={{ display: "flex", alignItems: "end", gap: "10px", flexWrap: "wrap" }}>
                          <label style={{ display: "grid", gap: "6px", maxWidth: "180px" }}>
                            <span style={{ fontWeight: 800 }}>Score Earned</span>
                            <input
                              type="number"
                              min="0"
                              max={Number(assignment?.points_possible || 100)}
                              step="0.01"
                              value={pointsEarned}
                              onChange={(event) => {
                                const value = event.target.value;
                                setPointsEarned(value);
                                const total = Number(assignment?.points_possible || 100);
                                const percent = value === "" || !total ? "" : String(Number(((Number(value) / total) * 100).toFixed(4)));
                                setOverallScore(percent);
                                const converted = convertOverallPercentToSixPointScore(percent);
                                if (converted !== "") {
                                  setDoScore(converted);
                                  setKnowScore(converted);
                                  setUnderstandScore(converted);
                                }
                              }}
                              style={inputStyle}
                              placeholder="Example: 14"
                            />
                          </label>
                          <div style={{ paddingBottom: "11px", fontWeight: 900 }}>out of</div>
                          <div style={{ padding: "10px 12px", minWidth: "90px", border: "1px solid #cbd5e1", borderRadius: "10px", background: "#f8fafc", fontWeight: 900 }}>
                            {Number(assignment?.points_possible || 100)}
                          </div>
                        </div>
                        <label style={{display: 'grid', gap: 6, maxWidth: 220}}><strong>Or enter a percentage</strong>
                          <input aria-label="Percentage mark" type="number" min="0" max="100" step="0.01" value={overallScore} style={inputStyle} onChange={e => {
                            const value=e.target.value; setOverallScore(value);
                            setPointsEarned(value === '' ? '' : String(Number(value) / 100 * Number(assignment?.points_possible || 100)));
                            const level=convertOverallPercentToSixPointScore(value);setDoScore(level);setKnowScore(level);setUnderstandScore(level);
                          }}/></label>
                        <div style={{ color: "#4b5563", fontWeight: 700 }}>
                          Calculated percentage: {overallScore === "" ? "—" : `${Number(overallScore).toFixed(2)}%`}
                        </div>

                        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                          <ActionButton
                            onClick={() => {
                              const convertedScore = convertOverallPercentToSixPointScore(overallScore);
                              saveKduScores({
                                doScore: convertedScore,
                                knowScore: convertedScore,
                                understandScore: convertedScore,
                                overallScore,
                              });
                            }}
                            disabled={advancingAssignment || savingFeedback || savingKduScores || overallScore === "" || Number(pointsEarned) < 0 || Number(pointsEarned) > Number(assignment?.points_possible || 100)}
                          >
                            {savingKduScores ? "Saving One Score..." : "Save One Score"}
                          </ActionButton>
                          <ActionButton
                            quiet
                            onClick={() => {
                              if (gradingQueryParams.get("studentWorkCourse")) return saveAndNextUngradedAssignment();
                              const convertedScore = convertOverallPercentToSixPointScore(overallScore);
                              saveKduScores({
                                doScore: convertedScore,
                                knowScore: convertedScore,
                                understandScore: convertedScore,
                                overallScore,
                              }, null, { advanceToNextStudent: true });
                            }}
                            disabled={advancingAssignment || savingFeedback || savingKduScores || overallScore === "" || Number(pointsEarned) < 0 || Number(pointsEarned) > Number(assignment?.points_possible || 100)}
                          >
                            {advancingAssignment || savingKduScores || savingFeedback ? "Saving..." : gradingQueryParams.get("studentWorkCourse") ? "Save & Next Ungraded Assignment" : "Save & Next Student"}
                          </ActionButton>
                        </div>
                      </div>
                    ) : null}

                    <div
                      style={{
                        display: "grid",
                        gap: "12px",
                        marginBottom: "16px",
                      }}
                    >
                      <KduScoreInput
                        label="DO / Content Learning Standards"
                        weight={50}
                        value={doScore}
                        onChange={setDoScore}
                        helper={doCriterionText}
                      />

                      <KduScoreInput
                        label="KNOW / Curricular Competencies"
                        weight={25}
                        value={knowScore}
                        onChange={setKnowScore}
                        helper={knowCriterionText}
                      />

                      <KduScoreInput
                        label="UNDERSTAND / Core Competencies"
                        weight={25}
                        value={understandScore}
                        onChange={setUnderstandScore}
                        helper={understandCriterionText}
                      />
                    </div>

                    <div
                      style={{
                        border: "1px solid #cbd5e1",
                        borderRadius: "12px",
                        padding: "14px",
                        background: "#ffffff",
                        display: "grid",
                        gap: "8px",
                      }}
                    >
                      <div>
                        <strong>Weighted KDU Score:</strong>{" "}
                        {kduFinalScore === null
                          ? "—"
                          : `${kduFinalScore.toFixed(2)} / 6`}
                      </div>

                      <div>
                        <strong>Percentage Equivalent:</strong>{" "}
                        {kduPercent === null
                          ? "—"
                          : `${kduPercent.toFixed(1)}%`}
                      </div>

                      <div>
                        <strong>Proficiency:</strong> {proficiencyLabel}
                      </div>

                      <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
                        Formula: DO × 50%, KNOW × 25%, UNDERSTAND × 25%.
                      </div>

                      <div style={{ marginTop: "8px" }}>
                        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                          <ActionButton onClick={() => saveKduScores()} disabled={savingKduScores}>
                            {savingKduScores ? "Saving KDU Scores..." : "Save KDU Scores"}
                          </ActionButton>

                          <ActionButton
                            quiet
                            onClick={() => gradingQueryParams.get("studentWorkCourse") ? saveAndNextUngradedAssignment() : saveKduScores({}, null, { advanceToNextStudent: true })}
                            disabled={advancingAssignment || savingFeedback || savingKduScores}
                          >
                            {advancingAssignment || savingKduScores || savingFeedback ? "Saving..." : gradingQueryParams.get("studentWorkCourse") ? "Save & Next Ungraded Assignment" : "Save & Next Student"}
                          </ActionButton>
                        </div>
                      </div>

                      {kduSaveMessage ? (
                        <div style={{ color: "#4b5563", lineHeight: 1.5 }}>
                          {kduSaveMessage}
                        </div>
                      ) : null}

                      {kduLastSavedAt ? (
                        <div style={kduTimestampStyle}>
                          Last KDU save: {kduLastSavedAt}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  )}

                  </>}
                  <ActionButton quiet onClick={() => backToAssignmentsPage()}>
                    ← Back to Assignments
                  </ActionButton>
                    </div>


                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </section>
    </div>

    <FloatingTeacherCoach
      subtitle="Speed Grading Coach"
      recommendationTitle={speedGradingCoachRecommendation.title}
      recommendationReason={speedGradingCoachRecommendation.reason}
      recommendationAction={speedGradingCoachRecommendation.action}
      actionButtonLabel={speedGradingCoachRecommendation.buttonLabel}
      onAction={speedGradingCoachRecommendation.buttonAction}
    >
      <div style={{ fontWeight: 900, marginBottom: "6px" }}>Grading workflow</div>
      <div style={{ color: "#111827", lineHeight: 1.55 }}>
        <div>□ Select a student</div>
        <div>□ Enter raw marks when sections are available</div>
        <div>□ Review KNOW, DO, and UNDERSTAND evidence</div>
        <div>□ Save before moving to the next student</div>
        <div>□ Open Gradebook after grading</div>
      </div>
    </FloatingTeacherCoach>
    </>
  );
}


function formatAttachmentSize(sizeBytes) {
  const size = Number(sizeBytes || 0);

  if (!Number.isFinite(size) || size <= 0) {
    return "";
  }

  if (size < 1024) {
    return `${size} B`;
  }

  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function SubmissionPreviewPanel({
  assignment,
  selectedRow,
  studentAttachments,
  studentAttachmentsLoading,
  studentAttachmentsMessage,
  onRefresh,
}) {
  const [activeFileIndex, setActiveFileIndex] = useState(0);

  useEffect(() => {
    setActiveFileIndex(0);
  }, [
    selectedRow?.student_email,
    studentAttachments.map((file) => file.id || file.file_path || file.original_name).join("|"),
  ]);

  const activeFile = studentAttachments[activeFileIndex] || null;
  const activeFileName = activeFile
    ? activeFile.original_name || activeFile.file_name || activeFile.filename || activeFile.stored_name || `Uploaded file ${activeFileIndex + 1}`
    : "";
  const activeFilePath = activeFile?.file_path || activeFile?.url || "";
  const activeFileHref = activeFilePath.startsWith("http")
    ? activeFilePath
    : activeFilePath
      ? `${API_BASE}${activeFilePath}`
      : "";
  const activeMimeType = String(activeFile?.mime_type || "").toLowerCase();
  const activeExtension = activeFileName.split(".").pop()?.toLowerCase() || "";
  const isPdf = activeMimeType === "application/pdf" || activeExtension === "pdf";
  const isDocx = activeMimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || activeExtension === "docx";
  const isOdt = activeMimeType === "application/vnd.oasis.opendocument.text" || activeExtension === "odt";
  const isSlideDeck = [
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.oasis.opendocument.presentation",
  ].includes(activeMimeType) || ["pptx", "odp"].includes(activeExtension);
  const isLegacyPowerPoint = activeMimeType === "application/vnd.ms-powerpoint" || activeExtension === "ppt";
  const isSpreadsheet = [
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.oasis.opendocument.spreadsheet",
  ].includes(activeMimeType) || ["xls", "xlsx", "ods"].includes(activeExtension);
  const isImage = activeMimeType.startsWith("image/");
  const isAudio = activeMimeType.startsWith("audio/");
  const isVideo = activeMimeType.startsWith("video/");
  const canFrameText = activeMimeType.startsWith("text/") || ["txt", "html", "htm"].includes(activeExtension);
  const canPreview = isPdf || isDocx || isOdt || isSlideDeck || isSpreadsheet || isImage || isAudio || isVideo || canFrameText;

  return (
    <aside style={submissionPreviewPanelStyle}>
      <div style={submissionPreviewHeaderStyle}>
        <div>
          <div style={{ fontSize: "0.85rem", color: "#4b5563", fontWeight: 900 }}>
            SIDE-BY-SIDE VIEW
          </div>
          <h2 style={{ margin: "4px 0 0" }}>Student Submission Preview</h2>
        </div>
        <ActionButton quiet onClick={onRefresh} disabled={studentAttachmentsLoading}>
          {studentAttachmentsLoading ? "Refreshing..." : "Refresh"}
        </ActionButton>
      </div>

      <section style={submissionPreviewSectionStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: "10px" }}>
          <h3 style={{ margin: 0 }}>Uploaded Work</h3>
          {studentAttachments.length > 1 ? (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <ActionButton quiet onClick={() => setActiveFileIndex((current) => Math.max(0, current - 1))} disabled={activeFileIndex === 0}>
                ← Previous File
              </ActionButton>
              <strong>{activeFileIndex + 1} of {studentAttachments.length}</strong>
              <ActionButton quiet onClick={() => setActiveFileIndex((current) => Math.min(studentAttachments.length - 1, current + 1))} disabled={activeFileIndex >= studentAttachments.length - 1}>
                Next File →
              </ActionButton>
            </div>
          ) : null}
        </div>
        {studentAttachmentsLoading ? <div>Loading uploaded files...</div> : null}
        {!studentAttachmentsLoading && studentAttachmentsMessage ? (
          <div style={{ color: "#4b5563" }}>{studentAttachmentsMessage}</div>
        ) : null}
        {!studentAttachmentsLoading && studentAttachments.length > 0 ? (
          <div key={activeFile?.id || activeFileHref} style={submissionFileCardStyle}>
            {studentAttachments.length > 1 ? (
              <div style={{ display: "flex", gap: "8px", overflowX: "auto", paddingBottom: "4px" }}>
                {studentAttachments.map((file, index) => {
                  const name = file.original_name || file.file_name || file.filename || file.stored_name || `File ${index + 1}`;
                  return (
                    <button
                      key={file.id || `${name}-${index}`}
                      type="button"
                      onClick={() => setActiveFileIndex(index)}
                      style={index === activeFileIndex ? activeFileTabStyle : fileTabStyle}
                    >
                      {index + 1}. {name}
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div style={{ fontWeight: 900, overflowWrap: "anywhere" }}>{activeFileName}</div>
            <div style={{ color: "#4b5563", fontSize: "0.9rem" }}>
              {activeFile?.mime_type || "File"}
              {formatAttachmentSize(activeFile?.size_bytes || activeFile?.size)
                ? ` · ${formatAttachmentSize(activeFile?.size_bytes || activeFile?.size)}`
                : ""}
            </div>

            <div aria-label="File actions" style={{display:"flex",gap:"8px",flexWrap:"wrap",alignItems:"center",margin:"10px 0"}}>
              {isPdf && activeFile?.id ? <PdfMarkup key={activeFile.id} attachmentId={activeFile.id} fileName={activeFileName}/> : null}
              {activeFileHref ? <a href={activeFileHref} target="_blank" rel="noreferrer" style={teacherAttachmentLinkStyle}>Open in New Window</a> : <span style={{color:"#4b5563",fontWeight:800}}>No file link</span>}
            </div>
            {activeFileHref && isPdf ? <iframe src={activeFileHref} title={`Preview ${activeFileName}`} style={submissionDocumentFrameStyle} /> : null}
            {activeFileHref && isDocx ? <DocxPreview href={activeFileHref} fileName={activeFileName} /> : null}
            {activeFileHref && isOdt ? <OdtPreview href={activeFileHref} fileName={activeFileName} /> : null}
            {activeFileHref && isSlideDeck ? <SlideDeckPreview href={activeFileHref} fileName={activeFileName} extension={activeExtension} /> : null}
            {activeFileHref && isSpreadsheet ? <SpreadsheetPreview href={activeFileHref} fileName={activeFileName} /> : null}
            {activeFileHref && canFrameText ? <iframe src={activeFileHref} title={`Preview ${activeFileName}`} style={submissionDocumentFrameStyle} /> : null}
            {activeFileHref && isImage ? <img src={activeFileHref} alt={activeFileName} style={submissionImageStyle} /> : null}
            {activeFileHref && isAudio ? <audio controls preload="metadata" src={activeFileHref} style={{ width: "100%" }} /> : null}
            {activeFileHref && isVideo ? <video controls preload="metadata" src={activeFileHref} style={submissionVideoStyle} /> : null}

            {activeFileHref && isLegacyPowerPoint ? (
              <div style={docxPreviewMessageStyle}>
                <strong>This is an older PowerPoint (.ppt) file.</strong>
                <div>Save it as .pptx to preview the slides here. The original file can still be opened or downloaded.</div>
              </div>
            ) : null}

            {activeFileHref && !canPreview && !isLegacyPowerPoint ? (
              <div style={{ padding: "28px 18px", border: "1px dashed #94a3b8", borderRadius: "12px", background: "#f8fafc", textAlign: "center", lineHeight: 1.6 }}>
                <strong>Preview is not available for this file type.</strong>
                <div style={{ color: "#4b5563" }}>Open the file in a new window to review or download it.</div>
              </div>
            ) : null}


          </div>
        ) : null}
      </section>
      <section style={submissionPreviewSectionStyle}>
        <h3 style={{ margin: "0 0 8px" }}>Assignment Instructions</h3>
        <FormattedText
          value={assignment?.description || assignment?.instructions}
          fallback="No assignment instructions were provided."
          style={submissionTextStyle}
        />
      </section>

      <section style={submissionPreviewSectionStyle}>
        <h3 style={{ margin: "0 0 8px" }}>Written Response</h3>
        <WrittenWorkActions assignment={assignment} student={selectedRow} />
        <div style={submissionTextStyle}>
          {selectedRow?.content || "No written response was submitted."}
        </div>
      </section>

    </aside>
  );
}

function sanitizeDocxHtml(sourceHtml) {
  if (typeof window === "undefined" || typeof window.DOMParser === "undefined") return "";

  const allowedTags = new Set([
    "A", "B", "BLOCKQUOTE", "BR", "EM", "H1", "H2", "H3", "H4", "H5", "H6",
    "HR", "I", "IMG", "LI", "OL", "P", "PRE", "S", "STRONG", "SUB", "SUP",
    "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "U", "UL",
  ]);
  const documentNode = new window.DOMParser().parseFromString(`<div>${String(sourceHtml || "")}</div>`, "text/html");
  const root = documentNode.body.firstElementChild;

  Array.from(root.querySelectorAll("*")).reverse().forEach((element) => {
    if (!allowedTags.has(element.tagName)) {
      element.replaceWith(...Array.from(element.childNodes));
      return;
    }

    const href = element.tagName === "A" ? String(element.getAttribute("href") || "") : "";
    const src = element.tagName === "IMG" ? String(element.getAttribute("src") || "") : "";
    const colspan = ["TD", "TH"].includes(element.tagName) ? element.getAttribute("colspan") : "";
    const rowspan = ["TD", "TH"].includes(element.tagName) ? element.getAttribute("rowspan") : "";
    Array.from(element.attributes).forEach((attribute) => element.removeAttribute(attribute.name));

    if (element.tagName === "A" && /^(https?:|mailto:)/i.test(href)) {
      element.setAttribute("href", href);
      element.setAttribute("target", "_blank");
      element.setAttribute("rel", "noreferrer");
    }
    if (element.tagName === "IMG" && /^data:image\/(?:png|gif|jpe?g|webp);base64,/i.test(src)) {
      element.setAttribute("src", src);
      element.setAttribute("alt", "Embedded document image");
    }
    if (colspan && /^\d+$/.test(colspan)) element.setAttribute("colspan", colspan);
    if (rowspan && /^\d+$/.test(rowspan)) element.setAttribute("rowspan", rowspan);
  });

  return root.innerHTML;
}

function DocxPreview({ href, fileName }) {
  const [previewHtml, setPreviewHtml] = useState("");
  const [previewStatus, setPreviewStatus] = useState("loading");
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setPreviewHtml("");
    setPreviewStatus("loading");
    setPreviewError("");

    fetch(href, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const serverMessage = await response.text().catch(() => "");
          throw new Error(
            serverMessage ||
            (response.status === 410
              ? "This older upload is no longer available. Please ask the student to upload it again."
              : "The Word document could not be downloaded for preview.")
          );
        }
        const arrayBuffer = await response.arrayBuffer();
        if (arrayBuffer.byteLength === 0) {
          throw new Error("This uploaded file is empty. Please ask the student to upload the original document again.");
        }
        return arrayBuffer;
      })
      .then(async (arrayBuffer) => {
        const mammothModule = await import("mammoth");
        const mammoth = mammothModule.default || mammothModule;
        return mammoth.convertToHtml({ arrayBuffer });
      })
      .then((result) => {
        if (controller.signal.aborted) return;
        const safeHtml = sanitizeDocxHtml(result.value);
        if (!safeHtml.trim()) throw new Error("This Word document does not contain previewable content.");
        setPreviewHtml(safeHtml);
        setPreviewStatus("ready");
      })
      .catch((error) => {
        if (error?.name === "AbortError") return;
        setPreviewError(error.message || "The Word document could not be previewed.");
        setPreviewStatus("error");
      });

    return () => controller.abort();
  }, [href]);

  if (previewStatus === "loading") {
    return <div style={docxPreviewMessageStyle}>Preparing Word document preview...</div>;
  }

  if (previewStatus === "error") {
    return (
      <div style={docxPreviewMessageStyle}>
        <strong>Word preview unavailable.</strong>
        <div>{previewError}</div>
      </div>
    );
  }

  return (
    <div
      aria-label={`Preview ${fileName}`}
      style={docxPreviewStyle}
      dangerouslySetInnerHTML={{ __html: previewHtml }}
    />
  );
}

function escapePreviewHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function odtNodeToHtml(node) {
  if (node.nodeType === window.Node.TEXT_NODE) return escapePreviewHtml(node.nodeValue);
  if (node.nodeType !== window.Node.ELEMENT_NODE) return "";

  const children = Array.from(node.childNodes).map(odtNodeToHtml).join("");
  const localName = String(node.localName || node.nodeName || "").toLowerCase();

  if (localName === "h") {
    const requestedLevel = Number(node.getAttribute("text:outline-level") || node.getAttribute("outline-level") || 2);
    const level = Math.min(6, Math.max(1, Number.isFinite(requestedLevel) ? requestedLevel : 2));
    return `<h${level}>${children}</h${level}>`;
  }
  if (localName === "p") return `<p>${children || "&nbsp;"}</p>`;
  if (localName === "span") return `<span>${children}</span>`;
  if (localName === "list") return `<ul>${children}</ul>`;
  if (localName === "list-item") return `<li>${children}</li>`;
  if (localName === "table") return `<table>${children}</table>`;
  if (localName === "table-header-rows") return `<thead>${children}</thead>`;
  if (localName === "table-row") return `<tr>${children}</tr>`;
  if (localName === "table-cell" || localName === "covered-table-cell") return `<td>${children}</td>`;
  if (localName === "line-break") return "<br>";
  if (localName === "tab") return "&emsp;";
  if (localName === "s") {
    const spaces = Math.min(20, Math.max(1, Number(node.getAttribute("text:c") || node.getAttribute("c") || 1)));
    return "&nbsp;".repeat(spaces);
  }
  if (localName === "a") {
    const href = String(node.getAttribute("xlink:href") || node.getAttribute("href") || "");
    return /^(https?:|mailto:)/i.test(href)
      ? `<a href="${escapePreviewHtml(href)}">${children}</a>`
      : children;
  }

  return children;
}

function convertOdtXmlToHtml(xmlText) {
  if (typeof window === "undefined" || typeof window.DOMParser === "undefined") return "";
  const xmlDocument = new window.DOMParser().parseFromString(String(xmlText || ""), "application/xml");
  if (xmlDocument.querySelector("parsererror")) throw new Error("The ODT document content is not readable.");
  const officeText = Array.from(xmlDocument.getElementsByTagName("*")).find(
    (element) => String(element.localName || "").toLowerCase() === "text"
  );
  if (!officeText) throw new Error("This ODT file does not contain a readable text document.");
  return sanitizeDocxHtml(Array.from(officeText.childNodes).map(odtNodeToHtml).join(""));
}

function OdtPreview({ href, fileName }) {
  const [previewHtml, setPreviewHtml] = useState("");
  const [previewStatus, setPreviewStatus] = useState("loading");
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setPreviewHtml("");
    setPreviewStatus("loading");
    setPreviewError("");

    fetch(href, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const serverMessage = await response.text().catch(() => "");
          throw new Error(serverMessage || "The ODT document could not be downloaded for preview.");
        }
        const arrayBuffer = await response.arrayBuffer();
        if (arrayBuffer.byteLength === 0) throw new Error("This uploaded ODT file is empty.");
        return arrayBuffer;
      })
      .then(async (arrayBuffer) => {
        const jszipModule = await import("jszip");
        const JSZip = jszipModule.default || jszipModule;
        const archive = await JSZip.loadAsync(arrayBuffer);
        const contentFile = archive.file("content.xml");
        if (!contentFile) throw new Error("This ODT file does not contain readable document content.");
        return contentFile.async("text");
      })
      .then((xmlText) => {
        if (controller.signal.aborted) return;
        const safeHtml = convertOdtXmlToHtml(xmlText);
        if (!safeHtml.trim()) throw new Error("This ODT document does not contain previewable text.");
        setPreviewHtml(safeHtml);
        setPreviewStatus("ready");
      })
      .catch((error) => {
        if (error?.name === "AbortError") return;
        setPreviewError(error.message || "The ODT document could not be previewed.");
        setPreviewStatus("error");
      });

    return () => controller.abort();
  }, [href]);

  if (previewStatus === "loading") {
    return <div style={docxPreviewMessageStyle}>Preparing ODT document preview...</div>;
  }

  if (previewStatus === "error") {
    return (
      <div style={docxPreviewMessageStyle}>
        <strong>ODT preview unavailable.</strong>
        <div>{previewError}</div>
      </div>
    );
  }

  return (
    <div
      aria-label={`Preview ${fileName}`}
      style={docxPreviewStyle}
      dangerouslySetInnerHTML={{ __html: previewHtml }}
    />
  );
}

const SLIDE_PREVIEW_LIMIT = 100;

function presentationImageMimeType(path) {
  const extension = String(path || "").split(".").pop()?.toLowerCase();
  return ({
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
  })[extension] || "";
}

async function zipImageDataUrl(archive, path) {
  const normalizedPath = String(path || "").replace(/^\.\.\//, "ppt/").replace(/^\.\//, "");
  const mimeType = presentationImageMimeType(normalizedPath);
  const file = mimeType ? archive.file(normalizedPath) : null;
  if (!file) return "";
  return `data:${mimeType};base64,${await file.async("base64")}`;
}

function parsePresentationXml(xmlText, errorMessage) {
  const documentNode = new window.DOMParser().parseFromString(String(xmlText || ""), "application/xml");
  if (documentNode.querySelector("parsererror")) throw new Error(errorMessage);
  return documentNode;
}

function presentationParagraphs(root) {
  return Array.from(root.getElementsByTagName("*") || [])
    .filter((element) => ["p", "h"].includes(String(element.localName || "").toLowerCase()))
    .map((element) => String(element.textContent || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

async function readPptxSlides(archive) {
  const slidePaths = Object.keys(archive.files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
    .sort((left, right) => Number(left.match(/\d+/)?.[0]) - Number(right.match(/\d+/)?.[0]))
    .slice(0, SLIDE_PREVIEW_LIMIT);

  return Promise.all(slidePaths.map(async (slidePath, index) => {
    const slideXml = await archive.file(slidePath).async("text");
    const slideDocument = parsePresentationXml(slideXml, `Slide ${index + 1} could not be read.`);
    const paragraphs = presentationParagraphs(slideDocument);
    const relationshipPath = slidePath.replace("ppt/slides/", "ppt/slides/_rels/") + ".rels";
    const relationshipFile = archive.file(relationshipPath);
    let imagePaths = [];

    if (relationshipFile) {
      const relationshipXml = await relationshipFile.async("text");
      const relationshipDocument = parsePresentationXml(relationshipXml, `Slide ${index + 1} media could not be read.`);
      imagePaths = Array.from(relationshipDocument.getElementsByTagName("*") || [])
        .filter((element) => String(element.localName || "").toLowerCase() === "relationship")
        .filter((element) => /\/image$/i.test(String(element.getAttribute("Type") || "")))
        .map((element) => String(element.getAttribute("Target") || ""));
    }

    const images = (await Promise.all(imagePaths.map((path) => zipImageDataUrl(archive, path)))).filter(Boolean);
    return { number: index + 1, paragraphs, images };
  }));
}

async function readOdpSlides(archive) {
  const contentFile = archive.file("content.xml");
  if (!contentFile) throw new Error("This ODP file does not contain readable slide content.");
  const contentXml = await contentFile.async("text");
  const documentNode = parsePresentationXml(contentXml, "The ODP slide content could not be read.");
  const pages = Array.from(documentNode.getElementsByTagName("*") || [])
    .filter((element) => String(element.localName || "").toLowerCase() === "page")
    .slice(0, SLIDE_PREVIEW_LIMIT);

  return Promise.all(pages.map(async (page, index) => {
    const paragraphs = presentationParagraphs(page);
    const imagePaths = Array.from(page.getElementsByTagName("*") || [])
      .filter((element) => String(element.localName || "").toLowerCase() === "image")
      .map((element) => String(element.getAttribute("xlink:href") || element.getAttribute("href") || ""));
    const images = (await Promise.all(imagePaths.map((path) => zipImageDataUrl(archive, path)))).filter(Boolean);
    return { number: index + 1, paragraphs, images };
  }));
}

function SlideDeckPreview({ href, fileName, extension }) {
  const [slides, setSlides] = useState([]);
  const [previewStatus, setPreviewStatus] = useState("loading");
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setSlides([]);
    setPreviewStatus("loading");
    setPreviewError("");

    fetch(href, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const serverMessage = await response.text().catch(() => "");
          throw new Error(serverMessage || "The slide deck could not be downloaded for preview.");
        }
        const arrayBuffer = await response.arrayBuffer();
        if (arrayBuffer.byteLength === 0) throw new Error("This uploaded slide deck is empty.");
        return arrayBuffer;
      })
      .then(async (arrayBuffer) => {
        const jszipModule = await import("jszip");
        const JSZip = jszipModule.default || jszipModule;
        const archive = await JSZip.loadAsync(arrayBuffer);
        return extension === "odp" ? readOdpSlides(archive) : readPptxSlides(archive);
      })
      .then((nextSlides) => {
        if (controller.signal.aborted) return;
        if (!nextSlides.length) throw new Error("This presentation does not contain previewable slides.");
        setSlides(nextSlides);
        setPreviewStatus("ready");
      })
      .catch((error) => {
        if (error?.name === "AbortError") return;
        setPreviewError(error.message || "The slide deck could not be previewed.");
        setPreviewStatus("error");
      });

    return () => controller.abort();
  }, [extension, href]);

  if (previewStatus === "loading") {
    return <div style={docxPreviewMessageStyle}>Preparing slide deck preview...</div>;
  }

  if (previewStatus === "error") {
    return (
      <div style={docxPreviewMessageStyle}>
        <strong>Slide deck preview unavailable.</strong>
        <div>{previewError}</div>
      </div>
    );
  }

  return (
    <div aria-label={`Preview ${fileName}`} style={slideDeckPreviewStyle}>
      <div style={slideDeckSummaryStyle}>
        {slides.length} slide{slides.length === 1 ? "" : "s"} · Static preview (animations and transitions are not shown)
      </div>
      <div style={slideDeckGridStyle}>
        {slides.map((slide) => (
          <article key={slide.number} style={slidePreviewCardStyle} aria-label={`Slide ${slide.number}`}>
            <div style={slideNumberStyle}>Slide {slide.number}</div>
            {slide.images.length ? (
              <div style={slideImageGridStyle}>
                {slide.images.map((source, imageIndex) => (
                  <img key={imageIndex} src={source} alt={`Slide ${slide.number} image ${imageIndex + 1}`} style={slidePreviewImageStyle} />
                ))}
              </div>
            ) : null}
            {slide.paragraphs.length ? (
              <div style={slideTextStyle}>
                {slide.paragraphs.map((paragraph, paragraphIndex) => (
                  <div key={paragraphIndex} style={paragraphIndex === 0 ? slideTitleStyle : undefined}>{paragraph}</div>
                ))}
              </div>
            ) : (
              <div style={{ color: "#64748b", fontStyle: "italic" }}>No previewable text on this slide.</div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

const SPREADSHEET_PREVIEW_MAX_ROWS = 500;
const SPREADSHEET_PREVIEW_MAX_COLUMNS = 100;

function spreadsheetColumnLabel(columnIndex) {
  let label = "";
  let value = columnIndex + 1;
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

function SpreadsheetPreview({ href, fileName }) {
  const [workbookSheets, setWorkbookSheets] = useState([]);
  const [activeSheetIndex, setActiveSheetIndex] = useState(0);
  const [previewStatus, setPreviewStatus] = useState("loading");
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setWorkbookSheets([]);
    setActiveSheetIndex(0);
    setPreviewStatus("loading");
    setPreviewError("");

    fetch(href, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const serverMessage = await response.text().catch(() => "");
          throw new Error(serverMessage || "The spreadsheet could not be downloaded for preview.");
        }
        const arrayBuffer = await response.arrayBuffer();
        if (arrayBuffer.byteLength === 0) {
          throw new Error("This uploaded spreadsheet is empty.");
        }
        return arrayBuffer;
      })
      .then(async (arrayBuffer) => {
        const xlsxModule = await import("xlsx");
        const XLSX = xlsxModule.default || xlsxModule;
        const workbook = XLSX.read(arrayBuffer, { type: "array", cellDates: true });
        return workbook.SheetNames.map((name) => {
          const allRows = XLSX.utils.sheet_to_json(workbook.Sheets[name], {
            header: 1,
            defval: "",
            raw: false,
            dateNF: "yyyy-mm-dd",
          });
          const totalRows = allRows.length;
          const totalColumns = allRows.reduce((largest, row) => Math.max(largest, row.length), 0);
          const rows = allRows
            .slice(0, SPREADSHEET_PREVIEW_MAX_ROWS)
            .map((row) => row.slice(0, SPREADSHEET_PREVIEW_MAX_COLUMNS));
          return { name, rows, totalRows, totalColumns };
        });
      })
      .then((sheets) => {
        if (controller.signal.aborted) return;
        if (!sheets.length) throw new Error("This workbook does not contain any worksheets.");
        setWorkbookSheets(sheets);
        setPreviewStatus("ready");
      })
      .catch((error) => {
        if (error?.name === "AbortError") return;
        setPreviewError(error.message || "The spreadsheet could not be previewed.");
        setPreviewStatus("error");
      });

    return () => controller.abort();
  }, [href]);

  if (previewStatus === "loading") {
    return <div style={docxPreviewMessageStyle}>Preparing spreadsheet preview...</div>;
  }

  if (previewStatus === "error") {
    return (
      <div style={docxPreviewMessageStyle}>
        <strong>Spreadsheet preview unavailable.</strong>
        <div>{previewError}</div>
      </div>
    );
  }

  const activeSheet = workbookSheets[activeSheetIndex] || workbookSheets[0];
  const visibleColumnCount = Math.min(
    SPREADSHEET_PREVIEW_MAX_COLUMNS,
    Math.max(1, activeSheet.rows.reduce((largest, row) => Math.max(largest, row.length), 0))
  );
  const wasLimited = activeSheet.totalRows > SPREADSHEET_PREVIEW_MAX_ROWS
    || activeSheet.totalColumns > SPREADSHEET_PREVIEW_MAX_COLUMNS;

  return (
    <div aria-label={`Preview ${fileName}`} style={spreadsheetPreviewStyle}>
      <div style={spreadsheetSheetTabsStyle} role="tablist" aria-label="Workbook worksheets">
        {workbookSheets.map((sheet, index) => (
          <button
            key={`${sheet.name}-${index}`}
            type="button"
            role="tab"
            aria-selected={index === activeSheetIndex}
            onClick={() => setActiveSheetIndex(index)}
            style={index === activeSheetIndex ? activeSpreadsheetTabStyle : spreadsheetTabStyle}
          >
            {sheet.name}
          </button>
        ))}
      </div>
      <div style={spreadsheetTableViewportStyle}>
        {activeSheet.rows.length ? (
          <table style={spreadsheetTableStyle}>
            <thead>
              <tr>
                <th aria-label="Row number" style={spreadsheetCornerCellStyle} />
                {Array.from({ length: visibleColumnCount }, (_, columnIndex) => (
                  <th key={columnIndex} scope="col" style={spreadsheetColumnHeaderStyle}>
                    {spreadsheetColumnLabel(columnIndex)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeSheet.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  <th scope="row" style={spreadsheetRowNumberStyle}>{rowIndex + 1}</th>
                  {Array.from({ length: visibleColumnCount }, (_, columnIndex) => (
                    <td key={columnIndex} style={spreadsheetCellStyle}>
                      {String(row[columnIndex] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div style={docxPreviewMessageStyle}>This worksheet is empty.</div>
        )}
      </div>
      {wasLimited ? (
        <div style={spreadsheetLimitNoticeStyle}>
          Previewing the first {Math.min(activeSheet.totalRows, SPREADSHEET_PREVIEW_MAX_ROWS)} rows and {Math.min(activeSheet.totalColumns, SPREADSHEET_PREVIEW_MAX_COLUMNS)} columns. Open the original file to review the remainder.
        </div>
      ) : null}
    </div>
  );
}

const fileTabStyle = {
  border: "1px solid #cbd5e1",
  borderRadius: "8px",
  padding: "7px 10px",
  background: "#ffffff",
  color: "#334155",
  fontWeight: 800,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

const activeFileTabStyle = {
  ...fileTabStyle,
  borderColor: "#2563eb",
  background: "#eff6ff",
  color: "#1d4ed8",
};

const docxPreviewMessageStyle = {
  padding: "28px 18px",
  border: "1px solid #cbd5e1",
  borderRadius: "10px",
  background: "#ffffff",
  textAlign: "center",
  lineHeight: 1.6,
};

const docxPreviewStyle = {
  minHeight: "420px",
  maxHeight: "min(58vh, 680px)",
  overflow: "auto",
  padding: "28px",
  border: "1px solid #cbd5e1",
  borderRadius: "10px",
  background: "#ffffff",
  color: "#111827",
  lineHeight: 1.55,
};

const spreadsheetPreviewStyle = {
  border: "1px solid #cbd5e1",
  borderRadius: "10px",
  background: "#ffffff",
  overflow: "hidden",
};

const slideDeckPreviewStyle = {
  border: "1px solid #cbd5e1",
  borderRadius: "10px",
  background: "#e2e8f0",
  overflow: "hidden",
};

const slideDeckSummaryStyle = {
  padding: "10px 12px",
  borderBottom: "1px solid #cbd5e1",
  background: "#f8fafc",
  color: "#475569",
  fontWeight: 800,
};

const slideDeckGridStyle = {
  display: "grid",
  gap: "16px",
  maxHeight: "min(64vh, 760px)",
  overflow: "auto",
  padding: "16px",
};

const slidePreviewCardStyle = {
  aspectRatio: "16 / 9",
  minHeight: "300px",
  position: "relative",
  display: "grid",
  alignContent: "center",
  gap: "14px",
  padding: "34px 38px",
  border: "1px solid #94a3b8",
  borderRadius: "8px",
  background: "#ffffff",
  color: "#111827",
  boxShadow: "0 4px 14px rgba(15, 23, 42, 0.12)",
  overflow: "auto",
};

const slideNumberStyle = {
  position: "absolute",
  right: "12px",
  bottom: "8px",
  color: "#64748b",
  fontSize: "0.8rem",
  fontWeight: 800,
};

const slideImageGridStyle = {
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  gap: "10px",
  flexWrap: "wrap",
  maxHeight: "55%",
};

const slidePreviewImageStyle = {
  maxWidth: "100%",
  maxHeight: "240px",
  objectFit: "contain",
};

const slideTextStyle = {
  display: "grid",
  gap: "8px",
  lineHeight: 1.4,
  whiteSpace: "pre-wrap",
};

const slideTitleStyle = {
  fontSize: "1.35rem",
  fontWeight: 900,
  marginBottom: "4px",
};

const spreadsheetSheetTabsStyle = {
  display: "flex",
  gap: "6px",
  overflowX: "auto",
  padding: "10px",
  borderBottom: "1px solid #cbd5e1",
  background: "#f8fafc",
};

const spreadsheetTabStyle = {
  ...fileTabStyle,
  padding: "6px 10px",
};

const activeSpreadsheetTabStyle = {
  ...spreadsheetTabStyle,
  borderColor: "#2563eb",
  background: "#dbeafe",
  color: "#1d4ed8",
};

const spreadsheetTableViewportStyle = {
  minHeight: "420px",
  maxHeight: "min(58vh, 680px)",
  overflow: "auto",
};

const spreadsheetTableStyle = {
  borderCollapse: "collapse",
  width: "max-content",
  minWidth: "100%",
  fontSize: "0.9rem",
};

const spreadsheetCellStyle = {
  minWidth: "110px",
  maxWidth: "320px",
  padding: "7px 9px",
  borderRight: "1px solid #d7dce5",
  borderBottom: "1px solid #d7dce5",
  background: "#ffffff",
  color: "#111827",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  verticalAlign: "top",
};

const spreadsheetRowNumberStyle = {
  position: "sticky",
  left: 0,
  zIndex: 1,
  width: "48px",
  minWidth: "48px",
  padding: "7px 8px",
  borderRight: "1px solid #94a3b8",
  borderBottom: "1px solid #d7dce5",
  background: "#f1f5f9",
  color: "#475569",
  textAlign: "right",
  fontWeight: 800,
};

const spreadsheetCornerCellStyle = {
  ...spreadsheetRowNumberStyle,
  top: 0,
  zIndex: 3,
  textAlign: "center",
};

const spreadsheetColumnHeaderStyle = {
  position: "sticky",
  top: 0,
  zIndex: 2,
  minWidth: "110px",
  padding: "7px 9px",
  borderRight: "1px solid #94a3b8",
  borderBottom: "1px solid #94a3b8",
  background: "#f1f5f9",
  color: "#475569",
  textAlign: "center",
  fontWeight: 800,
};

const spreadsheetLimitNoticeStyle = {
  padding: "10px 12px",
  borderTop: "1px solid #cbd5e1",
  background: "#fff7ed",
  color: "#9a3412",
  fontWeight: 700,
  lineHeight: 1.45,
};


const inputStyle = {
  width: "100%",
  padding: "10px 12px",
  border: "1px solid #cbd5e1",
  borderRadius: "10px",
  fontSize: "1rem",
  boxSizing: "border-box",
};

const declinedSpeedGraderOverrideStyle = {
  marginBottom: "16px",
  padding: "14px",
  border: "2px solid #c2410c",
  borderRadius: "12px",
  background: "#fff7ed",
  color: "#7c2d12",
  lineHeight: 1.5,
  display: "grid",
  gap: "10px",
};

const teacherFeedbackPanelStyle = {
  border: "2px solid #111827",
  borderRadius: "14px",
  padding: "16px",
  background: "#f8fafc",
  marginBottom: "20px",
  display: "grid",
  gap: "12px",
};

const teacherFeedbackTextareaStyle = {
  ...inputStyle,
  minHeight: "120px",
  resize: "vertical",
  lineHeight: 1.5,
  background: "#ffffff",
};

const teacherFeedbackActionsStyle = {
  display: "flex",
  alignItems: "center",
  gap: "12px",
  flexWrap: "wrap",
};

const layoutButtonStyle = {
  padding: "10px 14px",
  borderRadius: "10px",
  border: "1px solid #cbd5e1",
  background: "#ffffff",
  color: "#111827",
  font: "inherit",
  fontWeight: 800,
  cursor: "pointer",
};

const activeLayoutButtonStyle = {
  ...layoutButtonStyle,
  border: "2px solid #111827",
  background: "#111827",
  color: "#ffffff",
};

const sideBySideGraderStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 440px), 1fr))",
  gap: "20px",
  alignItems: "start",
};

const submissionPreviewPanelStyle = {
  minWidth: 0,
  maxHeight: "calc(100vh - 32px)",
  overflow: "auto",
  position: "sticky",
  top: "16px",
  border: "2px solid #111827",
  borderRadius: "16px",
  padding: "16px",
  background: "#f8fafc",
  display: "grid",
  gap: "14px",
};

const submissionPreviewHeaderStyle = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "start",
  gap: "12px",
  flexWrap: "wrap",
};

const submissionPreviewSectionStyle = {
  border: "1px solid #cbd5e1",
  borderRadius: "12px",
  padding: "14px",
  background: "#ffffff",
};

const submissionTextStyle = {
  color: "#111827",
  lineHeight: 1.6,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

const submissionFileCardStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "12px",
  padding: "12px",
  background: "#f8fafc",
  display: "grid",
  gap: "10px",
};

const submissionDocumentFrameStyle = {
  width: "100%",
  height: "min(58vh, 680px)",
  minHeight: "420px",
  border: "1px solid #cbd5e1",
  borderRadius: "10px",
  background: "#ffffff",
};

const submissionImageStyle = {
  display: "block",
  width: "100%",
  maxHeight: "680px",
  objectFit: "contain",
  borderRadius: "10px",
  background: "#ffffff",
};

const submissionVideoStyle = {
  width: "100%",
  maxHeight: "560px",
  borderRadius: "10px",
  background: "#000000",
};

const contextPillStyle = {
  border: "1px solid #d0d7de",
  borderRadius: "999px",
  padding: "6px 10px",
  background: "#f8fafc",
  color: "#374151",
  fontSize: "13px",
  fontWeight: 800,
}

const teacherAttachmentViewerStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "14px",
  padding: "16px",
  background: "#ffffff",
  marginBottom: "18px",
  display: "grid",
  gap: "10px",
};

const teacherAttachmentFileRowStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "12px",
  padding: "12px",
  background: "#f8fafc",
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: "12px",
  flexWrap: "wrap",
};

const teacherAttachmentActionWrapStyle = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  flexWrap: "wrap",
};

const teacherAttachmentDeleteButtonStyle = {
  border: "1px solid #111",
  borderRadius: "999px",
  padding: "8px 12px",
  background: "#ffffff",
  color: "#111",
  font: "inherit",
  fontWeight: 900,
  cursor: "pointer",
};


const teacherAttachmentLinkStyle = {
  border: "1px solid #111",
  borderRadius: "999px",
  padding: "8px 12px",
  background: "#ffffff",
  color: "#111",
  fontWeight: 900,
  textDecoration: "none",
  display: "inline-block",
};


const fullRubricLevelCardStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "12px",
  padding: "14px",
  background: "#f8fafc",
  display: "grid",
  gap: "10px",
};

const fullRubricDescriptorGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  gap: "10px",
};

const fullRubricDescriptorBoxStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "10px",
  padding: "12px",
  background: "#ffffff",
};


const floatingSaveToastStyle = {
  position: "absolute",
  top: "8px",
  right: "8px",
  border: "2px solid #111",
  borderRadius: "999px",
  padding: "6px 10px",
  background: "#ffffff",
  fontWeight: 900,
  zIndex: 2,
};


const quickDemoOverlayStyle = {
  position: "fixed",
  inset: 0,
  background: "rgba(0, 0, 0, 0.35)",
  zIndex: 20,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "20px",
};

const quickDemoModalStyle = {
  width: "min(720px, 100%)",
  border: "2px solid #111",
  borderRadius: "16px",
  padding: "20px",
  background: "#ffffff",
  boxShadow: "0 20px 60px rgba(0, 0, 0, 0.25)",
};

const quickDemoStepStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "12px",
  padding: "12px",
  background: "#f8fafc",
};


const gradeSummaryPanelStyle = {
  border: "2px solid #111",
  borderRadius: "16px",
  padding: "16px",
  background: "#ffffff",
  marginBottom: "18px",
  display: "grid",
  gap: "14px",
};

const gradeSummaryTitleStyle = {
  fontSize: "1.2rem",
  fontWeight: 900,
  marginBottom: "4px",
};

const gradeSummaryCardsGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
  gap: "10px",
};

const gradeSummaryCardStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "12px",
  padding: "12px",
  background: "#f8fafc",
};

const gradeSummaryLabelStyle = {
  fontSize: "0.9rem",
  color: "#4b5563",
  fontWeight: 800,
  marginBottom: "6px",
};

const gradeSummaryValueStyle = {
  fontSize: "1.6rem",
  fontWeight: 900,
};


const gradeInsightGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
  gap: "12px",
};

const gradeInsightBoxStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "12px",
  padding: "12px",
  background: "#ffffff",
};

const gradeInsightTitleStyle = {
  fontWeight: 900,
  marginBottom: "10px",
};

const gradeInsightRowStyle = {
  display: "flex",
  justifyContent: "space-between",
  gap: "12px",
  flexWrap: "wrap",
  border: "1px solid #d7dce5",
  borderRadius: "10px",
  padding: "10px",
  background: "#f8fafc",
};


const floatingDashboardButtonWrapStyle = {
  position: "fixed",
  left: "14px",
  top: "45%",
  zIndex: 15,
  maxWidth: "190px",
  display: "grid",
  gap: "8px",
};


const speedGraderToolbarStyle = {
  border: "2px solid #111",
  borderRadius: "16px",
  padding: "14px",
  background: "#ffffff",
  marginBottom: "16px",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  flexWrap: "wrap",
};

const speedGraderToolbarCenterStyle = {
  textAlign: "center",
  minWidth: "220px",
  flex: "1 1 260px",
};

const speedGraderToolbarLabelStyle = {
  fontSize: "0.95rem",
  color: "#4b5563",
  fontWeight: 900,
  marginBottom: "4px",
};

const speedGraderToolbarNameStyle = {
  fontSize: "1.4rem",
  fontWeight: 900,
  color: "#111827",
};

const speedGraderToolbarButtonGroupStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: "8px",
  flexWrap: "wrap",
};
const kduTimestampStyle = {
  marginTop: "8px",
  fontSize: "13px",
  fontWeight: 800,
  color: "#444",
  lineHeight: 1.4,
};

function WrittenWorkActions({ assignment, student }) {
  const [error, setError] = useState("");
  function exportWork(action) {
    setError("");
    try { action(assignment, student); } catch (err) { setError(err.message); }
  }
  return <>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
      <ActionButton quiet disabled={!String(student?.content || "").trim()} onClick={() => exportWork(downloadStudentWork)}>Download Written Work (.txt)</ActionButton>
      <ActionButton quiet disabled={!String(student?.content || "").trim()} onClick={() => exportWork(printStudentWork)}>Print / Save as PDF</ActionButton>
    </div>
    {error ? <p role="alert" style={{ color: "#991b1b" }}>{error}</p> : null}
  </>;
}
