import {LateMarkSummary} from "../components/LateMarkSummary.jsx";
import StudentGradeCalculation from "../components/gradebook/StudentGradeCalculation.jsx";
import {readableFile} from "../services/documentReader.js"
import {StudentWhatIfControls, StudentWhatIfScore} from "../components/student/StudentWhatIfGrades.jsx"
import {whatIfGrades} from "../services/whatIfGrades.js"
import { mapStudentReads, needsStudentAttention } from "../services/studentPortalData.js"
import StudentStatusBadge from "../components/student/StudentStatusBadge.jsx"
import StudentAssignmentList, { AssignmentViewToggle } from "../components/student/StudentAssignmentList.jsx"
import FeedbackFiles from "../components/FeedbackFiles.jsx";
import {PdfFeedbackFiles} from "../components/PdfMarkup.jsx";
import StudentAssignmentRubric from '../components/rubrics/StudentAssignmentRubric.jsx';
import SubmissionDecisionMessages from "../components/SubmissionDecisionMessages.jsx"
import ClassResourceWindow from "../components/ClassResourceWindow.jsx"
import ReadAloudAssignment from "../components/ReadAloudAssignment.jsx";
import SavedTeacherRubric from "../components/rubrics/RubricContribution.jsx";
import { displayAssignmentTime, beijingDateTime } from "../services/assignmentTime.js"
import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import API_BASE from "../apiBase"
import authFetch from "../services/authFetch"
import FloatingTeacherCoach from "../components/FloatingTeacherCoach.jsx"
import StudentCourseCard from "../components/student/StudentCourseCard.jsx"
import StudentSummaryCards from "../components/student/StudentSummaryCards.jsx"
import StudentCourseProgressPanel from "../components/student/StudentCourseProgressPanel.jsx"
import StudentMissingWorkPanel from "../components/student/StudentMissingWorkPanel.jsx"
import StudentGoalsGrowthPanel from "../components/student/StudentGoalsGrowthPanel.jsx"
import StudentNextStepsPanel from "../components/student/StudentNextStepsPanel.jsx"
import StudentTeacherAnnouncementsPanel from "../components/student/StudentTeacherAnnouncementsPanel.jsx"
import StudentUpcomingDueDatesPanel from "../components/student/StudentUpcomingDueDatesPanel.jsx"
import { FormattedText } from "../components/RichText.jsx"
import CourseModulesView from "../components/CourseModulesView.jsx"
import { useAuth } from "../AuthContext.jsx"
import useStudentDashboard from "../hooks/dashboard/useStudentDashboard.js"
import { weightedCourseStanding } from "../services/courseStanding.js"

function SectionHeader({ title, subtitle, action }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: "12px",
        flexWrap: "wrap",
        marginBottom: "16px",
      }}
    >
      <div>
        <h2 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800 }}>{title}</h2>
        {subtitle ? (
          <p style={{ margin: "6px 0 0 0", fontSize: "0.95rem", lineHeight: 1.5, color: "#4b5563" }}>
            {subtitle}
          </p>
        ) : null}
      </div>
      {action || null}
    </div>
  )
}

function SummaryCard({ label, value, helper }) {
  return (
    <div style={summaryCardStyle}>
      <div style={summaryLabelStyle}>{label}</div>
      <div style={{ fontSize: "2rem", fontWeight: 800, lineHeight: 1 }}>{value}</div>
      <div style={summaryHelperStyle}>{helper}</div>
    </div>
  )
}

function NoticeBox({ children, type = "info" }) {
  const borderColor = type === "error" ? "#d1a1a1" : "#cfd8e3"
  const background = type === "error" ? "#fff8f8" : "#f8fafc"

  return (
    <div role={type === "error" ? "alert" : undefined} style={{ border: `1px solid ${borderColor}`, borderRadius: "12px", padding: "14px 16px", background, lineHeight: 1.5 }}>
      {children}
    </div>
  )
}

function ActionButton({ children, onClick, type = "button", quiet = false, disabled = false }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} style={buttonStyle(quiet, disabled)}>
      {children}
    </button>
  )
}

function DetailCard({ title, children }) {
  return (
    <div style={detailCardStyle}>
      <div style={{ fontWeight: 800, marginBottom: "10px" }}>{title}</div>
      {children}
    </div>
  )
}

function StudentHelpPanel() {
  const helpItems = [
    {
      title: "See Assignments",
      steps: ["Choose your course.", "Open Current Assignments Due or All Assignments.", "Select Open Assignment to see the directions and due date."],
    },
    {
      title: "Download Assignments and Resources",
      steps: ["Open the assignment, Course Modules, or Class Resources.", "Select Download to Device beside the file.", "Open the downloaded file from your device's Downloads folder."],
    },
    {
      title: "Upload Assignments",
      steps: ["Open the assignment.", "Choose your completed file in the attachment area.", "Upload the file, then save your submission.", "Wait for the Submission successful message before leaving the page."],
    },
    {
      title: "Check Marks",
      steps: ["Choose your course.", "Open Marks to Date.", "Review the score and KDU evidence for each assignment."],
    },
    {
      title: "Review Teacher Feedback",
      steps: ["Open Teacher Feedback.", "Find the assignment you want to review.", "Select View Submission for the full score, feedback, and submitted work."],
    },
    {
      title: "Communicate with Your Teacher",
      steps: ["Review Teacher Announcements and feedback first.", "Use your school's approved email or classroom communication method to contact your teacher.", "Include the course and assignment name so your teacher can help quickly."],
    },
    {
      title: "Replace or Continue a Submission",
      steps: ["Open All Assignments and select Continue Work.", "Update your response or attachment.", "Save again and wait for the success message."],
    },
    {
      title: "Report a Safety Concern",
      steps: ["Open Safe Report from the menu.", "Describe what happened and add evidence if available.", "Submit the report to the school."],
    },
  ]

  return (
    <section className="panel">
      <SectionHeader title="Help" subtitle="Choose a topic for step-by-step instructions." />
      <div style={{ display: "grid", gap: "10px" }}>
        {helpItems.map((item) => (
          <details key={item.title} style={helpItemStyle}>
            <summary style={helpSummaryStyle}>{item.title}</summary>
            <ol style={{ margin: "12px 0 2px 22px", padding: 0, lineHeight: 1.7, color: "#374151" }}>
              {item.steps.map((step) => <li key={step}>{step}</li>)}
            </ol>
          </details>
        ))}
      </div>
    </section>
  )
}

function CourseOverviewCard({ course, isSelected, onSelect, onOpenResources }) {
  return (
    <StudentCourseCard
      course={course}
      isSelected={isSelected}
      onOpen={onSelect}
      onOpenResources={onOpenResources}
    />
  )
}

function AssignmentCard({ assignment, compact = false, footer = null, submissionStatus = "" }) {
  const dueLabel = formatDueDate(assignment?.due_date)
  const status = assignment?.submission_required === false ? "Teacher enters mark" : getAssignmentStatus(assignment?.due_date)

  return (
    <div style={assignmentCardStyle(compact)}>
      <div style={assignmentHeaderStyle}>
        <h3 style={{ margin: 0 }}>{assignment?.title || "Untitled Assignment"}</h3>
        <div style={statusPillStyle}>{status}</div>
      </div>

      {!compact ? (
        <FormattedText value={assignment?.description} fallback="No assignment description available." style={{ margin: 0, color: "#4b5563" }} />
      ) : null}

      <div style={assignmentMetaStyle}>
        <div>
          <strong>Due:</strong> {dueLabel}
        </div>
        {!compact && assignment?.points_possible !== undefined && assignment?.points_possible !== null ? (
          <div>
            <strong>Points:</strong> {assignment.points_possible}
          </div>
        ) : null}
        {!compact && submissionStatus ? (
          <div>
            <strong>Submission:</strong> {submissionStatus}
          </div>
        ) : null}
      </div>

      {footer ? <div style={{ marginTop: compact ? "10px" : "14px" }}>{footer}</div> : null}
    </div>
  )
}

function LessonCard({ lesson }) {
  const files = Array.isArray(lesson?.files) ? lesson.files : []

  return (
    <div style={lessonCardStyle}>
      <h3 style={{ marginTop: 0, marginBottom: "8px" }}>{lesson.title || "Untitled Lesson"}</h3>
      <FormattedText value={lesson.description || lesson.content} fallback="No lesson description available." style={{ margin: 0, color: "#4b5563" }} />
      {files.length > 0 ? (
        <div style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid #d7dce5" }}>
          <div style={{ marginBottom: "8px", fontWeight: 800 }}>Lesson Resources</div>
          <div style={{ display: "grid", gap: "8px" }}>
            {files.map((file) => (
              <div key={file.id || file.file_path || file.original_name} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                <span style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{file.original_name || "Lesson resource"}</span>
                <a href={`${API_BASE}${file.file_path}`} download={file.original_name || true} style={{ padding: "9px 12px", borderRadius: "8px", background: "#111827", color: "white", fontWeight: 800, textDecoration: "none" }}>Download to Device</a>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function ResultCard({ assignment, submissionState, onOpen }) {
  const submission = submissionState?.submission || null
  const submissionStatusLabel = formatSubmissionStatus(submissionState?.submission_status || "not_submitted")

  return (
    <div style={resultCardStyle}>
      <div style={resultHeaderStyle}>
        <h3 style={{ margin: 0 }}>{assignment?.title || "Untitled Assignment"}</h3>
        <ActionButton quiet onClick={onOpen}>
          {assignment?.submission_required === false ? "View Mark" : "View Submission"}
        </ActionButton>
      </div>

      <div style={resultGridStyle}>
        <DetailCard title="Due Date">
          <div>{formatDueDate(assignment?.due_date)}</div>
        </DetailCard>

        <DetailCard title="Submission">
          <StudentStatusBadge status={submissionState?.submission_status || "not_submitted"} label={submissionStatusLabel} />
        </DetailCard>

        <DetailCard title="Score">
          <div>{submission?.score === null || submission?.score === undefined ? "Not graded" : submission.score}</div>
        </DetailCard>

        <DetailCard title="KDU Evidence">
          <div style={{ lineHeight: 1.7 }}>
            KNOW: {submission?.rubric_selection?.KNOW ?? "—"}<br />
            DO: {submission?.rubric_selection?.DO ?? "—"}<br />
            UNDERSTAND: {submission?.rubric_selection?.UNDERSTAND ?? "—"}
          </div>
        </DetailCard>
      </div>

      <SavedTeacherRubric rubric={submission?.rubric_selection?.teacherRubric} overallPercent={submission?.rubric_selection?.overallScore} />
      <DetailCard title="Teacher Feedback">
        <PdfFeedbackFiles assignmentId={assignment?.id}/>
        <FeedbackFiles key={`feedback-${assignment?.id}`} assignmentId={assignment?.id} />
        <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.5, color: "#374151" }}>
          {submission?.feedback || "No feedback yet."}
        </div>
        {submission?.audio_feedback_url ? (
          <audio
            controls
            preload="metadata"
            src={`${API_BASE}${submission.audio_feedback_url}`}
            style={{ width: "100%", marginTop: "12px" }}
          >
            Your browser does not support audio playback.
          </audio>
        ) : null}
      </DetailCard>
    </div>
  )
}

export function SubmissionEditor({
  assignment,
  submissionState,
  submissionLoading,
  submissionSaving,
  submissionSaveMessage,
  submissionErrorText,
  submissionHasUnsavedChanges = false,
  draftText,
  onDraftChange,
  onSave,
  onClose,
  onBackToLearningPaths,
  attachments = [],
  attachmentLoading = false,
  attachmentUploading = false,
  attachmentErrorText = "",
  attachmentSuccessText = "",
  deletingAttachmentId = "",
  onAttachmentFileChange,
  onDeleteAttachment,
  resources = [],
  resourcesLoading = false,
}) {
  const [readAloudMode, setReadAloudMode] = useState(null)
  const [downloadingResourceId, setDownloadingResourceId] = useState("")
  const [resourceDownloadError, setResourceDownloadError] = useState("")
  const submissionStatusLabel = formatSubmissionStatus(submissionState?.submission_status || "not_submitted")
  const existingFeedback = submissionState?.submission?.feedback || ""
  const existingScore = submissionState?.submission?.score
  const attemptSettings=submissionState?.attempt_settings;
  const attemptsLocked=attemptSettings?.can_edit===false;
  const existingContent = submissionState?.submission?.content || ""

  async function downloadAssignmentResource(resource) {
    const resourceUrl = String(resource?.resource_url || "")
    const href = resourceUrl.startsWith("/") ? `${API_BASE}${resourceUrl}` : resourceUrl
    setDownloadingResourceId(String(resource.id))
    setResourceDownloadError("")
    try {
      const response = await authFetch(href)
      if (!response.ok) throw new Error("This file is unavailable. Ask your teacher to upload it again.")
      const blob = await response.blob()
      if (!blob.size) throw new Error("The downloaded file is empty. Ask your teacher to upload it again.")
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = objectUrl
      link.download = resource.original_name || resource.title || "assignment-resource"
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(objectUrl)
    } catch (error) {
      setResourceDownloadError(error.message || "Unable to download this file.")
    } finally {
      setDownloadingResourceId("")
    }
  }

  return (
    <div style={submissionEditorStyle}>
      <SectionHeader
        title={assignment?.title || "Assignment Submission"}
        subtitle={assignment?.submission_required === false ? "No submission required. Your teacher enters your mark." : "Review the assignment details, write your response, and save your work."}
        action={<ActionButton quiet onClick={onClose}>Close</ActionButton>}
      />

      <div style={submissionStatsGridStyle}>
        <DetailCard title="Due Date">
          <div>{formatDueDate(assignment?.due_date)}</div>
        </DetailCard>

        <DetailCard title="Submission Status">
          <div>{submissionStatusLabel}</div>
        </DetailCard>

        <DetailCard title="Current Score">
          <div>{existingScore === null || existingScore === undefined ? "Not graded" : existingScore}</div>
        </DetailCard>
      </div>

      <LateMarkSummary data={submissionState?.submission?.rubric_selection?.latePenalty}/>

      {assignment?.submission_required !== false && attemptSettings && <NoticeBox>Submission attempts used or in progress: {attemptSettings.used} of {attemptSettings.limit??"Unlimited"}. {attemptsLocked?"Ask your teacher for an extra attempt before changing this submission.":"Attach all your files, then use Save Submission to finish this attempt."}</NoticeBox>}

      {assignment?.submission_required !== false && submissionState?.decline ? <NoticeBox>{submissionState.decline.message}</NoticeBox> : null}
      {assignment?.submission_required !== false && submissionState?.held_work?.length > 0 ? (
        <NoticeBox>
          Your late work is saved and awaiting teacher approval. Once approved, your teacher can mark it without another submission.
          {submissionState.held_work.filter(item => item.method === "attachment").map(item => (
            <div key={item.id}>Held file: {item.original_name}</div>
          ))}
        </NoticeBox>
      ) : null}

      {assignment?.description ? (
        <div style={{ marginBottom: "16px", color: "#4b5563", lineHeight: 1.5 }}>
          <strong>Instructions:</strong>
          <FormattedText value={assignment.description} style={{ marginTop: "6px" }} />
        </div>
      ) : null}

      {resourcesLoading ? (
        <NoticeBox>Loading assignment resources...</NoticeBox>
      ) : resources.length ? (
        <div style={{ marginBottom: "18px", border: "1px solid #d7dce5", borderRadius: "12px", padding: "14px", background: "#f8fafc" }}>
          <div style={{ fontWeight: 800, marginBottom: "10px" }}>Resources for download</div>
          <div style={{ display: "grid", gap: "8px" }}>
            {resources.map((resource) => resource.resource_type === "file" ? (
              <button
                key={resource.id}
                type="button"
                onClick={() => downloadAssignmentResource(resource)}
                disabled={downloadingResourceId === String(resource.id)}
                style={{ justifySelf: "start", padding: "9px 12px", borderRadius: "8px", border: 0, background: "#111827", color: "white", fontWeight: 800, cursor: "pointer" }}
              >
                {downloadingResourceId === String(resource.id) ? "Downloading..." : `Download ${resource.title || resource.original_name || "resource"}`}
              </button>
            ) : (
              <a key={resource.id} href={resource.resource_url} target="_blank" rel="noreferrer" style={{ color: "#111827", fontWeight: 700 }}>
                {resource.title || "Open resource"}
              </a>
            ))}
          </div>
          {resourceDownloadError ? <div style={{ marginTop: "10px" }}><NoticeBox type="error">{resourceDownloadError}</NoticeBox></div> : null}
        </div>
      ) : null}

      {assignment?.submission_required !== false && <StudentAssignmentRubric key={`rubric-${assignment?.id}`} assignmentId={assignment?.id} />}

      {assignment?.submission_required !== false && <ReadAloudAssignment key={assignment?.id} assignmentId={assignment?.id} onModeChange={setReadAloudMode} />}
      {assignment?.submission_required === false ? <>
        <NoticeBox>No submission required. {existingScore === null || existingScore === undefined ? 'Awaiting teacher mark.' : `Published mark: ${existingScore}%.`}</NoticeBox>
        <DetailCard title="Teacher Feedback"><div style={{whiteSpace: 'pre-wrap'}}>{existingFeedback || 'No feedback yet.'}</div><FeedbackFiles key={`feedback-${assignment?.id}`} assignmentId={assignment?.id} /></DetailCard>
      </> : readAloudMode === null ? <NoticeBox>Checking assignment type...</NoticeBox> : readAloudMode ? null : submissionLoading ? (
        <NoticeBox>Loading submission details...</NoticeBox>
      ) : (
        <>
          {submissionErrorText ? <NoticeBox type="error">{submissionErrorText}</NoticeBox> : null}

          {submissionSaveMessage ? (
            <div role="status" style={{ marginTop: submissionErrorText ? "12px" : 0, marginBottom: "12px" }}>
              <NoticeBox>{submissionSaveMessage}</NoticeBox>
            </div>
          ) : null}

          <div style={{ marginBottom: "16px" }}>
            <label htmlFor="student-assignment-response" style={labelStyle}>Your Response</label>
            <p style={{ marginTop: "4px", marginBottom: "8px", color: "#4b5563", lineHeight: 1.5 }}>
              Write your answer, reflection, notes, or draft below. You can update it and save again.
            </p>
            <textarea
              id="student-assignment-response"
              rows="10"
              value={draftText}
              onChange={(e) => onDraftChange(e.target.value)}
              disabled={attemptsLocked||submissionSaving}
              style={textareaStyle}
              placeholder="Write your response here."
            />
          </div>

          <div style={{ marginBottom: "16px" }}>
            <label htmlFor="student-assignment-file" style={labelStyle}>Attach Files</label>
            <p style={{ marginTop: "4px", marginBottom: "8px", color: "#4b5563", lineHeight: 1.5 }}>
              Add a document, presentation, image, or other file that supports your submission. PowerPoint (.pptx) files are supported.
            </p>

            <input
              type="file"
              id="student-assignment-file"
              accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.rtf,.jpg,.jpeg,.png,.gif,.webp,.heic,audio/*,video/*"
              onChange={onAttachmentFileChange}
              disabled={attemptsLocked||attachmentUploading||submissionSaving}
              style={fileInputStyle}
            />

            {attachmentUploading ? (
              <div style={{ marginTop: "10px" }}>
                <NoticeBox>Uploading attachment...</NoticeBox>
              </div>
            ) : null}

            {attachmentErrorText ? (
              <div style={{ marginTop: "10px" }}>
                <NoticeBox type="error">{attachmentErrorText}</NoticeBox>
              </div>
            ) : null}

            {attachmentSuccessText ? (
              <div style={{ marginTop: "10px" }}>
                <NoticeBox>{attachmentSuccessText}</NoticeBox>
              </div>
            ) : null}

            <div style={{ marginTop: "12px" }}>
              {attachmentLoading ? (
                <NoticeBox>Loading attachments...</NoticeBox>
              ) : attachments.length === 0 ? (
                <NoticeBox>No files attached yet.</NoticeBox>
              ) : (
                <div style={{ display: "grid", gap: "8px" }}>
                  {attachments.map((attachment) => (
                    <div key={attachment.id} style={attachmentRowStyle}>
                      <a
                        href={`${API_BASE}${attachment.file_path}`}
                        target="_blank"
                        rel="noreferrer"
                        style={attachmentLinkStyle}
                      >
                        {attachment.original_name || "Attached file"}
                      </a>

                      <ActionButton
                        quiet
                        onClick={() => onDeleteAttachment(attachment)}
                        disabled={attemptsLocked||submissionSaving||String(deletingAttachmentId) === String(attachment.id)}
                      >
                        {String(deletingAttachmentId) === String(attachment.id) ? "Deleting..." : "Delete"}
                      </ActionButton>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "16px" }}>
            <ActionButton onClick={onSave} disabled={attemptsLocked||submissionLoading||attachmentUploading||attachmentLoading||Boolean(deletingAttachmentId)||submissionSaving || (String(draftText || "").trim() === "" && attachments.length === 0)}>
              {submissionSaving ? "Saving Submission..." : "Save Submission"}
            </ActionButton>
            <ActionButton quiet onClick={onClose}>
              Close Assignment
            </ActionButton>
            <ActionButton quiet onClick={onBackToLearningPaths}>
              Back to Learning Paths
            </ActionButton>
          </div>

          {attachmentSuccessText ? (
            <div style={{ marginTop: "-4px", marginBottom: "16px" }}>
              <NoticeBox>{attachmentSuccessText}</NoticeBox>
            </div>
          ) : null}

          <SavedTeacherRubric rubric={submissionState?.submission?.rubric_selection?.teacherRubric} overallPercent={submissionState?.submission?.rubric_selection?.overallScore} />
          <div style={submissionPreviewGridStyle}>
            <DetailCard title="Saved Submission Preview">
              <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.5, color: "#374151" }}>
                {existingContent || (attachments.length > 0 ? "Submission saved with attached file." : "No submission saved yet.")}
              </div>
            </DetailCard>

            <DetailCard title="Teacher Feedback">
        <PdfFeedbackFiles assignmentId={assignment?.id}/>
        <FeedbackFiles key={`feedback-${assignment?.id}`} assignmentId={assignment?.id} />
              <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.5, color: "#374151" }}>
                {existingFeedback || "No feedback yet."}
              </div>
              {submissionState?.submission?.audio_feedback_url ? (
                <audio
                  controls
                  preload="metadata"
                  src={`${API_BASE}${submissionState.submission.audio_feedback_url}`}
                  style={{ width: "100%", marginTop: "12px" }}
                />
              ) : null}
            </DetailCard>
          </div>
        </>
      )}
    </div>
  )
}

function getAssignmentCourseId(assignment) {
  return assignment.class_id ?? assignment.course_id ?? assignment.courseId ?? ""
}

function getLessonCourseId(lesson) {
  return lesson.course_id ?? lesson.courseId ?? lesson.class_id ?? ""
}

function formatDueDate(value) {
  return value ? displayAssignmentTime(value) : "No due date"
}

function getAssignmentStatus(dueDateValue) {
  if (!dueDateValue) return "No due date"

  const dueDate = new Date(dueDateValue)
  if (Number.isNaN(dueDate.getTime())) return "Scheduled"

  const now = new Date()
  if (dueDate.getTime() < now.getTime()) return "Past due"
  const dueDay = beijingDateTime(dueDate.toISOString()).slice(0,10)
  const today = beijingDateTime(now.toISOString()).slice(0,10)
  const diffDays = Math.round((Date.parse(dueDay)-Date.parse(today))/86400000)

  if (diffDays < 0) return "Past due"
  if (diffDays === 0) return "Due today"
  if (diffDays <= 7) return "Due soon"
  return "Upcoming"
}

function formatSubmissionStatus(value) {
  if (value === "declined") return "Declined — see your teacher"
  if (value === "awaiting_approval") return "Awaiting teacher approval"
  if (value === "no_submission_required") return "No submission required — teacher enters mark"
  if (value === "submitted") return "Submitted"
  if (value === "not_submitted") return "Not submitted"
  return "Unknown"
}

function formatAverage(value) {
  if (value === null || value === undefined) return "—"
  if (Number.isNaN(Number(value))) return "—"
  return `${Number(value).toFixed(1)}%`
}

function getProficiencyLabel(value) {
  if (value === null || value === undefined) return "Not available yet"

  const numericValue = Number(value)

  if (Number.isNaN(numericValue)) return "Not available yet"
  if (numericValue >= 86) return "Extending"
  if (numericValue >= 73) return "Proficient"
  if (numericValue >= 60) return "Developing"
  if (numericValue >= 50) return "Emerging"

  return "Beginning"
}

export default function StudentDashboardPage() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const submissionEditorRef = useRef(null)
  const courseWorkspaceRef = useRef(null)
  const classResourcesRef = useRef(null)

  const {
    courses,
    selectedCourse,
    selectedCourseId,
    dashboard,
    assignments,
    lessons,
    submissionStatesByAssignmentId,
    setSubmissionStateByAssignmentId,
    loading,
    errorText,
    setErrorText,
    selectCourse,
  } = useStudentDashboard(user?.email)

  const [selectedSubmissionAssignmentId, setSelectedSubmissionAssignmentId] = useState("")
  const submissionStateByAssignmentId = submissionStatesByAssignmentId
  const [submissionLoadingId, setSubmissionLoadingId] = useState("")
  const [submissionSavingId, setSubmissionSavingId] = useState("")
  const [submissionDraftText, setSubmissionDraftText] = useState("")
  const [submissionErrorText, setSubmissionErrorText] = useState("")
  const [submissionSaveMessage, setSubmissionSaveMessage] = useState("")
  const [submissionHasUnsavedChanges, setSubmissionHasUnsavedChanges] = useState(false)
  const [submissionAttachmentsByAssignmentId, setSubmissionAttachmentsByAssignmentId] = useState({})
  const [assignmentResourcesByAssignmentId, setAssignmentResourcesByAssignmentId] = useState({})
  const [assignmentResourceLoadingId, setAssignmentResourceLoadingId] = useState("")
  const [attachmentLoadingId, setAttachmentLoadingId] = useState("")
  const [attachmentUploadingId, setAttachmentUploadingId] = useState("")
  const [courseProgressLoading, setCourseProgressLoading] = useState(false)
  const [attachmentErrorText, setAttachmentErrorText] = useState("")
  const [attachmentSuccessText, setAttachmentSuccessText] = useState("")
  const [attachmentSuccessByAssignmentId, setAttachmentSuccessByAssignmentId] = useState({})
  const [deletingAttachmentId, setDeletingAttachmentId] = useState("")
  const [safeReportOpen, setSafeReportOpen] = useState(false)
  const [safeReportCategory, setSafeReportCategory] = useState("")
  const [safeReportDescription, setSafeReportDescription] = useState("")
  const [safeReportLocation, setSafeReportLocation] = useState("")
  const [safeReportPeopleInvolved, setSafeReportPeopleInvolved] = useState("")
  const [safeReportAttachment, setSafeReportAttachment] = useState(null)
  const [safeReportSubmitting, setSafeReportSubmitting] = useState(false)
  const [safeReportMessage, setSafeReportMessage] = useState("")
  const [safeReportError, setSafeReportError] = useState("")
  const [classResources, setClassResources] = useState([])
  const [classResourcesLoading, setClassResourcesLoading] = useState(false)
  const [classResourcesError, setClassResourcesError] = useState("")
  const [courseModules, setCourseModules] = useState([])
  const [courseModulesLoading, setCourseModulesLoading] = useState(false)
  const [courseModulesError, setCourseModulesError] = useState("")
  const [portalViewMode, setPortalViewMode] = useState(() => {
    return window.localStorage.getItem("super-lms-student-portal-view") || "menu"
  })
  const [coachOpen, setCoachOpen] = useState(false)
  const [assignmentLayout, setAssignmentLayout] = useState("table")
  const [activePortalSection, setActivePortalSection] = useState("courses")

  const selectedContentCourseId = selectedCourse?.content_course_id || selectedCourseId
  const showPortalSection = (...sections) => {
    if (portalViewMode === "complete") return true
    return sections.includes(activePortalSection)
  }

  function changePortalViewMode(mode) {
    setPortalViewMode(mode)
    window.localStorage.setItem("super-lms-student-portal-view", mode)
  }

  useEffect(() => {
    let cancelled = false
    if (!selectedContentCourseId) { setCourseModules([]); return undefined }
    setCourseModulesLoading(true); setCourseModulesError("")
    authFetch(`/api/courses/${selectedContentCourseId}/modules`)
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || "Modules could not be loaded")
        if (!cancelled) setCourseModules(data || [])
      })
      .catch((error) => { if (!cancelled) setCourseModulesError(error.message) })
      .finally(() => { if (!cancelled) setCourseModulesLoading(false) })
    return () => { cancelled = true }
  }, [selectedContentCourseId])

  useEffect(() => {
    if (!selectedContentCourseId) {
      setClassResources([])
      return
    }
    let cancelled = false
    setClassResourcesLoading(true)
    setClassResourcesError("")
    authFetch(`${API_BASE}/api/courses/${selectedContentCourseId}/resources`)
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || "Failed to load class resources")
        if (!cancelled) setClassResources(data.resources || [])
      })
      .catch((err) => {
        if (!cancelled) setClassResourcesError(err.message || "Failed to load class resources")
      })
      .finally(() => {
        if (!cancelled) setClassResourcesLoading(false)
      })
    return () => { cancelled = true }
  }, [selectedContentCourseId])

  const filteredLessons = useMemo(() => {
    if (!selectedContentCourseId) return []
    return lessons.filter((lesson) => String(getLessonCourseId(lesson)) === String(selectedContentCourseId))
  }, [lessons, selectedContentCourseId])

  const filteredAssignments = useMemo(() => {
    if (!selectedContentCourseId) return []
    return assignments.filter((assignment) => String(getAssignmentCourseId(assignment)) === String(selectedContentCourseId))
  }, [assignments, selectedContentCourseId])

  const upcomingAssignments = useMemo(() => {
    const list = selectedCourseId ? filteredAssignments : assignments

    return [...list].sort((a, b) => {
      const aTime = a?.due_date ? new Date(a.due_date).getTime() : Number.MAX_SAFE_INTEGER
      const bTime = b?.due_date ? new Date(b.due_date).getTime() : Number.MAX_SAFE_INTEGER
      return aTime - bTime
    })
  }, [assignments, filteredAssignments, selectedCourseId])

  const recentLessons = useMemo(() => {
    const list = selectedCourseId ? filteredLessons : lessons
    return list.slice(0, 4)
  }, [filteredLessons, lessons, selectedCourseId])

  const dueSoonCount = useMemo(() => {
    return upcomingAssignments.filter((assignment) => {
      const status = assignment?.submission_required === false ? "Teacher enters mark" : getAssignmentStatus(assignment?.due_date)
      return status === "Due today" || status === "Due soon"
    }).length
  }, [upcomingAssignments])

  const submittedCount = useMemo(() => {
    const list = selectedCourseId ? filteredAssignments : assignments

    return list.filter((assignment) => {
      const assignmentId = String(assignment.id)
      const submissionState = submissionStateByAssignmentId[assignmentId]
      return submissionState?.submission_status === "submitted"
    }).length
  }, [assignments, filteredAssignments, selectedCourseId, submissionStateByAssignmentId])

  const gradedCount = useMemo(() => {
    const list = selectedCourseId ? filteredAssignments : assignments

    return list.filter((assignment) => {
      const assignmentId = String(assignment.id)
      const submissionState = submissionStateByAssignmentId[assignmentId]
      const score = submissionState?.submission?.score
      return score !== null && score !== undefined && !Number.isNaN(Number(score))
    }).length
  }, [assignments, filteredAssignments, selectedCourseId, submissionStateByAssignmentId])

  const gradedAverage = useMemo(() => {
    const list = selectedCourseId ? filteredAssignments : assignments
    const savedStanding = dashboard?.raw?.gradebook?.current_percent
    if (savedStanding !== null && savedStanding !== undefined && Number.isFinite(Number(savedStanding))) return Number(savedStanding)
    return weightedCourseStanding(list, submissionStateByAssignmentId)
  }, [assignments, dashboard, filteredAssignments, selectedCourseId, submissionStateByAssignmentId])

  const [whatIfDraft, setWhatIfDraft] = useState({courseId:"", open:false, scores:{}})
  const whatIfLoading = loading || courseProgressLoading || String(dashboard?.courseId) !== String(selectedCourseId)
  const whatIfOpen = String(whatIfDraft.courseId) === String(selectedCourseId) && whatIfDraft.open && !whatIfLoading
  const whatIfScores = String(whatIfDraft.courseId) === String(selectedCourseId) ? whatIfDraft.scores : {}
  const whatIfResult = useMemo(() => whatIfGrades(filteredAssignments, submissionStateByAssignmentId, whatIfScores, dashboard?.raw?.gradebook), [filteredAssignments, submissionStateByAssignmentId, whatIfScores, dashboard])
  const toggleWhatIf = () => setWhatIfDraft(current => String(current.courseId) === String(selectedCourseId) ? {...current,open:!current.open} : {courseId:selectedCourseId,open:true,scores:{}})
  const renderWhatIfScore = assignment => whatIfOpen ? <StudentWhatIfScore assignment={assignment} state={submissionStateByAssignmentId[String(assignment.id)]} value={whatIfScores[String(assignment.id)]} error={whatIfResult.errors[String(assignment.id)]} onChange={value=>setWhatIfDraft(current=>({...current,scores:{...current.scores,[String(assignment.id)]:value}}))} /> : null

  const missingAssignments = useMemo(() => {
    const list = selectedCourseId ? filteredAssignments : assignments

    return list.filter((assignment) => {
      const assignmentId = String(assignment.id)
      const submissionState = submissionStateByAssignmentId[assignmentId]
      return needsStudentAttention(assignment, submissionState)
    })
  }, [assignments, filteredAssignments, selectedCourseId, submissionStateByAssignmentId])

  const selectedSubmissionAssignment = useMemo(() => {
    if (!selectedSubmissionAssignmentId) return null
    return assignments.find((assignment) => String(assignment.id) === String(selectedSubmissionAssignmentId)) || null
  }, [assignments, selectedSubmissionAssignmentId])

  const selectedSubmissionState = selectedSubmissionAssignmentId
    ? submissionStateByAssignmentId[String(selectedSubmissionAssignmentId)] || null
    : null

  const selectedSubmissionAttachments = selectedSubmissionAssignmentId
    ? submissionAttachmentsByAssignmentId[String(selectedSubmissionAssignmentId)] || []
    : []

  const selectedAssignmentResources = selectedSubmissionAssignmentId
    ? assignmentResourcesByAssignmentId[String(selectedSubmissionAssignmentId)] || []
    : []

  const latestResultAssignment = useMemo(() => {
    const list = selectedCourseId ? filteredAssignments : assignments

    return list.find((assignment) => {
      const submissionState = submissionStateByAssignmentId[String(assignment.id)]
      const score = submissionState?.submission?.score
      return score !== null && score !== undefined && !Number.isNaN(Number(score))
    }) || null
  }, [assignments, filteredAssignments, selectedCourseId, submissionStateByAssignmentId])

  const latestResultState = latestResultAssignment
    ? submissionStateByAssignmentId[String(latestResultAssignment.id)] || null
    : null

  const resultAssignments = useMemo(() => {
    const list = selectedCourseId ? filteredAssignments : assignments

    return [...list].sort((a, b) => {
      const aState = submissionStateByAssignmentId[String(a.id)]
      const bState = submissionStateByAssignmentId[String(b.id)]
      const aScore = aState?.submission?.score
      const bScore = bState?.submission?.score
      const aHasScore = aScore !== null && aScore !== undefined && !Number.isNaN(Number(aScore))
      const bHasScore = bScore !== null && bScore !== undefined && !Number.isNaN(Number(bScore))

      if (aHasScore && !bHasScore) return -1
      if (!aHasScore && bHasScore) return 1

      const aDue = a?.due_date ? new Date(a.due_date).getTime() : Number.MAX_SAFE_INTEGER
      const bDue = b?.due_date ? new Date(b.due_date).getTime() : Number.MAX_SAFE_INTEGER

      return aDue - bDue
    })
  }, [assignments, filteredAssignments, selectedCourseId, submissionStateByAssignmentId])

  useEffect(() => {
    let isCancelled = false

    async function loadVisibleSubmissionStatuses() {
      const studentEmail = String(user?.email || "").trim().toLowerCase()

      if (!studentEmail) return

      const visibleAssignments = selectedCourseId ? filteredAssignments : assignments

      if (!Array.isArray(visibleAssignments) || visibleAssignments.length === 0) return

      const assignmentsNeedingStatus = visibleAssignments.filter((assignment) => {
        const assignmentId = String(assignment.id)
        return !submissionStateByAssignmentId[assignmentId]
      })

      if (assignmentsNeedingStatus.length === 0) return

      try {
        setCourseProgressLoading(true)
        const results = await mapStudentReads(assignmentsNeedingStatus, async (assignment) => {
            const assignmentId = String(assignment.id)
            const response = await authFetch(
              `/api/assignments/${assignmentId}/student-submission?student_email=${encodeURIComponent(studentEmail)}`
            )
            const data = await response.json()

            if (!response.ok) {
              return { assignmentId, failed: true }
            }

            return { assignmentId, data, failed: false }
          })

        if (isCancelled) return

        setSubmissionStateByAssignmentId((current) => {
          const next = { ...current }

          results.forEach((result) => {
            if (!result.failed && result.data) {
              next[result.assignmentId] = result.data
            }
          })

          return next
        })
      } catch (err) {
        console.error("Error loading visible submission statuses:", err)
      } finally {
        if (!isCancelled) {
          setCourseProgressLoading(false)
        }
      }
    }

    loadVisibleSubmissionStatuses()

    return () => {
      isCancelled = true
    }
  }, [assignments, filteredAssignments, selectedCourseId, submissionStateByAssignmentId, user?.email])

  useEffect(() => {
    if (!selectedSubmissionAssignmentId) return

    const timeoutId = window.setTimeout(() => {
      submissionEditorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
    }, 0)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [selectedSubmissionAssignmentId])

  useEffect(() => {
    const requestedAssignmentId = String(searchParams.get("assignmentId") || "").trim()

    if (!requestedAssignmentId) return
    if (loading) return
    if (selectedSubmissionAssignmentId) return

    const matchingAssignment = assignments.find((assignment) => {
      return String(assignment.id) === requestedAssignmentId
    })

    if (!matchingAssignment) return

    openSubmissionEditor(matchingAssignment)
  }, [assignments, loading, searchParams, selectedSubmissionAssignmentId])

  async function loadSubmissionAttachments(assignmentId, studentEmail) {
    if (!assignmentId || !studentEmail) return

    setAttachmentLoadingId(assignmentId)
    setAttachmentErrorText("")

    try {
      const response = await authFetch(
        `/api/assignments/${assignmentId}/student-attachments?student_email=${encodeURIComponent(studentEmail)}`
      )
      const data = await response.json()
      console.log("SAVE SUBMISSION RESPONSE", response.status, data)

      if (!response.ok) {
        setAttachmentErrorText(data.error || "Failed to load attachments.")
        return
      }

      setSubmissionAttachmentsByAssignmentId((current) => ({
        ...current,
        [assignmentId]: Array.isArray(data.attachments) ? data.attachments : [],
      }))
    } catch (err) {
      console.error("Error loading submission attachments:", err)
      setAttachmentErrorText("Failed to load attachments.")
    } finally {
      setAttachmentLoadingId("")
    }
  }

  async function openSubmissionEditor(assignment) {
    const assignmentId = String(assignment.id)
    const studentEmail = String(user?.email || "").trim().toLowerCase()

    setSelectedSubmissionAssignmentId(assignmentId)
    setActivePortalSection("submission")
    setSubmissionErrorText("")
    setSubmissionSaveMessage("")
    setAttachmentErrorText("")
    setSubmissionLoadingId(assignmentId)

    if (!studentEmail) {
      setSubmissionDraftText("")
      setSubmissionErrorText("Student email is missing from the current session.")
      setSubmissionLoadingId("")
      return
    }

    try {
      const response = await authFetch(
        `/api/assignments/${assignmentId}/student-submission?student_email=${encodeURIComponent(studentEmail)}`
      )
      const data = await response.json()

      if (!response.ok) {
        setSubmissionErrorText(data.error || "Failed to load submission details.")
        setSubmissionDraftText("")
        setSubmissionLoadingId("")
        return
      }

      setSubmissionStateByAssignmentId((current) => ({
        ...current,
        [assignmentId]: data,
      }))
      setSubmissionDraftText(data?.held_work?.find(item => item.method === "text")?.content ?? data?.submission?.content ?? "")
      setSubmissionHasUnsavedChanges(false)
      setSubmissionErrorText("")
      await Promise.all([
        loadSubmissionAttachments(assignmentId, studentEmail),
        loadAssignmentResources(assignmentId),
      ])
    } catch (err) {
      console.error("Error loading student submission:", err)
      setSubmissionErrorText("Failed to load submission details.")
      setSubmissionDraftText("")
    } finally {
      setSubmissionLoadingId("")
    }
  }

  async function loadAssignmentResources(assignmentId) {
    try {
      setAssignmentResourceLoadingId(String(assignmentId))
      const response = await authFetch(`/api/assignments/${assignmentId}/resources`)
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || "Failed to load assignment resources.")
      }

      setAssignmentResourcesByAssignmentId((current) => ({
        ...current,
        [String(assignmentId)]: Array.isArray(data.resources) ? data.resources : [],
      }))
    } catch (err) {
      console.error("Error loading assignment resources:", err)
      setAssignmentResourcesByAssignmentId((current) => ({
        ...current,
        [String(assignmentId)]: [],
      }))
    } finally {
      setAssignmentResourceLoadingId("")
    }
  }

  async function handleDeleteAttachment(attachment) {
    const attachmentId = attachment?.id
    const assignmentId = String(selectedSubmissionAssignmentId || "").trim()
    const studentEmail = String(user?.email || "").trim().toLowerCase()
    const fileName = attachment?.original_name || "attached file"

    if (!attachmentId) {
      setAttachmentErrorText("Could not delete this file because its attachment ID is missing.")
      return
    }

    const confirmed = window.confirm(`Delete "${fileName}" from this submission?`)

    if (!confirmed) return

    try {
      setDeletingAttachmentId(String(attachmentId))
      setAttachmentErrorText("")
      setAttachmentSuccessText("")

      const response = await authFetch(`/api/student-attachments/${attachmentId}`, {
        method: "DELETE",
      })

      const data = await response.json()

      if (!response.ok) {
        setAttachmentErrorText(data.error || "Failed to delete attachment.")
        return
      }

      if (assignmentId && studentEmail) {
        await loadSubmissionAttachments(assignmentId, studentEmail)
      }

      setAttachmentSuccessText(`File deleted successfully: ${fileName}`)
      setSubmissionHasUnsavedChanges(true)
      setAttachmentSuccessByAssignmentId((current) => ({
        ...current,
        [assignmentId]: `File deleted successfully: ${fileName}`,
      }))
    } catch (err) {
      console.error("Error deleting submission attachment:", err)
      setAttachmentErrorText("Failed to delete attachment.")
    } finally {
      setDeletingAttachmentId("")
    }
  }

  async function handleAttachmentFileChange(event) {
    const file = event.target.files?.[0] || null
    const assignmentId = String(selectedSubmissionAssignmentId || "").trim()
    const studentEmail = String(user?.email || "").trim().toLowerCase()

    if (!file) return

    if (!assignmentId) {
      setAttachmentErrorText("Please choose an assignment first.")
      event.target.value = ""
      return
    }

    if (!studentEmail) {
      setAttachmentErrorText("Student email is missing from the current session.")
      event.target.value = ""
      return
    }

    const formData = new FormData()
    formData.append("student_email", studentEmail)
    formData.append("attachment", file)

    setAttachmentUploadingId(assignmentId)
    setAttachmentErrorText("")
    setAttachmentSuccessText("")

    try {
      const response = await authFetch(`/api/assignments/${assignmentId}/student-attachments`, {
        method: "POST",
        body: formData,
      })

      const data = await response.json()

      if (!response.ok) {
        setAttachmentErrorText(data.error || "Failed to upload attachment.")
        return
      }

      await loadSubmissionAttachments(assignmentId, studentEmail)
      const statusResponse = await authFetch(`/api/assignments/${assignmentId}/student-submission?student_email=${encodeURIComponent(studentEmail)}`)
      if (statusResponse.ok) {
        const statusData = await statusResponse.json()
        setSubmissionStateByAssignmentId(current => ({...current, [assignmentId]: statusData}))
      }
      const successMessage = data.pending_approval ? `File saved and held for teacher approval: ${file.name}. You do not need to upload it again.` : data.accepted_past_due ? `File accepted PAST DUE with teacher approval: ${file.name}` : `File attached successfully: ${file.name}`
      setAttachmentSuccessText(successMessage)
      setSubmissionHasUnsavedChanges(false)
      setAttachmentSuccessByAssignmentId((current) => ({
        ...current,
        [assignmentId]: successMessage,
      }))
    } catch (err) {
      console.error("Error uploading submission attachment:", err)
      setAttachmentErrorText("Failed to upload attachment.")
    } finally {
      setAttachmentUploadingId("")
      event.target.value = ""
    }
  }

  async function handleSaveSubmission() {
    console.log("SAVE SUBMISSION CLICKED", {
      selectedSubmissionAssignmentId,
      draftText: submissionDraftText,
      attachments: selectedSubmissionAttachments,
    })

    const assignmentId = String(selectedSubmissionAssignmentId || "").trim()
    const studentName = String(user?.name || "Student").trim()
    const studentEmail = String(user?.email || "").trim().toLowerCase()
    const content = String(submissionDraftText || "").trim()

    if (!assignmentId) {
      setSubmissionErrorText("Please choose an assignment first.")
      return
    }

    if (!studentEmail) {
      setSubmissionErrorText("Student email is missing from the current session.")
      return
    }

    const hasAttachments = (Array.isArray(selectedSubmissionAttachments) && selectedSubmissionAttachments.length > 0) || submissionStateByAssignmentId[assignmentId]?.held_work?.some(item => item.method === "attachment")

    if (!content && !hasAttachments) {
      setSubmissionErrorText("Please enter submission text or attach a file before saving.")
      return
    }

    setSubmissionSavingId(assignmentId)
    setSubmissionErrorText("")
    setSubmissionSaveMessage("")

    try {
      const response = await authFetch(`/api/assignments/${assignmentId}/student-submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          student_name: studentName,
          student_email: studentEmail,
          content,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        setSubmissionErrorText(data.error || "Failed to save submission.")
        setSubmissionSavingId("")
        return
      }

      setSubmissionStateByAssignmentId((current) => ({
        ...current,
        [assignmentId]: data,
      }))
      setSubmissionDraftText(data?.held_work?.find(item => item.method === "text")?.content ?? data?.submission?.content ?? "")
      setSubmissionHasUnsavedChanges(false)
      setSubmissionSaveMessage(data.pending_approval ? "Your work is saved and awaiting teacher approval. You do not need to submit it again." : data.accepted_past_due ? "Submission accepted PAST DUE with teacher approval." : "Submission successful.")
    } catch (err) {
      console.error("Error saving student submission:", err)
      setSubmissionErrorText("Failed to save submission.")
    } finally {
      setSubmissionSavingId("")
    }
  }

  function closeSubmissionEditor() {
    setSelectedSubmissionAssignmentId("")
    setSubmissionLoadingId("")
    setSubmissionSavingId("")
    setSubmissionDraftText("")
    setSubmissionHasUnsavedChanges(false)
    setSubmissionErrorText("")
    setSubmissionSaveMessage("")
    setAttachmentErrorText("")
    setAttachmentSuccessText("")
    setAttachmentLoadingId("")
    setAttachmentUploadingId("")
    if (portalViewMode === "menu" && activePortalSection === "submission") {
      setActivePortalSection("assignments")
    }
  }

  async function handleOpenCourse(courseId) {
    closeSubmissionEditor()
    if (portalViewMode === "menu") setActivePortalSection("dashboard")
    const dashboardPromise = selectCourse(courseId)
    window.requestAnimationFrame(() => {
      courseWorkspaceRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      })
    })
    await dashboardPromise
    window.requestAnimationFrame(() => {
      courseWorkspaceRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      })
    })
  }

  async function handleOpenClassResources(courseId) {
    closeSubmissionEditor()
    if (portalViewMode === "menu") setActivePortalSection("resources")
    const dashboardPromise = selectCourse(courseId)
    window.requestAnimationFrame(() => {
      classResourcesRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      })
    })
    await dashboardPromise
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        classResourcesRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        })
      })
    })
  }

  async function handleSafeReportSubmit(event) {
    event.preventDefault()
    setSafeReportError("")
    setSafeReportMessage("")

    if (!safeReportCategory) {
      setSafeReportError("Please select a category.")
      return
    }

    if (!safeReportDescription.trim()) {
      setSafeReportError("Please describe what happened.")
      return
    }

    const formData = new FormData()
    formData.append("category", safeReportCategory)
    formData.append("description", safeReportDescription.trim())
    formData.append("location", safeReportLocation.trim())
    formData.append("people_involved", safeReportPeopleInvolved.trim())

    if (safeReportAttachment) {
      formData.append("attachment", safeReportAttachment)
    }

    try {
      setSafeReportSubmitting(true)

      const response = await authFetch("/api/safe-reports", {
        method: "POST",
        body: formData,
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || "Could not submit the report.")
      }

      setSafeReportCategory("")
      setSafeReportDescription("")
      setSafeReportLocation("")
      setSafeReportPeopleInvolved("")
      setSafeReportAttachment(null)
      setSafeReportMessage(
        `Your report was submitted successfully. Report #${data.report?.id || ""}`
      )
    } catch (error) {
      setSafeReportError(error.message || "Could not submit the report.")
    } finally {
      setSafeReportSubmitting(false)
    }
  }

  function handleLogout() {
    logout()
    navigate("/login")
  }

  const studentCoachRecommendation = useMemo(() => {
    if (errorText) {
      return {
        title: "Ask for help",
        reason:
          "Something is preventing your dashboard from loading correctly.",
        action:
          "Tell your teacher what message you see so they can help check your account, course, or login.",
      }
    }

    if (!courses || courses.length === 0) {
      return {
        title: "Check your courses",
        reason:
          "No courses are showing yet. Your assignments and progress will appear after you are enrolled in a course.",
        action:
          "Ask your teacher to confirm that you are enrolled with the correct student email.",
      }
    }

    if (!selectedCourseId) {
      return {
        title: "Choose a course",
        reason:
          "Your next steps depend on which course you are looking at.",
        action:
          "Select a course to see assignments, results, feedback, and upcoming work.",
      }
    }

    if (!assignments || assignments.length === 0) {
      return {
        title: "Watch for your first assignment",
        reason:
          "There are no assignments showing for this course yet.",
        action:
          "Check back after your teacher posts an assignment or learning activity.",
      }
    }

    const selectedCourseAssignments = assignments.filter((assignment) => {
      const assignmentClassId = assignment.class_id || assignment.course_id || assignment.classId
      return String(assignmentClassId) === String(selectedCourseId)
    })

    if (selectedCourseAssignments.length === 0) {
      return {
        title: "Check the selected course",
        reason:
          "This course does not currently show assignments in your dashboard.",
        action:
          "Try another course or ask your teacher whether work has been posted yet.",
      }
    }

    const openAssignment = selectedCourseAssignments.find((assignment) => {
      const status = String(assignment.submission_status || assignment.status || "").toLowerCase()
      return assignment.submission_required !== false && (status.includes("not") || status.includes("missing") || status.includes("draft"))
    })

    if (openAssignment) {
      return {
        title: "Work on your next assignment",
        reason:
          "You have at least one assignment that may still need attention.",
        action:
          "Open the assignment, read the instructions, save your response, and attach files if your teacher asked for them.",
      }
    }

    return {
      title: "Review feedback and next steps",
      reason:
        "Your course work is showing. The best next step is to review results, feedback, and any upcoming due dates.",
      action:
        "Check your latest result, KDU breakdown, teacher feedback, and goals for improvement.",
    }
  }, [errorText, courses, selectedCourseId, assignments])

  if (loading) {
    return <div className="student-portal content-area">
      <section className="panel">
        <h1>Student Portal</h1>
        <nav aria-label="Student tools" className="student-primary-tools">
          <ActionButton quiet onClick={() => navigate("/student-progress")}>Progress</ActionButton>
          <ActionButton quiet onClick={() => navigate("/student-learning-paths")}>Learning Paths</ActionButton>
          <ActionButton quiet onClick={() => navigate("/student-reports")}>Reports</ActionButton>
          <ActionButton quiet onClick={() => navigate("/student-assessments")}>Tests &amp; Assessments</ActionButton>
          <ActionButton onClick={handleLogout}>Logout</ActionButton>
        </nav>
        <p role="status">Loading student dashboard…</p>
      </section>
    </div>
  }

  return (
    <div className="student-portal">
      <a className="student-skip-link" href="#student-portal-content">Skip to course content</a>
      <SubmissionDecisionMessages />
      <div className="topbar">
        <h1>Student Portal</h1>
        <p className="topbar-subtitle">
          Welcome{user?.name ? `, ${user.name}` : ""}. Review your courses, assignments, lessons, and submissions in one place.
        </p>
      </div>

      <div className={`student-workspace-shell${coachOpen ? " coach-open" : ""}`}>
      <div className="content-area">
        <section className="panel student-compact-tools">
          <nav aria-label="Student tools" className="student-primary-tools">
            <ActionButton quiet onClick={() => navigate("/student-progress")}>Progress</ActionButton>
            <ActionButton quiet onClick={() => navigate("/student-learning-paths")}>Learning Paths</ActionButton>
            <ActionButton quiet onClick={() => navigate("/student-reports")}>Reports</ActionButton>
            <ActionButton onClick={handleLogout}>Logout</ActionButton>
          </nav>
          <details className="student-account-details">
            <summary>More tools &amp; account</summary>
            <div className="student-secondary-tools">
              <ActionButton quiet onClick={() => navigate("/student-stock-game")}>Stock Market Game</ActionButton>
              <ActionButton quiet onClick={() => navigate("/student-fitness")}>Fitness Workout Card</ActionButton>
              {portalViewMode === "complete" ? <>
                <ActionButton quiet onClick={() => navigate("/announcements")}>Announcements</ActionButton>
                <ActionButton quiet onClick={() => navigate("/calendar")}>Calendar</ActionButton>
                <ActionButton quiet onClick={() => navigate("/self-study")}>Self-study iPads</ActionButton>
              </> : null}
            </div>
            <p>{user?.name || "Student"} · {user?.email || "—"} · {user?.role || "student"}</p>
          </details>
          <div className="student-view-controls" role="group" aria-label="Student portal view">
            <strong>View</strong>
            <button type="button" aria-pressed={portalViewMode === "menu"} onClick={() => changePortalViewMode("menu")} style={viewChoiceButtonStyle(portalViewMode === "menu")}>Menu View</button>
            <button type="button" aria-pressed={portalViewMode === "complete"} onClick={() => changePortalViewMode("complete")} style={viewChoiceButtonStyle(portalViewMode === "complete")}>Complete Page</button>
          </div>
        </section>

        <div className={portalViewMode === "menu" ? "student-menu-layout" : undefined} style={portalViewMode === "menu" ? portalMenuLayoutStyle : undefined}>
          {portalViewMode === "menu" ? (
            <aside className="student-section-menu" style={portalSidebarStyle} aria-label="Student portal menu">
              <div style={{ fontSize: "0.8rem", fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.05em", color: "#6b7280", marginBottom: "8px" }}>Portal Menu</div>
              <button type="button" onClick={() => navigate("/announcements")} style={portalMenuButtonStyle(false)}>Announcements</button>
              <button type="button" onClick={() => navigate("/calendar")} style={portalMenuButtonStyle(false)}>Calendar</button>
              <button type="button" onClick={() => navigate("/self-study")} style={portalMenuButtonStyle(false)}>Self-study iPads</button>
              {[
                ["dashboard", "Dashboard"],
                ["due", "Assignment Due Dates"],
                ["missing", "Work Needing Attention"],
                ["marks", "Marks to Date"],
                ["feedback", "Teacher Feedback"],
                ["courses", "My Courses"],
                ["modules", "Course Modules"],
                ["resources", "Class Resources"],
                ["lessons", "Lessons"],
                ["assignments", "All Assignments"],
                ["assessments", "Tests & Assessments"],
                ["help", "Help"],
                ["safe", "Safe Report"],
              ].map(([key, label]) => (
                <button key={key} type="button" aria-current={activePortalSection === key ? "page" : undefined} onClick={() => key === "assessments" ? navigate("/student-assessments") : setActivePortalSection(key)} style={portalMenuButtonStyle(activePortalSection === key)}>{label}</button>
              ))}
            </aside>
          ) : null}
          <main id="student-portal-content" tabIndex={-1} style={{ minWidth: 0 }}>
            {showPortalSection("help") ? <StudentHelpPanel /> : null}

        <section
          className="panel"
          style={{
            border: "2px solid #b91c1c",
            background: "#fff7f7",
            display: showPortalSection("safe") ? undefined : "none",
          }}
        >
          <SectionHeader
            title="Safe Report"
            subtitle="Report a safety concern, bullying, harassment, threatening behaviour, or another situation where you or someone else may need help."
            action={
              <ActionButton
                onClick={() => {
                  setSafeReportOpen((current) => !current)
                  setSafeReportError("")
                  setSafeReportMessage("")
                }}
              >
                {safeReportOpen ? "Close Safe Report" : "Make a Safe Report"}
              </ActionButton>
            }
          />

          {safeReportOpen ? (
            <form onSubmit={handleSafeReportSubmit}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
                  gap: "14px",
                  marginBottom: "14px",
                }}
              >
                <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  <strong>What is this about?</strong>
                  <select
                    value={safeReportCategory}
                    onChange={(event) => setSafeReportCategory(event.target.value)}
                    required
                    style={{ padding: "10px", borderRadius: "8px", border: "1px solid #9ca3af" }}
                  >
                    <option value="">Select a category</option>
                    <option value="Bullying">Bullying</option>
                    <option value="Harassment">Harassment</option>
                    <option value="Threat or Violence">Threat or Violence</option>
                    <option value="Safety Concern">Safety Concern</option>
                    <option value="Online or Social Media">Online or Social Media</option>
                    <option value="Other">Other</option>
                  </select>
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  <strong>Where did it happen?</strong>
                  <input
                    type="text"
                    value={safeReportLocation}
                    onChange={(event) => setSafeReportLocation(event.target.value)}
                    placeholder="Optional"
                    style={{ padding: "10px", borderRadius: "8px", border: "1px solid #9ca3af" }}
                  />
                </label>
              </div>

              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  marginBottom: "14px",
                }}
              >
                <strong>Tell us what happened</strong>
                <textarea
                  value={safeReportDescription}
                  onChange={(event) => setSafeReportDescription(event.target.value)}
                  rows={6}
                  required
                  placeholder="Describe what happened and anything you think the school should know."
                  style={{
                    padding: "10px",
                    borderRadius: "8px",
                    border: "1px solid #9ca3af",
                    resize: "vertical",
                    fontFamily: "inherit",
                  }}
                />
              </label>

              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  marginBottom: "14px",
                }}
              >
                <strong>People involved</strong>
                <input
                  type="text"
                  value={safeReportPeopleInvolved}
                  onChange={(event) => setSafeReportPeopleInvolved(event.target.value)}
                  placeholder="Optional — names or descriptions"
                  style={{ padding: "10px", borderRadius: "8px", border: "1px solid #9ca3af" }}
                />
              </label>

              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  marginBottom: "14px",
                }}
              >
                <strong>Attach evidence</strong>
                <input
                  type="file"
                  onChange={(event) => setSafeReportAttachment(event.target.files?.[0] || null)}
                />
                <span style={{ fontSize: "0.85rem", color: "#6b7280" }}>
                  Optional. You may attach a screenshot, photo, document, or other relevant file.
                </span>
              </label>

              {safeReportError ? (
                <div style={{ marginBottom: "14px" }}>
                  <NoticeBox type="error">{safeReportError}</NoticeBox>
                </div>
              ) : null}

              {safeReportMessage ? (
                <div style={{ marginBottom: "14px" }}>
                  <NoticeBox>{safeReportMessage}</NoticeBox>
                </div>
              ) : null}

              <ActionButton type="submit" disabled={safeReportSubmitting}>
                {safeReportSubmitting ? "Submitting..." : "Submit Safe Report"}
              </ActionButton>
            </form>
          ) : null}
        </section>

        <section
          className="panel"
          style={{
            border: "2px solid #2563eb",
            background: "#eff6ff",
            display: showPortalSection("assessments") ? undefined : "none",
          }}
        >
          <SectionHeader
            title="Tests & Assessments"
            subtitle="Open available tests, continue saved work, and review submitted assessments."
            action={
              <ActionButton onClick={() => navigate("/student-assessments")}>
                Open Tests & Assessments
              </ActionButton>
            }
          />
        </section>

        {errorText ? (
          <section className="panel">
            <NoticeBox type="error">{errorText}</NoticeBox>
          </section>
        ) : null}

        <section className="panel" style={{ display: showPortalSection("courses") ? undefined : "none" }}>
          <SectionHeader
            title="My Courses"
            subtitle="Choose a course to open its learning workspace."
          />

          {courses.length === 0 ? (
            <NoticeBox>No courses are currently available.</NoticeBox>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px" }}>
              {courses.map((course) => (
                <CourseOverviewCard
                  key={`top-course-${course.id}`}
                  course={course}
                  isSelected={String(course.id) === String(selectedCourseId)}
                  onSelect={handleOpenCourse}
                  onOpenResources={handleOpenClassResources}
                />
              ))}
            </div>
          )}
        </section>

        {selectedCourseId ? (
          <>
            <div style={{display:showPortalSection("dashboard","courses","marks","feedback","assignments","missing")?undefined:"none"}}><StudentWhatIfControls open={whatIfOpen} onToggle={toggleWhatIf} onReset={()=>setWhatIfDraft({courseId:selectedCourseId,open:true,scores:{}})} result={whatIfResult} standing={formatAverage(gradedAverage)} disabled={whatIfLoading} /></div>
            {!whatIfLoading && <details key={`grade-calculation-${selectedCourseId}`} className="panel" style={{display:showPortalSection("dashboard","courses","marks","feedback","assignments","missing")?undefined:"none"}}>
              <summary style={{cursor:"pointer",fontWeight:700,padding:"10px 0"}}>How is my grade calculated?</summary>
              <StudentGradeCalculation student={{...dashboard?.raw?.gradebook, student_name:"My current course mark"}} groups={dashboard?.raw?.gradebook?.assessment_groups || []} />
              <p>This uses your actual saved grades. What-if scores are shown separately and do not change this calculation.</p>
            </details>}
            <section
              className="panel"
              ref={courseWorkspaceRef}
              style={{ scrollMarginTop: "18px", display: showPortalSection("courses") ? undefined : "none" }}
            >
              <SectionHeader
                title="Course Workspace"
                subtitle={`Now viewing ${selectedCourse?.title || selectedCourse?.class_name || "the selected course"}.`}
                action={
                  <ActionButton onClick={() => handleOpenClassResources(selectedCourseId)}>
                    File Repository
                  </ActionButton>
                }
              />
            </section>

            <div style={{ display: showPortalSection("dashboard", "marks", "feedback") ? undefined : "none" }}><StudentCourseProgressPanel
              courseProgressLoading={courseProgressLoading}
              proficiencyLabel={getProficiencyLabel(gradedAverage)}
              standing={formatAverage(gradedAverage)}
              latestResultTitle={latestResultAssignment?.title || "No graded result yet"}
              latestResultScore={formatAverage(latestResultState?.submission?.score)}
              latestResultFeedback={latestResultState?.submission?.feedback || ""}
            /></div>

        <div style={{ display: showPortalSection("dashboard") ? undefined : "none" }}><StudentSummaryCards
          selectedCourse={selectedCourse}
          selectedCourseId={selectedCourseId}
          dueSoonCount={dueSoonCount}
          submittedCount={submittedCount}
          gradedCount={gradedCount}
          lessonsCount={selectedCourseId ? filteredLessons.length : lessons.length}
        /></div>

        <div style={{ display: showPortalSection("dashboard", "missing") ? undefined : "none" }}><StudentMissingWorkPanel missingAssignments={missingAssignments} /></div>

        <div style={{ display: showPortalSection("dashboard", "due") ? undefined : "none" }}><StudentUpcomingDueDatesPanel
          selectedCourseId={selectedCourseId}
          upcomingAssignments={upcomingAssignments}
          onOpenAssignment={openSubmissionEditor}
        /></div>

        <div style={{ display: showPortalSection("dashboard") ? undefined : "none" }}><StudentGoalsGrowthPanel
          gradedAverage={gradedAverage}
        /></div>

        <div style={{ display: showPortalSection("dashboard", "feedback") ? undefined : "none" }}><StudentTeacherAnnouncementsPanel selectedCourse={selectedCourse} /></div>

        <section className="panel" style={{ display: showPortalSection("modules") ? undefined : "none" }}>
          <SectionHeader title="Course Modules" subtitle="Follow your teacher's recommended learning sequence from top to bottom." />
          {courseModulesLoading ? <NoticeBox>Loading course modules...</NoticeBox> : courseModulesError ? <NoticeBox type="error">{courseModulesError}</NoticeBox> : <CourseModulesView modules={courseModules} onOpenAssignment={(assignmentId) => { const assignment = assignments.find((item) => String(item.id) === String(assignmentId)); if (assignment) openSubmissionEditor(assignment) }} />}
        </section>

        <section className="panel" ref={classResourcesRef} style={{ scrollMarginTop: "18px", display: showPortalSection("resources") ? undefined : "none" }}>
          <SectionHeader
            title="Class Resources"
            subtitle="Newest resources first. Scroll within the list to find older files."
          />
          {classResourcesLoading ? (
            <NoticeBox>Loading class resources...</NoticeBox>
          ) : classResourcesError ? (
            <NoticeBox type="error">{classResourcesError}</NoticeBox>
          ) : classResources.length === 0 ? (
            <NoticeBox>No general class resources have been posted yet.</NoticeBox>
          ) : (
            <ClassResourceWindow>
              {classResources.map((resource) => (
                <div key={resource.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", padding: "12px 14px", border: "1px solid #cfd8e3", borderRadius: "10px" }}>
                  <span style={{ fontWeight: 800, overflowWrap: "anywhere" }}>{resource.original_name}</span>
                  {readableFile(resource.original_name) && <ActionButton quiet onClick={()=>navigate('/student-read-aloud',{state:{readerDocument:{original_name:resource.original_name,file_path:resource.file_path}}})}>Read aloud</ActionButton>}
                  <a href={`${API_BASE}${resource.file_path}`} download={resource.original_name || true} style={{ padding: "9px 12px", borderRadius: "8px", background: "#111827", color: "white", fontWeight: 800, textDecoration: "none" }}>Download to Device</a>
                </div>
              ))}
            </ClassResourceWindow>
          )}
        </section>

        <div style={{ display: showPortalSection("dashboard") ? undefined : "none" }}><StudentNextStepsPanel /></div>

        {selectedSubmissionAssignment ? (
          <section className="panel" ref={submissionEditorRef} style={{ display: showPortalSection("submission") ? undefined : "none" }}>
            <SubmissionEditor
              key={selectedSubmissionAssignment.id}
              assignment={selectedSubmissionAssignment}
              submissionState={selectedSubmissionState}
              submissionLoading={String(submissionLoadingId) === String(selectedSubmissionAssignmentId)}
              submissionSaving={String(submissionSavingId) === String(selectedSubmissionAssignmentId)}
              submissionSaveMessage={submissionSaveMessage}
              submissionErrorText={submissionErrorText}
              draftText={submissionDraftText}
              onDraftChange={(nextText) => {
                setSubmissionDraftText(nextText)
                setSubmissionHasUnsavedChanges(true)
              }}
              submissionHasUnsavedChanges={submissionHasUnsavedChanges}
              onSave={handleSaveSubmission}
              onClose={closeSubmissionEditor}
              onBackToLearningPaths={() => navigate("/student-learning-paths")}
              attachments={selectedSubmissionAttachments}
              attachmentLoading={String(attachmentLoadingId) === String(selectedSubmissionAssignmentId)}
              attachmentUploading={String(attachmentUploadingId) === String(selectedSubmissionAssignmentId)}
              attachmentErrorText={attachmentErrorText}
              attachmentSuccessText={attachmentSuccessText}
              deletingAttachmentId={deletingAttachmentId}
              onAttachmentFileChange={handleAttachmentFileChange}
              onDeleteAttachment={handleDeleteAttachment}
              resources={selectedAssignmentResources}
              resourcesLoading={String(assignmentResourceLoadingId) === String(selectedSubmissionAssignmentId)}
            />
          </section>
        ) : null}

        <section className="panel" style={{ display: showPortalSection("dashboard", "marks", "feedback") ? undefined : "none" }}>
          <SectionHeader action={<AssignmentViewToggle value={assignmentLayout} onChange={setAssignmentLayout} />} title="My Results" subtitle="See returned scores and teacher feedback. Scroll the table sideways to view more assignments; keyboard users can focus it and use the arrow keys." />

          {!selectedCourseId ? (
            <NoticeBox>Select a course above to view results.</NoticeBox>
          ) : resultAssignments.length === 0 ? (
            <NoticeBox>No assignments found for this course.</NoticeBox>
          ) : assignmentLayout === "list" ? (
            <StudentAssignmentList renderWhatIfScore={renderWhatIfScore} visible={showPortalSection("dashboard", "marks", "feedback")} assignments={resultAssignments} states={submissionStateByAssignmentId} showResults showFeedbackFiles={showPortalSection("dashboard", "marks", "feedback")} formatDate={formatDueDate} formatStatus={formatSubmissionStatus} onOpen={openSubmissionEditor} />
          ) : (
            <div className="student-table-region" role="region" aria-label="My results table. Scroll horizontally for more assignments." tabIndex={0} style={{ overflowX: "auto", border: "1px solid #d7dce5", borderRadius: "12px" }}>
              <table style={{ width: "max-content", minWidth: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                    <th scope="col" style={assignmentSheetLabelStyle}>My Results</th>
                    {resultAssignments.map((assignment) => (
                      <th scope="col" key={assignment.id} style={assignmentSheetHeadingStyle}>
                        {assignment.title || "Untitled Assignment"}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ borderTop: "1px solid #e5e7eb" }}>
                    <th scope="row" style={assignmentSheetLabelStyle}>Due Date</th>
                    {resultAssignments.map((assignment) => (
                      <td key={assignment.id} style={assignmentSheetCellStyle}>
                        {formatDueDate(assignment.due_date)}
                      </td>
                    ))}
                  </tr>
                  <tr style={{ borderTop: "1px solid #e5e7eb" }}>
                    <th scope="row" style={assignmentSheetLabelStyle}>Submission</th>
                    {resultAssignments.map((assignment) => {
                      const submissionState =
                        submissionStateByAssignmentId[String(assignment.id)] || null

                      return (
                        <td key={assignment.id} style={assignmentSheetCellStyle}>
                          <StudentStatusBadge status={submissionState?.submission_status || "not_submitted"} label={formatSubmissionStatus(submissionState?.submission_status || "not_submitted")} />
                        </td>
                      )
                    })}
                  </tr>
                  <tr style={{ borderTop: "1px solid #e5e7eb" }}>
                    <th scope="row" style={assignmentSheetLabelStyle}>Score</th>
                    {resultAssignments.map((assignment) => {
                      const submission =
                        submissionStateByAssignmentId[String(assignment.id)]?.submission || null

                      return (
                        <td key={assignment.id} style={assignmentSheetCellStyle}>
                          {submission?.score === null || submission?.score === undefined
                            ? "Not graded"
                            : submission.score}
                          {renderWhatIfScore(assignment)}
                        </td>
                      )
                    })}
                  </tr>
                  <tr style={{ borderTop: "1px solid #e5e7eb" }}>
                    <th scope="row" style={assignmentSheetLabelStyle}>KDU Evidence</th>
                    {resultAssignments.map((assignment) => {
                      const submission =
                        submissionStateByAssignmentId[String(assignment.id)]?.submission || null

                      return (
                        <td key={assignment.id} style={assignmentSheetCellStyle}>
                          <div style={{ lineHeight: 1.6 }}>
                            KNOW: {submission?.rubric_selection?.KNOW ?? "—"}<br />
                            DO: {submission?.rubric_selection?.DO ?? "—"}<br />
                            UNDERSTAND: {submission?.rubric_selection?.UNDERSTAND ?? "—"}
                          </div>
                        </td>
                      )
                    })}
                  </tr>
                  <tr style={{ borderTop: "1px solid #e5e7eb" }}>
                    <th scope="row" style={assignmentSheetLabelStyle}>Teacher Feedback</th>
                    {resultAssignments.map((assignment) => {
                      const submission =
                        submissionStateByAssignmentId[String(assignment.id)]?.submission || null

                      return (
                        <td key={assignment.id} style={assignmentSheetCellStyle}>
                          <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.5 }}>
                            {submission?.feedback || "No feedback yet."}
                          </div>
                          {showPortalSection("dashboard", "marks", "feedback") ? <FeedbackFiles key={`feedback-${assignment.id}`} assignmentId={assignment.id} /> : null}
                        </td>
                      )
                    })}
                  </tr>
                  <tr style={{ borderTop: "1px solid #e5e7eb" }}>
                    <th scope="row" style={assignmentSheetLabelStyle}>Access</th>
                    {resultAssignments.map((assignment) => (
                      <td key={assignment.id} style={assignmentSheetCellStyle}>
                        <ActionButton quiet onClick={() => openSubmissionEditor(assignment)}>
                          {assignment?.submission_required === false ? "View Mark" : "View Submission"}
                        </ActionButton>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel" style={{ display: showPortalSection("lessons") ? undefined : "none" }}>
          <SectionHeader title="Recent Lessons" subtitle="Lessons available for the currently selected course." />

          {!selectedCourseId ? (
            <NoticeBox>Select a course above to view lessons.</NoticeBox>
          ) : recentLessons.length === 0 ? (
            <NoticeBox>No lessons found for this course.</NoticeBox>
          ) : (
            <div style={{ display: "grid", gap: "14px" }}>
              {recentLessons.map((lesson) => (
                <LessonCard key={lesson.id} lesson={lesson} />
              ))}
            </div>
          )}
        </section>

        <section className="panel" style={{ display: showPortalSection("assignments") ? undefined : "none" }}>
          <SectionHeader action={<AssignmentViewToggle value={assignmentLayout} onChange={setAssignmentLayout} />} title="All Course Assignments" subtitle="All assignments for the selected course. Scroll the table sideways to view more assignments; keyboard users can focus it and use the arrow keys." />

          {!selectedCourseId ? (
            <NoticeBox>Select a course above to view assignments.</NoticeBox>
          ) : filteredAssignments.length === 0 ? (
            <NoticeBox>No assignments found for this course.</NoticeBox>
          ) : assignmentLayout === "list" ? (
            <StudentAssignmentList renderWhatIfScore={renderWhatIfScore} visible={showPortalSection("assignments")} assignments={filteredAssignments} states={submissionStateByAssignmentId} attachmentMessages={attachmentSuccessByAssignmentId} formatDate={formatDueDate} formatStatus={formatSubmissionStatus} onOpen={openSubmissionEditor} />
          ) : (
            <div className="student-table-region" role="region" aria-label="Course assignments table. Scroll horizontally for more assignments." tabIndex={0} style={{ overflowX: "auto", border: "1px solid #d7dce5", borderRadius: "12px" }}>
              <table style={{ width: "max-content", minWidth: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                    <th scope="col" style={assignmentSheetLabelStyle}>Course Assignments</th>
                    {filteredAssignments.map((assignment) => (
                      <th scope="col" key={assignment.id} style={assignmentSheetHeadingStyle}>
                        {assignment.title || "Untitled Assignment"}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ borderTop: "1px solid #e5e7eb" }}>
                    <th scope="row" style={assignmentSheetLabelStyle}>Due Date</th>
                    {filteredAssignments.map((assignment) => (
                      <td key={assignment.id} style={assignmentSheetCellStyle}>
                        {formatDueDate(assignment.due_date)}
                      </td>
                    ))}
                  </tr>
                  <tr style={{ borderTop: "1px solid #e5e7eb" }}>
                    <th scope="row" style={assignmentSheetLabelStyle}>Status</th>
                    {filteredAssignments.map((assignment) => {
                      const cachedSubmissionState =
                        submissionStateByAssignmentId[String(assignment.id)] || null
                      const cardAttachmentSuccessText =
                        attachmentSuccessByAssignmentId[String(assignment.id)]

                      return (
                        <td key={assignment.id} style={assignmentSheetCellStyle}>
                          <StudentStatusBadge status={cachedSubmissionState?.submission_status || "not_submitted"} label={cardAttachmentSuccessText ? "Draft Saved" : formatSubmissionStatus(cachedSubmissionState?.submission_status || "not_submitted")} />
                        </td>
                      )
                    })}
                  </tr>
                  {whatIfOpen && <tr><th scope="row" style={assignmentSheetLabelStyle}>What-if score</th>{filteredAssignments.map(assignment=><td key={assignment.id} style={assignmentSheetCellStyle}>{renderWhatIfScore(assignment)}</td>)}</tr>}
                  <tr style={{ borderTop: "1px solid #e5e7eb" }}>
                    <th scope="row" style={assignmentSheetLabelStyle}>Access</th>
                    {filteredAssignments.map((assignment) => (
                      <td key={assignment.id} style={assignmentSheetCellStyle}>
                          <ActionButton quiet onClick={() => openSubmissionEditor(assignment)}>
                            {String(selectedSubmissionAssignmentId) === String(assignment.id)
                              ? (assignment.submission_required === false ? "View Mark" : "Continue Work")
                              : "Open Assignment"}
                          </ActionButton>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </section>
          </>
        ) : (
          <section className="panel">
            <SectionHeader
              title="Choose a Course to Begin"
              subtitle="Select Open Course on one of your course cards. Your progress, assignments, feedback, due dates, and lessons will load after you choose a course."
            />
            <NoticeBox>Your dashboard is ready. Choose a course above to continue.</NoticeBox>
          </section>
        )}
          </main>
        </div>
      </div>
      <FloatingTeacherCoach
        title="Student Coach"
        className="student-coach"
        keyboardSupport
        docked
        onOpenChange={setCoachOpen}
        defaultOpen={false}
        subtitle="Student Progress Coach"
        recommendationTitle={studentCoachRecommendation.title}
        recommendationReason={studentCoachRecommendation.reason}
        recommendationAction={studentCoachRecommendation.action}
      >
        <div style={{ fontWeight: 900, marginBottom: "6px" }}>Student workflow</div>
        <div style={{ color: "#111827", lineHeight: 1.55 }}>
          <div>□ Choose a course</div>
          <div>□ Check upcoming work</div>
          <div>□ Open your next assignment</div>
          <div>□ Review teacher feedback</div>
          <div>□ Look for one thing to improve next</div>
        </div>
      </FloatingTeacherCoach>
      </div>
    </div>
  )
}

const summaryCardStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "14px",
  padding: "18px",
  background: "#ffffff",
  boxShadow: "0 1px 2px rgba(16, 24, 40, 0.04)",
}

const viewChooserStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "16px",
  flexWrap: "wrap",
}

const portalMenuLayoutStyle = {
  display: "grid",
  gridTemplateColumns: "minmax(210px, 250px) minmax(0, 1fr)",
  gap: "18px",
  alignItems: "start",
}

const portalSidebarStyle = {
  position: "sticky",
  top: "16px",
  display: "grid",
  gap: "7px",
  padding: "16px",
  border: "1px solid #d7dce5",
  borderRadius: "14px",
  background: "#ffffff",
}

function portalMenuButtonStyle(isActive) {
  return {
    width: "100%",
    padding: "11px 12px",
    border: isActive ? "1px solid #1d4ed8" : "1px solid transparent",
    borderRadius: "9px",
    background: isActive ? "#eff6ff" : "transparent",
    color: isActive ? "#1d4ed8" : "#111827",
    font: "inherit",
    fontWeight: isActive ? 800 : 700,
    textAlign: "left",
    cursor: "pointer",
  }
}

function viewChoiceButtonStyle(isActive) {
  return {
    padding: "10px 14px",
    border: isActive ? "2px solid #2563eb" : "1px solid #cbd5e1",
    borderRadius: "10px",
    background: isActive ? "#eff6ff" : "#ffffff",
    color: "#111827",
    font: "inherit",
    fontWeight: 800,
    cursor: "pointer",
  }
}

const helpItemStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "10px",
  padding: "12px 14px",
  background: "#ffffff",
}

const helpSummaryStyle = {
  cursor: "pointer",
  fontWeight: 800,
  color: "#111827",
}

const summaryLabelStyle = {
  fontSize: "0.82rem",
  fontWeight: 800,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "#6b7280",
  marginBottom: "10px",
}

const summaryHelperStyle = {
  marginTop: "10px",
  fontSize: "0.95rem",
  lineHeight: 1.4,
  color: "#4b5563",
}

function buttonStyle(quiet, disabled) {
  return {
    padding: "10px 14px",
    borderRadius: "10px",
    border: "1px solid #d7dce5",
    background: quiet ? "#ffffff" : "#f3f4f6",
    font: "inherit",
    fontWeight: 700,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.65 : 1,
  }
}

const detailCardStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "12px",
  padding: "14px",
  background: "#ffffff",
}

const assignmentSheetLabelStyle = {
  position: "sticky",
  left: 0,
  zIndex: 1,
  minWidth: "150px",
  padding: "12px 14px",
  background: "#f8fafc",
  color: "#4b5563",
  fontSize: "0.85rem",
  fontWeight: 900,
  textTransform: "uppercase",
  letterSpacing: "0.03em",
  textAlign: "left",
}

const assignmentSheetHeadingStyle = {
  minWidth: "240px",
  maxWidth: "280px",
  whiteSpace: "normal",
  overflowWrap: "anywhere",
  lineHeight: 1.5,
  padding: "12px 14px",
  color: "#111827",
  fontWeight: 900,
  textAlign: "left",
  verticalAlign: "top",
}

const assignmentSheetCellStyle = {
  minWidth: "240px",
  maxWidth: "280px",
  whiteSpace: "normal",
  overflowWrap: "anywhere",
  lineHeight: 1.5,
  padding: "12px 14px",
  verticalAlign: "middle",
}

function courseButtonStyle(isSelected) {
  return {
    width: "100%",
    textAlign: "left",
    border: "1px solid #d7dce5",
    borderRadius: "12px",
    padding: "16px",
    background: isSelected ? "#f8fafc" : "#ffffff",
    cursor: "pointer",
    font: "inherit",
  }
}

function assignmentCardStyle(compact) {
  return {
    border: "1px solid #e5e7eb",
    borderRadius: "12px",
    padding: compact ? "14px" : "18px",
    background: "#f8fafc",
  }
}

const assignmentHeaderStyle = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: "12px",
  flexWrap: "wrap",
  marginBottom: "8px",
}

const statusPillStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "999px",
  padding: "4px 10px",
  fontSize: "0.85rem",
  fontWeight: 700,
  background: "#ffffff",
}

const assignmentMetaStyle = {
  marginTop: "12px",
  display: "flex",
  gap: "16px",
  flexWrap: "wrap",
  fontSize: "0.95rem",
  color: "#4b5563",
}

const lessonCardStyle = {
  border: "1px solid #e5e7eb",
  borderRadius: "12px",
  padding: "16px",
  background: "#ffffff",
}

const resultCardStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "12px",
  padding: "16px",
  background: "#ffffff",
}

const resultHeaderStyle = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: "12px",
  flexWrap: "wrap",
  marginBottom: "10px",
}

const resultGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
  gap: "12px",
  marginBottom: "14px",
}

const submissionEditorStyle = {
  border: "1px solid #d7dce5",
  borderRadius: "12px",
  padding: "16px",
  background: "#ffffff",
}

const submissionStatsGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
  gap: "12px",
  marginBottom: "16px",
}

const submissionPreviewGridStyle = {
  borderTop: "1px solid #e5e7eb",
  paddingTop: "16px",
  display: "grid",
  gap: "12px",
}

const labelStyle = {
  display: "block",
  marginBottom: "8px",
  fontSize: "16px",
  fontWeight: "600",
}

const inputStyle = {
  width: "100%",
  padding: "14px 16px",
  borderRadius: "10px",
  border: "1px solid #b7c4d6",
  fontSize: "16px",
  boxSizing: "border-box",
  background: "#ffffff",
}

const fileInputStyle = {
  display: "block",
  width: "100%",
  padding: "10px",
  border: "1px solid #cbd5e1",
  borderRadius: "10px",
  background: "#ffffff",
  boxSizing: "border-box",
}


const attachmentRowStyle = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  gap: "10px",
  alignItems: "center",
}

const attachmentLinkStyle = {
  display: "block",
  border: "1px solid #cfd8e3",
  borderRadius: "10px",
  padding: "10px 12px",
  background: "#ffffff",
  color: "#111827",
  fontWeight: 800,
  textDecoration: "none",
}

const textareaStyle = {
  width: "100%",
  padding: "14px 16px",
  borderRadius: "10px",
  border: "1px solid #b7c4d6",
  fontSize: "16px",
  boxSizing: "border-box",
  background: "#ffffff",
  font: "inherit",
  lineHeight: 1.5,
  resize: "vertical",
}
