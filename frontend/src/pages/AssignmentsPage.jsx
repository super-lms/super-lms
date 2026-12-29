import ClassSubmissionClosure from '../components/ClassSubmissionClosure.jsx';
import AccountingLateMarkPilot from "../components/AccountingLateMarkPilot.jsx";
import {AssignmentAttemptLimit} from "../components/AssignmentAttemptSettings.jsx";
import StudentWorkQueue from "../components/StudentWorkQueue.jsx";
import { assignmentProgress } from "../services/assignmentProgress.js";
import AssignmentCard from "../components/AssignmentCard.jsx";
import AssignmentSubmissionSetting from "../components/AssignmentSubmissionSetting";
import AssignmentDueDate from "../components/AssignmentDueDate.jsx";
import LateSubmissionAlerts from "../components/LateSubmissionAlerts.jsx";
import AssignmentDateTime from "../components/AssignmentDateTime.jsx";
import { beijingDateTime, assignmentInstant, displayAssignmentTime } from "../services/assignmentTime.js";
import { useEffect, useMemo, useRef, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useAuth } from "../AuthContext.jsx"
import API_BASE from "../apiBase"
import authFetch from "../services/authFetch"
import { findCourseGroup, groupCoursesByMaster } from "../services/courseSections"
import { sanitizeRichText } from "../services/richText"
import { FormattedText, RichTextEditor } from "../components/RichText.jsx"

function SectionHeader({ title, subtitle, action }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: "12px",
        marginBottom: "16px",
        flexWrap: "wrap",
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

function NoticeBox({ type = "info", children }) {
  const borderColor = type === "error" ? "#d1a1a1" : "#cfd8e3"
  const background = type === "error" ? "#fff8f8" : "#f8fafc"

  return (
    <div
      style={{
        border: `1px solid ${borderColor}`,
        borderRadius: "12px",
        padding: "14px 16px",
        background,
        marginBottom: "16px",
        lineHeight: 1.5,
      }}
    >
      {children}
    </div>
  )
}

function ActionButton({ children, onClick, type = "button", disabled = false, quiet = false }) {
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
  )
}

function DangerActionButton({ children, onClick, type = "button", disabled = false }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      style={{
        padding: "10px 14px",
        borderRadius: "10px",
        border: "1px solid #d1a1a1",
        background: "#fff1f1",
        font: "inherit",
        fontWeight: 700,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.7 : 1,
      }}
    >
      {children}
    </button>
  )
}

function DetailCard({ title, children }) {
  return (
    <div
      style={{
        border: "1px solid #d7dce5",
        borderRadius: "12px",
        padding: "14px",
        background: "#ffffff",
      }}
    >
      <div style={{ fontWeight: 800, marginBottom: "10px" }}>{title}</div>
      {children}
    </div>
  )
}

function FieldLabel({ children }) {
  return (
    <label style={{ display: "block", fontSize: "0.92rem", fontWeight: 700, marginBottom: "6px" }}>
      {children}
    </label>
  )
}

function InputBlock({ label, children }) {
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      {children}
    </div>
  )
}

function SummaryCard({ label, value, helper }) {
  return (
    <div
      style={{
        border: "1px solid #d7dce5",
        borderRadius: "14px",
        padding: "18px",
        background: "#ffffff",
        boxShadow: "0 1px 2px rgba(16, 24, 40, 0.04)",
      }}
    >
      <div
        style={{
          fontSize: "0.82rem",
          fontWeight: 800,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
          color: "#6b7280",
          marginBottom: "10px",
        }}
      >
        {label}
      </div>
      <div style={{ fontSize: "2rem", fontWeight: 800, lineHeight: 1 }}>{value}</div>
      <div style={{ marginTop: "10px", fontSize: "0.95rem", lineHeight: 1.4, color: "#4b5563" }}>
        {helper}
      </div>
    </div>
  )
}

function StatusPill({ label }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        border: "1px solid #d7dce5",
        borderRadius: "999px",
        padding: "6px 10px",
        fontSize: "0.82rem",
        fontWeight: 800,
        background: "#f8fafc",
      }}
    >
      {label}
    </span>
  )
}

const assignmentInboxPanelStyle = {
  borderTop: "1px solid #e5e7eb",
  marginTop: "18px",
  paddingTop: "18px",
}

const assignmentInboxGridStyle = {
  overflowX: "auto",
  border: "1px solid #d7dce5",
  borderRadius: "14px",
}

const assignmentInboxTableStyle = {
  width: "100%",
  minWidth: "1050px",
  borderCollapse: "collapse",
  tableLayout: "fixed",
  background: "#ffffff",
}

const assignmentInboxHeaderCellStyle = {
  padding: "12px 14px",
  textAlign: "left",
  borderBottom: "1px solid #d7dce5",
  background: "#f8fafc",
  color: "#4b5563",
  fontSize: "0.82rem",
  fontWeight: 800,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  whiteSpace: "normal",
  overflowWrap: "anywhere",
  lineHeight: 1.4,
}

const assignmentInboxCellStyle = {
  padding: "12px 14px",
  borderBottom: "1px solid #e5e7eb",
  verticalAlign: "middle",
  whiteSpace: "normal",
  overflowWrap: "anywhere",
  lineHeight: 1.5,
}

const assignmentInboxActionStyle = {
  display: "flex",
  gap: "8px",
  alignItems: "center",
  whiteSpace: "normal",
  flexWrap: "wrap",
}


export default function AssignmentsPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const queryParams = new URLSearchParams(location.search)
  const requestedClassId = queryParams.get("classId")
  const requestedRosterClassId = queryParams.get("sectionId")
  const requestedSection = queryParams.get("section")
  const isMasterWorkspace = queryParams.get("view") === "master"
  const requestedActiveClassId = isMasterWorkspace
    ? requestedClassId
    : requestedRosterClassId || requestedClassId

  const workspaceContentRef = useRef(null)
  const rosterSectionRef = useRef(null)
  const createSectionRef = useRef(null)
  const importSectionRef = useRef(null)
  const dingtalkSectionRef = useRef(null)
  const currentSectionRef = useRef(null)
  const pendingSectionScrollRef = useRef("")
  const assignmentCreatedTimerRef = useRef(null)

  const normalizedRole = String(user?.role || "").trim().toLowerCase()
  const isTeacherLikeRole = normalizedRole === "teacher" || normalizedRole === "admin"

  const [assignments, setAssignments] = useState([])
  const [classes, setClasses] = useState([])
  const [selectedClassId, setSelectedClassId] = useState("")
  const [teacherSection, setTeacherSection] = useState("current")

  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [availableFrom, setAvailableFrom] = useState("")
  const [dueDate, setDueDate] = useState("")
  const [submissionRequired, setSubmissionRequired] = useState(true)
  const [maxAttempts,setMaxAttempts]=useState("")
  const [pointsPossible, setPointsPossible] = useState("100")
  const [isPublished, setIsPublished] = useState(false)

  const [submissionText, setSubmissionText] = useState("")
  const [selectedAssignmentId, setSelectedAssignmentId] = useState("")
  const [selectedFiles, setSelectedFiles] = useState([])
  const [studentSubmissions, setStudentSubmissions] = useState([])
  const [submissionSaving, setSubmissionSaving] = useState(false)
  const [submissionSaved, setSubmissionSaved] = useState(false)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [assignmentCreatedMessage, setAssignmentCreatedMessage] = useState("")

  const [categories, setCategories] = useState([])
  const [subcategoriesByCategory, setSubcategoriesByCategory] = useState({})
  const [selectedCategoryId, setSelectedCategoryId] = useState("")
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState("")

  const [csvImportText, setCsvImportText] = useState("")
  const [csvImportResult, setCsvImportResult] = useState(null)
  const [csvImportLoading, setCsvImportLoading] = useState(false)
  const [dingtalkFormUrl, setDingtalkFormUrl] = useState("")
  const [dingtalkAssignmentId, setDingtalkAssignmentId] = useState("")
  const [dingtalkFiles, setDingtalkFiles] = useState([])
  const [dingtalkStudentByFile, setDingtalkStudentByFile] = useState({})
  const [dingtalkImportLoading, setDingtalkImportLoading] = useState(false)
  const [dingtalkImportResult, setDingtalkImportResult] = useState(null)
  const [dingtalkWebhookUrl, setDingtalkWebhookUrl] = useState("")
  const [dingtalkSigningSecret, setDingtalkSigningSecret] = useState("")
  const [dingtalkConfigured, setDingtalkConfigured] = useState(false)
  const [dingtalkWebhookHint, setDingtalkWebhookHint] = useState("")
  const [dingtalkSendAssignmentId, setDingtalkSendAssignmentId] = useState("")
  const [dingtalkSettingsSaving, setDingtalkSettingsSaving] = useState(false)
  const [dingtalkSending, setDingtalkSending] = useState(false)
  const [dingtalkConnectionError, setDingtalkConnectionError] = useState("")

  const [editingAssignmentId, setEditingAssignmentId] = useState("")
  const [editTitle, setEditTitle] = useState("")
  const [editDescription, setEditDescription] = useState("")
  const [editAvailableFrom, setEditAvailableFrom] = useState("")
  const [editDueDate, setEditDueDate] = useState("")
  const [editSubmissionRequired, setEditSubmissionRequired] = useState(true)
  const [editPointsPossible, setEditPointsPossible] = useState("100")
  const [editIsPublished, setEditIsPublished] = useState(false)
  const [editSaving, setEditSaving] = useState(false)

  const [classStudents, setClassStudents] = useState([])
  const [savingCohortId, setSavingCohortId] = useState(null)
  const [sectionCounts,setSectionCounts]=useState(null)
  const [rosterLoading, setRosterLoading] = useState(false)
  const [rosterSaving, setRosterSaving] = useState(false)
  const [rosterStudentName, setRosterStudentName] = useState("")
  const [rosterStudentEmail, setRosterStudentEmail] = useState("")
  const [rosterParentEmail, setRosterParentEmail] = useState("")
  const [rosterStudentId, setRosterStudentId] = useState("")

  const [deleteTargetAssignment, setDeleteTargetAssignment] = useState(null)
  const [duplicatingAssignmentId, setDuplicatingAssignmentId] = useState("")
  const [movingAssignmentId, setMovingAssignmentId] = useState("")
  const [deleteSaving, setDeleteSaving] = useState(false)
  const [assignmentCreating, setAssignmentCreating] = useState(false)

  function toNumber(value) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }

  function formatPercent(value) {
    return `${toNumber(value).toFixed(2)}%`
  }

  function formatDate(value) {
    if (!value) return "No due date"
    return displayAssignmentTime(value)
  }

  function resetTeacherFormState() {
    setSelectedCategoryId("")
    setSelectedSubcategoryId("")
    setTitle("")
    setDescription("")
    setAvailableFrom("")
    setDueDate("")
    setPointsPossible("100")
    setIsPublished(false)
    setCsvImportText("")
    setCsvImportResult(null)
  }

  function resetEditState() {
    setEditingAssignmentId("")
    setEditTitle("")
    setEditDescription("")
    setEditAvailableFrom("")
    setEditDueDate("")
    setEditPointsPossible("100")
    setEditIsPublished(false)
    setEditSaving(false)
  }

  function resetRosterFormState() {
    setRosterStudentName("")
    setRosterStudentEmail("")
    setRosterParentEmail("")
    setRosterStudentId("")
    setRosterSaving(false)
  }

  function getAssignmentSubmissionCount(assignment) {
    return toNumber(
      assignment?.submission_count ??
        assignment?.submissions_count ??
        assignment?.submitted_count ??
        assignment?.submittedCount ??
        0
    )
  }

  function getAssignmentGradedCount(assignment) {
    return toNumber(
      assignment?.graded_count ??
        assignment?.gradedCount ??
        assignment?.graded_submissions_count ??
        assignment?.gradedSubmissionsCount ??
        0
    )
  }

  function getAssignmentUngradedCount(assignment) {
    const explicitUngraded = assignment?.ungraded_count ?? assignment?.ungradedCount
    if (explicitUngraded !== null && explicitUngraded !== undefined && explicitUngraded !== "") {
      return toNumber(explicitUngraded)
    }

    const submissions = getAssignmentSubmissionCount(assignment)
    const graded = getAssignmentGradedCount(assignment)
    return Math.max(submissions - graded, 0)
  }

  function getAssignmentStatusLabel(assignment, classStudentTotal) {
    return assignmentProgress(assignment, classStudentTotal).status
  }

  function closeDeleteConfirmation() {
    if (deleteSaving) return
    setDeleteTargetAssignment(null)
  }

  function getTeacherSectionRef(sectionName) {
    if (sectionName === "roster") return rosterSectionRef
    if (sectionName === "create") return createSectionRef
    if (sectionName === "import") return importSectionRef
    if (sectionName === "dingtalk") return dingtalkSectionRef
    if (sectionName === "current") return currentSectionRef
    return workspaceContentRef
  }

  function openTeacherSection(sectionName) {
    if (!selectedClassId) return
    pendingSectionScrollRef.current = sectionName
    setTeacherSection(sectionName)
    setError("")
    setMessage("")
  }

  function loadAssignments() {
    return authFetch("/api/assignments")
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load assignments")
        return res.json()
      })
      .then((data) => {
        setAssignments(Array.isArray(data) ? data : [])
      })
  }

  function loadStudentAssignments() {
    if (!user?.email) {
      setAssignments([])
      return Promise.resolve()
    }

    return authFetch(`/api/students/${encodeURIComponent(user.email)}/assignments`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load student assignments")
        return res.json()
      })
      .then((data) => {
        setAssignments(Array.isArray(data) ? data : [])
      })
  }

  async function loadDingtalkSettings(classId) {
    setDingtalkConfigured(false)
    setDingtalkWebhookHint("")
    setDingtalkWebhookUrl("")
    setDingtalkSigningSecret("")
    setDingtalkSendAssignmentId("")
    setDingtalkConnectionError("")
    if (!classId) return
    const response = await authFetch(`/api/courses/${classId}/dingtalk`)
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || "Could not load DingTalk settings")
    setDingtalkConfigured(Boolean(data.configured))
    setDingtalkWebhookHint(data.webhookHint || "")
  }

  async function saveDingtalkSettings() {
    if (!selectedClassId || !dingtalkWebhookUrl.trim()) {
      setError("Paste the DingTalk group bot webhook first.")
      return
    }
    setDingtalkSettingsSaving(true)
    setError("")
    setMessage("")
    setDingtalkConnectionError("")
    try {
      const response = await authFetch(`/api/courses/${requestedRosterClassId || selectedClassId}/dingtalk`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ webhookUrl: dingtalkWebhookUrl.trim(), signingSecret: dingtalkSigningSecret.trim() }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "Could not save DingTalk settings")
      setDingtalkConfigured(true)
      setDingtalkWebhookHint(`••••${dingtalkWebhookUrl.trim().slice(-8)}`)
      setDingtalkWebhookUrl("")
      setDingtalkSigningSecret("")
      setMessage("This class is now connected to its DingTalk group.")
    } catch (err) {
      const errorMessage = err.message || "Could not save DingTalk settings"
      setError(errorMessage)
      setDingtalkConnectionError(errorMessage)
    } finally {
      setDingtalkSettingsSaving(false)
    }
  }

  async function sendAssignmentToDingtalk() {
    if (!dingtalkSendAssignmentId) {
      setError("Choose the assignment to send.")
      return
    }
    const assignment = teacherAssignments.find((item) => String(item.id) === String(dingtalkSendAssignmentId))
    if (!window.confirm(`Send “${assignment?.title || "this assignment"}” to the DingTalk class group?`)) return
    setDingtalkSending(true)
    setError("")
    setMessage("")
    try {
      const response = await authFetch(`/api/assignments/${dingtalkSendAssignmentId}/send-to-dingtalk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sectionId: requestedRosterClassId || selectedClassId }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "Could not send to DingTalk")
      setMessage(data.message || "Assignment sent to DingTalk.")
    } catch (err) {
      setError(err.message || "Could not send to DingTalk")
    } finally {
      setDingtalkSending(false)
    }
  }

  function loadStudentSubmissions() {
    if (!user?.email) {
      setStudentSubmissions([])
      return Promise.resolve()
    }

    return authFetch(`/api/students/${encodeURIComponent(user.email)}/submissions`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load student submissions")
        return res.json()
      })
      .then((data) => {
        setStudentSubmissions(Array.isArray(data) ? data : [])
      })
  }

  function loadClassStudents(classId) {
    if (!classId) {
      setClassStudents([])
      return Promise.resolve([])
    }

    setRosterLoading(true)

    return authFetch(`/api/class-roster/${classId}?scope=${isMasterWorkspace ? "all" : "section"}`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load class roster")
        return res.json()
      })
      .then((data) => {
        const nextStudents = Array.isArray(data)
          ? data
          : Array.isArray(data?.students)
            ? data.students
            : []
        setClassStudents(nextStudents)
        return nextStudents
      })
      .finally(() => {
        setRosterLoading(false)
      })
  }

  function loadCategoriesForClass(classId) {
    if (!classId) {
      setCategories([])
      setSubcategoriesByCategory({})
      setSelectedCategoryId("")
      setSelectedSubcategoryId("")
      return Promise.resolve()
    }

    return authFetch(`/api/courses/${classId}/categories`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load grading categories")
        return res.json()
      })
      .then((data) => {
        const nextCategories = Array.isArray(data) ? data : []
        setCategories(nextCategories)
        setSelectedCategoryId("")
        setSelectedSubcategoryId("")

        if (nextCategories.length === 0) {
          setSubcategoriesByCategory({})
          return undefined
        }

        return Promise.all(
          nextCategories.map((category) =>
            authFetch(`/api/categories/${category.id}/subcategories`)
              .then((res) => {
                if (!res.ok) throw new Error(`Failed to load subcategories for category ${category.id}`)
                return res.json()
              })
              .then((subcategories) => ({
                categoryId: category.id,
                subcategories: Array.isArray(subcategories) ? subcategories : [],
              }))
          )
        ).then((results) => {
          const nextMap = {}
          results.forEach((result) => {
            nextMap[result.categoryId] = result.subcategories
          })
          setSubcategoriesByCategory(nextMap)
        })
      })
  }

  function loadClasses() {
    return authFetch("/api/classes")
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load classes")
        return res.json()
      })
      .then((data) => {
        const safeClasses = Array.isArray(data) ? data : []
        // The authenticated /api/classes endpoint already applies the complete
        // teacher-course visibility rules. Trust that server-filtered list so
        // approved courses are not removed again by a narrower browser check.
        const visibleClasses = safeClasses

        setClasses(visibleClasses)

        const requestedClassExists =
          requestedActiveClassId &&
          visibleClasses.some((classItem) => String(classItem.id) === String(requestedActiveClassId))

        const selectedStillExists =
          selectedClassId && visibleClasses.some((classItem) => String(classItem.id) === String(selectedClassId))

        if (requestedClassExists && String(selectedClassId) !== String(requestedActiveClassId)) {
          const validRequestedSection = ["roster", "create", "import", "dingtalk", "current", "student-work"].includes(String(requestedSection || ""))
            ? String(requestedSection)
            : "current"

          setSelectedClassId(String(requestedActiveClassId))
          setTeacherSection(validRequestedSection)
          pendingSectionScrollRef.current = validRequestedSection
          return Promise.all([loadCategoriesForClass(String(requestedActiveClassId)), loadClassStudents(String(requestedActiveClassId)), loadDingtalkSettings(String(requestedActiveClassId))])
        }

        if (selectedClassId && !selectedStillExists) {
          setSelectedClassId("")
          setCategories([])
          setSubcategoriesByCategory({})
          setSelectedCategoryId("")
          setSelectedSubcategoryId("")
          setClassStudents([])
          resetTeacherFormState()
          resetEditState()
          resetRosterFormState()
          setDeleteTargetAssignment(null)
        }

        if (!selectedStillExists && visibleClasses.length > 0) {
          const firstClassId = requestedClassExists
            ? String(requestedActiveClassId)
            : String(visibleClasses[0].id)
          const validRequestedSection = ["roster", "create", "import", "dingtalk", "current", "student-work"].includes(String(requestedSection || ""))
            ? String(requestedSection)
            : "current"

          setSelectedClassId(firstClassId)
          setTeacherSection(validRequestedSection)
          pendingSectionScrollRef.current = validRequestedSection
          return Promise.all([loadCategoriesForClass(firstClassId), loadClassStudents(firstClassId), loadDingtalkSettings(firstClassId)])
        }

        return undefined
      })
  }

  function loadPage() {
    setLoading(true)
    setError("")
    setMessage("")

    const requests = isTeacherLikeRole
      ? [loadAssignments(), loadClasses()]
      : [loadStudentAssignments(), loadStudentSubmissions()]

    Promise.all(requests)
      .catch((err) => {
        setError(err.message || "Failed to load page")
      })
      .finally(() => {
        setLoading(false)
      })
  }

  useEffect(() => {
    loadPage()

    return () => {
      if (assignmentCreatedTimerRef.current) {
        window.clearTimeout(assignmentCreatedTimerRef.current)
      }
    }
  }, [isTeacherLikeRole, user?.email, user?.id])

  function showAssignmentCreatedMessage() {
    if (assignmentCreatedTimerRef.current) {
      window.clearTimeout(assignmentCreatedTimerRef.current)
    }

    setAssignmentCreatedMessage("Assignment created successfully")
    assignmentCreatedTimerRef.current = window.setTimeout(() => {
      setAssignmentCreatedMessage("")
      assignmentCreatedTimerRef.current = null
    }, 4000)
  }

  useEffect(() => {
    if (!requestedActiveClassId) return

    const requestedClassExists = classes.some((classItem) => String(classItem.id) === String(requestedActiveClassId))

    if (!requestedClassExists) return

    const validRequestedSection = ["roster", "create", "import", "dingtalk", "current", "student-work"].includes(String(requestedSection || ""))
      ? String(requestedSection)
      : "current"

    if (String(selectedClassId) !== String(requestedActiveClassId)) {
      setSelectedClassId(String(requestedActiveClassId))
      loadCategoriesForClass(String(requestedActiveClassId))
      loadClassStudents(String(requestedActiveClassId))
      loadDingtalkSettings(String(requestedActiveClassId))
    }

    setTeacherSection(validRequestedSection)
    pendingSectionScrollRef.current = validRequestedSection
  }, [requestedActiveClassId, requestedSection, classes])

  useEffect(() => {
    if (!selectedClassId) {
      pendingSectionScrollRef.current = ""
      return
    }

    if (!pendingSectionScrollRef.current) return

    const targetSectionName = pendingSectionScrollRef.current
    const targetRef = getTeacherSectionRef(targetSectionName)

    const timeoutId = window.setTimeout(() => {
      targetRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
      pendingSectionScrollRef.current = ""
    }, 0)

    return () => window.clearTimeout(timeoutId)
  }, [teacherSection, selectedClassId])

  async function handleSetupKduStructure() {
    if (!selectedClassId) {
      setError("Select a class before setting up KDU structure.")
      return
    }

    const confirmed = window.confirm(
      "Set up the default KDU learning categories and evidence tiers for this class?"
    )

    if (!confirmed) return

    setLoading(true)
    setError("")
    setMessage("Setting up KDU structure...")

    try {
      const response = await authFetch(
        `/api/courses/${selectedClassId}/setup-kdu-assessment-structure`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
        }
      )

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(data?.error || "Failed to set up KDU structure")
      }

      await loadCategoriesForClass(selectedClassId)
      setMessage("KDU learning categories and evidence tiers are ready.")
    } catch (err) {
      setError(err.message || "Failed to set up KDU structure")
    } finally {
      setLoading(false)
    }
  }

  function handleTeacherClassChange(e) {
    const nextValue = e.target.value
    const selectingMaster = nextValue.startsWith("master:")
    const nextClassId = selectingMaster ? nextValue.slice("master:".length) : nextValue
    const nextClass = classes.find((classItem) => String(classItem.id) === String(nextClassId))
    const nextContentClassId = nextClass?.content_course_id || nextClassId

    setSelectedClassId(nextClassId)
    window.localStorage.setItem("super-lms-last-course-id", String(nextClassId))
    setError("")
    setMessage("")
    resetTeacherFormState()
    resetEditState()
    resetRosterFormState()
    setDeleteTargetAssignment(null)
    pendingSectionScrollRef.current = ""

    const nextQuery = new URLSearchParams()
    nextQuery.set("classId", String(nextContentClassId))
    nextQuery.set("section", teacherSection)
    if (selectingMaster) {
      nextQuery.set("view", "master")
      setClassStudents([])
    } else {
      nextQuery.set("sectionId", String(nextClassId))
    }
    navigate(`/assignments?${nextQuery.toString()}`, { replace: true })

    const classRequests = selectingMaster
      ? [loadCategoriesForClass(nextContentClassId)]
      : [loadCategoriesForClass(nextClassId), loadClassStudents(nextClassId), loadDingtalkSettings(nextClassId)]

    Promise.all(classRequests).catch((err) => {
      setError(err.message || "Failed to load class data")
    })
  }

  function createAssignment(e) {
    e.preventDefault()

    if (assignmentCreating) return

    if (!selectedClassId || !title.trim() || !user?.id) {
      setError("Missing required fields")
      return
    }

    if (!selectedSubcategoryId) {
      setError("Select an evidence tier for this assignment")
      return
    }

    if (availableFrom && dueDate && availableFrom > dueDate) {
      setError("Available From must be on or before the Due Date")
      return
    }

    if (!Number.isFinite(Number(pointsPossible)) || Number(pointsPossible) <= 0) {
      setError("Points Possible must be greater than 0")
      return
    }

    setError("")
    setMessage("")
    setAssignmentCreating(true)

    authFetch(`/api/assignments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        class_id: Number(selectedClassId),
        cohort_id: isMasterWorkspace ? null : Number(selectedClassId),
        teacher_id: user.id,
        title: title.trim(),
        description: sanitizeRichText(description),
        available_from: assignmentInstant(availableFrom),
        due_date: assignmentInstant(dueDate),
        points_possible: Number(pointsPossible),
        submission_required: submissionRequired,
        max_attempts:maxAttempts===""?null:Number(maxAttempts),
        is_published: isPublished,
        subcategory_id: Number(selectedSubcategoryId),
      }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || "Failed to create assignment")
        return data
      })
      .then((data) => {
        if (!data.id) throw new Error("Assignment was created but could not be opened")
        navigate(
          `/assignments/${data.id}/edit?sectionId=${encodeURIComponent(selectedClassId)}`
        )
      })
      .catch((err) => {
        setError(err.message || "Failed to create assignment")
      })
      .finally(() => {
        setAssignmentCreating(false)
      })
  }

  function importAssignmentsFromCsv() {
    if (!selectedClassId) {
      setError("Select a class before importing CSV")
      return
    }

    if (!csvImportText.trim()) {
      setError("Paste assignment CSV text before importing")
      return
    }

    setCsvImportLoading(true)
    setError("")
    setMessage("")
    setCsvImportResult(null)

    authFetch(`/api/assignments/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        class_id: Number(selectedClassId),
        cohort_id: isMasterWorkspace ? null : Number(selectedClassId),
        teacher_id: user?.id || null,
        csvText: csvImportText,
      }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || "Failed to import assignments")
        return data
      })
      .then((data) => {
        setCsvImportResult(data)
        setMessage(
          `CSV import complete. Created ${data.createdCount || 0}, skipped ${
            data.skippedCount || 0
          }, errors ${data.errorCount || 0}.`
        )
        if ((data.errorCount || 0) === 0) setCsvImportText("")
        return loadAssignments()
      })
      .catch((err) => {
        setError(err.message || "Failed to import assignments")
      })
      .finally(() => {
        setCsvImportLoading(false)
      })
  }

  function selectDingtalkFiles(event) {
    setDingtalkFiles(Array.from(event.target.files || []))
    setDingtalkStudentByFile({})
    setDingtalkImportResult(null)
  }

  async function importDingtalkSubmissions() {
    if (!dingtalkAssignmentId) {
      setError("Select the Super-LMS assignment for these DingTalk files.")
      return
    }
    if (dingtalkFiles.length === 0) {
      setError("Choose at least one assignment file downloaded from DingTalk.")
      return
    }

    const mappings = dingtalkFiles.map((file, fileIndex) => ({
      fileIndex,
      studentEmail: String(dingtalkStudentByFile[fileIndex] || "").trim().toLowerCase(),
      originalName: file.name,
    }))
    if (mappings.some((mapping) => !mapping.studentEmail)) {
      setError("Match every DingTalk file to a student before importing.")
      return
    }

    const formData = new FormData()
    dingtalkFiles.forEach((file) => formData.append("attachments", file))
    formData.append("mappings", JSON.stringify(mappings))
    formData.append("sectionId", String(requestedRosterClassId || selectedClassId))
    setDingtalkImportLoading(true)
    setDingtalkImportResult(null)
    setError("")
    setMessage("")

    try {
      const response = await authFetch(`/api/assignments/${dingtalkAssignmentId}/teacher-dingtalk-import`, {
        method: "POST",
        body: formData,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "Failed to import DingTalk submissions")
      setDingtalkImportResult(data)
      setMessage(`DingTalk import complete: ${data.importedCount || 0} file(s) loaded into Super-LMS.`)
      setDingtalkFiles([])
      setDingtalkStudentByFile({})
      await loadAssignments()
    } catch (err) {
      setError(err.message || "Failed to import DingTalk submissions")
    } finally {
      setDingtalkImportLoading(false)
    }
  }

  function beginEditAssignment(assignment) {
    setEditingAssignmentId(String(assignment.id))
    setEditTitle(assignment.title || "")
    setEditDescription(assignment.description || "")
    setEditAvailableFrom(beijingDateTime(assignment.available_from))
    setEditDueDate(beijingDateTime(assignment.due_date))
    setEditPointsPossible(String(assignment.points_possible || 100))
    setEditSubmissionRequired(assignment.submission_required !== false)
    setEditIsPublished(assignment.is_published === true)
    setError("")
    setMessage("")
    setDeleteTargetAssignment(null)
  }

  async function moveAssignment(assignmentId, direction) {
    if (!assignmentId || !["up", "down"].includes(direction)) {
      setError("Valid assignment and move direction are required.")
      setMessage("")
      return
    }

    try {
      setMovingAssignmentId(`${assignmentId}-${direction}`)
      setError("")
      setMessage("")

      const response = await authFetch(`/api/assignments/${assignmentId}/reorder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ direction }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || "Failed to reorder assignment")
      }

      setMessage(
        data.moved
          ? `Assignment moved ${direction}.`
          : data.reason || "Assignment order unchanged."
      )

      await loadAssignments()
    } catch (err) {
      setError(err.message || "Failed to reorder assignment")
    } finally {
      setMovingAssignmentId("")
    }
  }

  async function duplicateAssignment(assignment) {
    const assignmentId = Number(assignment?.id || 0)
    const currentTitle = String(assignment?.title || "Assignment").trim()
    const defaultTitle = currentTitle.endsWith(" Copy") ? `${currentTitle} 2` : `${currentTitle} Copy`

    if (!assignmentId) {
      setError("Valid assignment is required.")
      return
    }

    const requestedTitle = window.prompt("New duplicated assignment name:", defaultTitle)

    if (requestedTitle === null) return

    const title = String(requestedTitle || "").trim()

    if (!title) {
      setError("Duplicated assignment name is required.")
      return
    }

    const confirmed = window.confirm(
      `Duplicate assignment "${currentTitle}" as "${title}"?\n\nThis will copy the assignment details and exam sections.\n\nIt will not copy student submissions, grades, rubric scores, feedback, or student work.`
    )

    if (!confirmed) return

    try {
      setDuplicatingAssignmentId(String(assignmentId))
      setError("")
      setMessage("")

      const response = await authFetch(`/api/assignments/${assignmentId}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || "Failed to duplicate assignment")
      }

      setMessage(
        `Assignment duplicated: ${data.assignment?.title || title}. Copied ${data.copied?.assignment_sections || 0} exam section${data.copied?.assignment_sections === 1 ? "" : "s"}.`
      )

      await loadAssignments()
    } catch (err) {
      setError(err.message || "Failed to duplicate assignment")
    } finally {
      setDuplicatingAssignmentId("")
    }
  }

  function openEditAssignmentPage(assignmentId) {
    navigate(`/assignments/${assignmentId}/edit?sectionId=${encodeURIComponent(selectedClassId)}`)
  }

  function openGradeAssignmentPage(assignmentId) {
    if (assignmentId) navigate(`/assignments/${assignmentId}/grade?sectionId=${isMasterWorkspace ? "all" : encodeURIComponent(requestedRosterClassId || selectedClassId)}`)
  }

  function saveEditedAssignment(assignmentId) {
    if (!String(editTitle || "").trim()) {
      setError("Assignment title is required")
      return
    }

    if (editAvailableFrom && editDueDate && editAvailableFrom > editDueDate) {
      setError("Available From must be on or before the Due Date")
      return
    }


    if (!Number.isFinite(Number(editPointsPossible)) || Number(editPointsPossible) <= 0) {
      setError("Points Possible must be greater than 0")
      return
    }

    setEditSaving(true)
    setError("")
    setMessage("")

    authFetch(`/api/assignments/${assignmentId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: String(editTitle || "").trim(),
        description: sanitizeRichText(editDescription),
        available_from: assignmentInstant(editAvailableFrom),
        due_date: assignmentInstant(editDueDate),
        points_possible: Number(editPointsPossible),
        submission_required: editSubmissionRequired,
        is_published: editIsPublished,
      }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || "Failed to update assignment")
        return data
      })
      .then((data) => {
        setMessage(
          `Assignment updated successfully.${
            data.calculated_weight !== null && data.calculated_weight !== undefined
              ? ` Calculated assignment weight: ${formatPercent(data.calculated_weight)}`
              : ""
          }`
        )
        resetEditState()
        return loadAssignments()
      })
      .catch((err) => {
        setError(err.message || "Failed to update assignment")
      })
      .finally(() => {
        setEditSaving(false)
      })
  }

  async function beginDeleteAssignment(assignment) {
    const assignmentId = Number(assignment?.id || 0)
    const assignmentTitle = String(assignment?.title || "this assignment")

    if (!assignmentId) {
      setError("Valid assignment is required.")
      setMessage("")
      return
    }

    const confirmed = window.confirm(
      `Delete assignment "${assignmentTitle}"?\n\nThis will remove the assignment from this class.`
    )

    if (!confirmed) return

    try {
      setDeleteSaving(true)
      setDeleteTargetAssignment(null)
      setError("")
      setMessage("")

      const response = await authFetch(`/api/assignments/${assignmentId}`, {
        method: "DELETE",
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(data.error || "Failed to delete assignment")
      }

      if (String(editingAssignmentId) === String(assignmentId)) resetEditState()

      setMessage(`Assignment deleted: ${data.deleted?.title || assignmentTitle}`)
      await loadAssignments()
    } catch (err) {
      setError(err.message || "Failed to delete assignment")
    } finally {
      setDeleteSaving(false)
    }
  }

  function confirmDeleteAssignment() {
    if (!deleteTargetAssignment) return

    setDeleteSaving(true)
    setError("")
    setMessage("")

    authFetch(`/api/assignments/${deleteTargetAssignment.id}`, {
      method: "DELETE",
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || "Failed to delete assignment")
        return data
      })
      .then(() => {
        if (String(editingAssignmentId) === String(deleteTargetAssignment.id)) resetEditState()
        const deletedTitle = deleteTargetAssignment.title
        setDeleteTargetAssignment(null)
        setMessage(`Assignment deleted: ${deletedTitle}`)
        return loadAssignments()
      })
      .catch((err) => {
        setError(err.message || "Failed to delete assignment")
      })
      .finally(() => {
        setDeleteSaving(false)
      })
  }

  function addStudentToRoster(e) {
    e.preventDefault()

    if (!selectedClassId) {
      setError("Select a class before adding a student")
      return
    }

    if (!String(rosterStudentName || "").trim()) {
      setError("Student name is required")
      return
    }

    if (!String(rosterStudentEmail || "").trim()) {
      setError("Student email is required")
      return
    }

    setRosterSaving(true)
    setError("")
    setMessage("")

    authFetch(`/api/classes/${requestedRosterClassId || selectedClassId}/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        student_name: String(rosterStudentName || "").trim(),
        student_email: String(rosterStudentEmail || "").trim().toLowerCase(),
        parent_email: String(rosterParentEmail || "").trim().toLowerCase(),
        student_id: String(rosterStudentId || "").trim(),
      }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || "Failed to add student to class")
        return data
      })
      .then((data) => {
        resetRosterFormState()
        setMessage(
          `Student added to ${data.className || selectedClassName || `Class ${selectedClassId}`}. Roster is ready for grading.`
        )
        return loadClassStudents(requestedRosterClassId || selectedClassId)
      })
      .catch((err) => {
        setError(err.message || "Failed to add student to class")
      })
      .finally(() => {
        setRosterSaving(false)
      })
  }

  function submitAssignment(e) {
    e.preventDefault()

    if (submissionSaving || submissionSaved) return
    if (assignments.find(a => String(a.id) === String(selectedAssignmentId))?.submission_required === false) { setError("No submission required. Your teacher enters the mark."); return }

    if (!selectedAssignmentId || !user?.name || !user?.email) {
      setError("Select an assignment")
      return
    }

    if (!submissionText.trim() && selectedFiles.length === 0) {
      setError("Enter submission text or choose files")
      return
    }

    setError("")
    setMessage("")
    setSubmissionSaving(true)

    const formData = new FormData()
    formData.append("assignment_id", String(Number(selectedAssignmentId)))
    formData.append("student_name", user.name)
    formData.append("student_email", user.email)
    formData.append("content", submissionText.trim())

    selectedFiles.forEach((file) => {
      formData.append("attachments", file)
    })

    authFetch(`/api/submissions`, {
      method: "POST",
      body: formData,
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || "Failed to submit assignment")
        return data
      })
      .then(() => {
        setSubmissionSaved(true)
        setSubmissionText("")
        setSelectedFiles([])
        const fileInput = document.getElementById("submission-file-input")
        if (fileInput) fileInput.value = ""
        setMessage("Submission saved successfully")
        return loadStudentSubmissions()
      })
      .catch((err) => {
        setError(err.message || "Failed to submit assignment")
      })
      .finally(() => {
        setSubmissionSaving(false)
      })
  }

  const selectedCategory = useMemo(() => {
    return categories.find((category) => String(category.id) === String(selectedCategoryId)) || null
  }, [categories, selectedCategoryId])

  const availableSubcategories = useMemo(() => {
    return selectedCategoryId ? subcategoriesByCategory[selectedCategoryId] || [] : []
  }, [selectedCategoryId, subcategoriesByCategory])

  const selectedSubcategory = useMemo(() => {
    return (
      availableSubcategories.find((subcategory) => String(subcategory.id) === String(selectedSubcategoryId)) ||
      null
    )
  }, [availableSubcategories, selectedSubcategoryId])

  const previewCalculatedWeight = useMemo(() => {
    if (!selectedCategory || !selectedSubcategory) return null
    return (
      (toNumber(selectedCategory.weight_percent) *
        toNumber(selectedSubcategory.weight_percent_of_parent)) /
      100
    )
  }, [selectedCategory, selectedSubcategory])

  const selectedClassName = useMemo(() => {
    const selectedClass = classes.find((item) => String(item.id) === String(selectedClassId))

    if (isMasterWorkspace && selectedClass) {
      const courseGroup = findCourseGroup(classes, selectedClass.id)
      if (courseGroup?.isMultiSection) return `${courseGroup.masterTitle} Master Class`
    }

    return selectedClass?.class_name || selectedClass?.title || ""
  }, [classes, isMasterWorkspace, selectedClassId])

  const selectedContentClassId = useMemo(() => {
    const selectedClass = classes.find((item) => String(item.id) === String(selectedClassId))
    return selectedClass?.content_course_id || selectedClassId
  }, [classes, selectedClassId])

  const courseGroups = useMemo(() => groupCoursesByMaster(classes), [classes])
  const classSelectorValue = isMasterWorkspace
    ? `master:${selectedContentClassId}`
    : selectedClassId

  useEffect(() => {
    let active=true;
    setSectionCounts(null);
    if(!selectedClassId)return;
    authFetch(`/api/classes/${selectedClassId}/assignment-counts?scope=${isMasterWorkspace ? 'all' : 'section'}`)
      .then(async res=>{const data=await res.json();if(!res.ok)throw new Error(data.error);return data;})
      .then(data=>{if(active)setSectionCounts(data);})
      .catch(error=>{if(active)setError(error.message);});
    return ()=>{active=false;};
  },[selectedClassId,isMasterWorkspace,assignments]);

  async function changeAssignmentCohort(assignment, value) {
    setSavingCohortId(assignment.id);
    setError("");
    try {
      const response = await authFetch(`/api/assignments/${assignment.id}/cohort`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cohort_id: value === "all" ? null : Number(value) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save assignment audience.");
      await loadAssignments();
      setMessage(value === "all"
        ? `“${assignment.title}” is now shared in the Master Class and all cohorts. The same assignment, files, rubric, submissions and marks are preserved. ${assignment.is_published ? "It is published for students in all cohorts." : "It remains a draft until published."}`
        : "Assignment audience saved. Existing submissions and marks are preserved.");
    } catch (error) { setError(error.message); } finally { setSavingCohortId(null); }
  }

  const teacherAssignments = useMemo(() => {
    const safeAssignments = Array.isArray(assignments) ? assignments : []
    if (!selectedContentClassId) return []
    return safeAssignments.filter((assignment) => String(assignment.class_id) === String(selectedContentClassId) && (isMasterWorkspace || !assignment.cohort_id || String(assignment.cohort_id) === String(selectedClassId))).map(assignment => {const counts=sectionCounts?.assignments?.find(row=>String(row.id)===String(assignment.id));return {...assignment,roster_count:counts?.roster_count,submission_count:counts?.submission_count ?? 0,graded_count:counts?.graded_count ?? 0,ungraded_count:counts?.ungraded_count ?? 0,not_submitted_count:counts?.not_submitted_count ?? 0};})
  }, [assignments, selectedContentClassId, selectedClassId, isMasterWorkspace, sectionCounts])

  const classHasCategories = categories.length > 0
  const classHasAssignments = teacherAssignments.length > 0
  const classStudentCount = Array.isArray(classStudents) ? classStudents.length : 0

  const teacherAssignmentStatusSummary = useMemo(() => {
    return {
      readyToGrade: teacherAssignments.filter(
        (assignment) => getAssignmentStatusLabel(assignment, classStudentCount) === "Ready to Grade"
      ).length,
      noSubmissions: teacherAssignments.filter(
        (assignment) => getAssignmentStatusLabel(assignment, classStudentCount) === "No Submissions"
      ).length,
      completed: teacherAssignments.filter(
        (assignment) => getAssignmentStatusLabel(assignment, classStudentCount) === "Completed"
      ).length,
      rosterNeeded: teacherAssignments.filter(
        (assignment) => getAssignmentStatusLabel(assignment, classStudentCount) === "Roster Needed"
      ).length,
    }
  }, [teacherAssignments, classStudentCount])

  const teacherAssignmentInboxItems = useMemo(() => {
    return teacherAssignments
      .map((assignment) => {
        const statusLabel = getAssignmentStatusLabel(assignment, classStudentCount)
        const submissions = getAssignmentSubmissionCount(assignment)
        const graded = getAssignmentGradedCount(assignment)
        const ungraded = getAssignmentUngradedCount(assignment)
        const missing = assignmentProgress(assignment, classStudentCount).missing

        return {
          assignment,
          statusLabel,
          submissions,
          graded,
          ungraded,
          missing,
        }
      })
      .filter((item) => item.statusLabel === "Ready to Grade" || item.statusLabel === "No Submissions" || item.statusLabel === "In Progress")
      .sort((a, b) => {
        const priority = {
          "Ready to Grade": 1,
          "In Progress": 2,
          "No Submissions": 3,
        }

        const aPriority = priority[a.statusLabel] || 9
        const bPriority = priority[b.statusLabel] || 9

        if (aPriority !== bPriority) return aPriority - bPriority
        return b.ungraded - a.ungraded
      })
      .slice(0, 6)
  }, [teacherAssignments, classStudentCount])

  const teacherSectionButtonStyle = (sectionName) => ({
    width: "100%",
    textAlign: "left",
    padding: "12px 14px",
    borderRadius: "10px",
    border: "1px solid #d7dce5",
    background: teacherSection === sectionName ? "#eef2f7" : "#ffffff",
    fontWeight: teacherSection === sectionName ? "800" : "600",
    cursor: selectedClassId ? "pointer" : "not-allowed",
    opacity: selectedClassId ? 1 : 0.65,
  })

  return (
    <div className="page">
      <div style={{ marginBottom: "12px" }}>
        <ActionButton quiet onClick={() => navigate(isTeacherLikeRole ? "/dashboard" : "/student")}>
          {isTeacherLikeRole ? "← Back to Dashboard" : "← Back to Student Dashboard"}
        </ActionButton>
      </div>

      <h1>Assignments</h1>
      {isTeacherLikeRole && (
        <SectionHeader
          title="My Teacher Workspace"
          subtitle="Past-due notices show only the selected course or class and students who still need approval."
          action={normalizedRole === "admin" ? (
            <ActionButton quiet onClick={() => navigate("/admin")}>Open Admin View</ActionButton>
          ) : null}
        />
      )}
      {isTeacherLikeRole && selectedClassId && <LateSubmissionAlerts key={`${selectedClassId}:${isMasterWorkspace}`} classId={isMasterWorkspace ? selectedContentClassId : selectedClassId} masterView={isMasterWorkspace} />}

      {error ? <NoticeBox type="error">{error}</NoticeBox> : null}
      {message ? <NoticeBox>{message}</NoticeBox> : null}

      {isTeacherLikeRole ? (
        <>
          {selectedClassId && deleteTargetAssignment ? (
            <div
              style={{
                border: "1px solid #d1a1a1",
                borderRadius: "14px",
                padding: "18px",
                background: "#fff8f8",
                marginBottom: "20px",
                boxShadow: "0 1px 2px rgba(16, 24, 40, 0.04)",
              }}
            >
              <SectionHeader
                title="Confirm Delete Assignment"
                subtitle="This keeps deletion intentional and teacher-safe before anything is removed."
              />

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto",
                  gap: "16px",
                  alignItems: "start",
                }}
              >
                <div style={{ display: "grid", gap: "10px", fontSize: "0.95rem", lineHeight: 1.5 }}>
                  <div>
                    You are deleting <strong>{deleteTargetAssignment.title}</strong>.
                  </div>
                  <div>
                    <strong>Due date:</strong> {formatDate(deleteTargetAssignment.due_date)}
                  </div>
                  <div>
                    <strong>Assessment Pathway:</strong> {deleteTargetAssignment.category_name || "Not linked"}
                  </div>
                  <div>
                    <strong>Evidence Tier:</strong> {deleteTargetAssignment.subcategory_name || "Not linked"}
                  </div>
                  <div style={{ color: "#4b5563" }}>
                    This removes the assignment from the class assignment list.
                  </div>
                </div>

                <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                  <ActionButton quiet onClick={closeDeleteConfirmation} disabled={deleteSaving}>
                    Cancel
                  </ActionButton>
                  <DangerActionButton onClick={confirmDeleteAssignment} disabled={deleteSaving}>
                    {deleteSaving ? "Deleting..." : "Confirm Delete"}
                  </DangerActionButton>
                </div>
              </div>
            </div>
          ) : null}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
              gap: "16px",
              marginBottom: "24px",
            }}
          >
            <SummaryCard label="Classes" value={classes.length} helper="Teacher-facing class list." />
            <SummaryCard
              label="Selected Class"
              value={selectedClassId ? "1" : "0"}
              helper={selectedClassId ? selectedClassName || `Class ${selectedClassId}` : "Choose a class to begin"}
            />
            <SummaryCard
              label="Students"
              value={selectedClassId ? classStudentCount : 0}
              helper={selectedClassId ? "Roster count for selected class." : "Select a class to load roster."}
            />
            <SummaryCard
              label="Assignments"
              value={selectedClassId ? teacherAssignments.length : assignments.length}
              helper="Assignments currently loaded."
            />
            <SummaryCard
              label="Categories"
              value={selectedClassId ? categories.length : 0}
              helper="Grading categories for assignment linking."
            />
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "260px minmax(0, 1fr)",
              gap: "20px",
              alignItems: "start",
              maxWidth: "1280px",
            }}
          >
            <div
              style={{
                border: "1px solid #d7dce5",
                borderRadius: "14px",
                padding: "18px",
                background: "#ffffff",
                position: "sticky",
                top: "24px",
                boxShadow: "0 1px 2px rgba(16, 24, 40, 0.04)",
              }}
            >
              <h2 style={{ marginTop: 0, marginBottom: "14px", fontSize: "1.2rem" }}>
                Assignment Tools
              </h2>

              <InputBlock label="Class">
                <select
                  value={classSelectorValue}
                  onChange={handleTeacherClassChange}
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    padding: "10px 12px",
                    borderRadius: "10px",
                    border: "1px solid #d7dce5",
                    background: "#ffffff",
                    font: "inherit",
                  }}
                >
                  <option value="">Select class</option>
                  {courseGroups.map((courseGroup) =>
                    courseGroup.isMultiSection ? (
                      <optgroup key={courseGroup.key} label={courseGroup.masterTitle}>
                        <option value={`master:${courseGroup.contentCourse.id}`}>
                          {courseGroup.masterTitle} Master Class
                        </option>
                        {courseGroup.sections.map((section) => (
                          <option key={section.id} value={section.id}>
                            {section.normalized_title}
                          </option>
                        ))}
                      </optgroup>
                    ) : (
                      <option key={courseGroup.key} value={courseGroup.contentCourse.id}>
                        {courseGroup.contentCourse.class_name || courseGroup.contentCourse.title || `Class ${courseGroup.contentCourse.id}`}
                      </option>
                    )
                  )}
                </select>
              </InputBlock>

              <div style={{ marginTop: "18px", marginBottom: "10px", fontWeight: 800 }}>Workspace</div>

              <div style={{ display: "grid", gap: "10px" }}>
                <button type="button" style={teacherSectionButtonStyle("roster")} onClick={() => openTeacherSection("roster")} disabled={!selectedClassId || isMasterWorkspace} title={isMasterWorkspace ? "Choose a lettered section to work with its roster." : ""}>
                  Roster UI
                </button>
                <button type="button" style={teacherSectionButtonStyle("create")} onClick={() => openTeacherSection("create")} disabled={!selectedClassId}>
                  Create Assignment
                </button>
                <button type="button" style={teacherSectionButtonStyle("import")} onClick={() => openTeacherSection("import")} disabled={!selectedClassId}>
                  Assignment CSV Import
                </button>
                <button type="button" style={teacherSectionButtonStyle("dingtalk")} onClick={() => openTeacherSection("dingtalk")} disabled={!selectedClassId || isMasterWorkspace} title={isMasterWorkspace ? "Choose a lettered section before using DingTalk." : ""}>
                  DingTalk Send / Upload
                </button>
                <button
                  type="button"
                  style={teacherSectionButtonStyle("emergency")}
                  onClick={() => navigate("/import-emergency-assignment")}
                >
                  Import from Emergency Assignment
                </button>
                <button type="button" style={teacherSectionButtonStyle("student-work")} onClick={() => openTeacherSection("student-work")} disabled={!selectedClassId}>
                  Grade One Student
                </button>
                <button type="button" style={teacherSectionButtonStyle("current")} onClick={() => openTeacherSection("current")} disabled={!selectedClassId}>
                  Current Assignments
                </button>
              </div>

              <div
                style={{
                  marginTop: "18px",
                  paddingTop: "16px",
                  borderTop: "1px solid #e5e7eb",
                  display: "grid",
                  gap: "10px",
                }}
              >
                {!selectedClassId ? (
                  <div style={{ fontSize: "0.95rem", lineHeight: 1.5, color: "#4b5563" }}>
                    Select a class first.
                  </div>
                ) : (
                  <>
                    <div style={{ fontSize: "0.95rem", lineHeight: 1.5 }}>
                      Working in <strong>{selectedClassName || `Class ${selectedClassId}`}</strong>
                    </div>
                    <div style={{ fontSize: "0.95rem", color: "#4b5563" }}>
                      Students: <strong>{classStudentCount}</strong>
                    </div>
                    <div style={{ fontSize: "0.95rem", color: "#4b5563" }}>
                      Categories: <strong>{categories.length}</strong>
                    </div>
                    <div style={{ fontSize: "0.95rem", color: "#4b5563" }}>
                      Assignments: <strong>{teacherAssignments.length}</strong>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div style={{ minWidth: 0 }} ref={workspaceContentRef}>
              {!selectedClassId ? (
                <div
                  style={{
                    border: "1px solid #d7dce5",
                    borderRadius: "14px",
                    padding: "22px",
                    background: "#ffffff",
                    boxShadow: "0 1px 2px rgba(16, 24, 40, 0.04)",
                  }}
                >
                  <SectionHeader
                    title="Start with a class"
                    subtitle="Select a class, then use roster, create, import, review, and grade workflows."
                  />
                </div>
              ) : null}

              <ClassSubmissionClosure key={`closure:${selectedClassId}:${isMasterWorkspace}`} classId={selectedClassId} isMasterWorkspace={isMasterWorkspace} />
              <AccountingLateMarkPilot key={selectedClassId} classId={selectedClassId}/>
              {selectedClassId && teacherSection === "student-work" && <StudentWorkQueue
                key={`${selectedClassId}:${isMasterWorkspace}`}
                courseId={selectedContentClassId}
                sectionId={isMasterWorkspace ? "all" : String(requestedRosterClassId || selectedClassId)}
                assignments={teacherAssignments}
              />}
              {selectedClassId && teacherSection !== "create" ? (
                <div
                  style={{
                    border: "1px solid #d7dce5",
                    borderRadius: "14px",
                    padding: "20px",
                    background: "#ffffff",
                    boxShadow: "0 1px 2px rgba(16, 24, 40, 0.04)",
                    marginBottom: "20px",
                  }}
                >
                  <SectionHeader
                    title="Teacher Launchpad"
                    subtitle={`Fast workflow for ${selectedClassName || `Class ${selectedClassId}`}.`}
                  />

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
                      gap: "14px",
                    }}
                  >
                    <SummaryCard label="Ready to Grade" value={teacherAssignmentStatusSummary.readyToGrade} helper="Submissions need grading." />
                    <SummaryCard label="No Submissions" value={teacherAssignmentStatusSummary.noSubmissions} helper="Waiting on students." />
                    <SummaryCard label="Completed" value={teacherAssignmentStatusSummary.completed} helper="Every student has a recorded mark or excuse." />
                    <SummaryCard label="Roster Needed" value={teacherAssignmentStatusSummary.rosterNeeded} helper="Needs students first." />
                  </div>

                  <div style={assignmentInboxPanelStyle}>
                    <SectionHeader
                      title="Assignment Inbox"
                      subtitle="Start grading from the assignments that need attention most."
                      action={
                        <ActionButton quiet onClick={() => navigate(`/course-assignments/${selectedContentClassId}?sectionId=${encodeURIComponent(selectedClassId)}`)}>
                          View All Assignments
                        </ActionButton>
                      }
                    />

                    {teacherAssignmentInboxItems.length === 0 ? (
                      <NoticeBox>
                        No assignments need attention right now. Fully marked assignments appear in Current Assignments.
                      </NoticeBox>
                    ) : (
                      <div style={assignmentInboxGridStyle}>
                        <table style={assignmentInboxTableStyle}>
                          <colgroup>
                            <col style={{ width: "15%" }} />
                            <col style={{ width: "20%" }} />
                            <col style={{ width: "19%" }} />
                            <col style={{ width: "10%" }} />
                            <col style={{ width: "8%" }} />
                            <col style={{ width: "8%" }} />
                            <col style={{ width: "20%" }} />
                          </colgroup>
                          <thead>
                            <tr>
                              <th style={assignmentInboxHeaderCellStyle}>Status</th>
                              <th style={assignmentInboxHeaderCellStyle}>Assignment</th>
                              <th style={assignmentInboxHeaderCellStyle}>Due Date</th>
                              <th style={assignmentInboxHeaderCellStyle}>Submitted</th>
                              <th style={assignmentInboxHeaderCellStyle}>Graded</th>
                              <th style={assignmentInboxHeaderCellStyle}>Missing</th>
                              <th style={assignmentInboxHeaderCellStyle}>Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {teacherAssignmentInboxItems.map((item, index) => {
                              const assignment = item.assignment
                              const rowCellStyle =
                                index === teacherAssignmentInboxItems.length - 1
                                  ? { ...assignmentInboxCellStyle, borderBottom: "none" }
                                  : assignmentInboxCellStyle

                              return (
                                <tr key={assignment.id}>
                                  <td style={rowCellStyle}>
                                    <StatusPill label={item.statusLabel} />
                                  </td>
                                  <td
                                    style={{
                                      ...rowCellStyle,
                                      fontWeight: 900,
                                      lineHeight: 1.35,
                                    }}
                                  >
                                    <div
                                      style={{
                                        display: "-webkit-box",
                                        WebkitBoxOrient: "vertical",
                                        WebkitLineClamp: 2,
                                        overflow: "hidden",
                                        whiteSpace: "normal",
                                        overflowWrap: "anywhere",
                                      }}
                                      title={assignment.title}
                                    >
                                      {assignment.title}
                                    </div>
                                  </td>
                                  <td style={rowCellStyle}>
                                    {formatDate(assignment.due_date)}
                                  </td>
                                  <td style={{ ...rowCellStyle, fontWeight: 800 }}>{item.submissions}</td>
                                  <td style={{ ...rowCellStyle, fontWeight: 800 }}>{item.graded}</td>
                                  <td style={{ ...rowCellStyle, fontWeight: 800 }}>{item.missing}</td>
                                  <td style={rowCellStyle}>
                                    <div style={assignmentInboxActionStyle}>
                                      <ActionButton onClick={() => openGradeAssignmentPage(assignment.id)}>
                                        Grade Now
                                      </ActionButton>
                                      <ActionButton quiet onClick={() => openEditAssignmentPage(assignment.id)}>
                                        Edit Assignment
                                      </ActionButton>
                                    </div>
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              ) : null}

              {selectedClassId && teacherSection === "roster" ? (
                <div ref={rosterSectionRef}>
                  <DetailCard title="Roster UI">
                    <form onSubmit={addStudentToRoster}>
                      <div style={{ display: "grid", gap: "14px" }}>
                        <InputBlock label="Student Name">
                          <input value={rosterStudentName} onChange={(e) => setRosterStudentName(e.target.value)} placeholder="Enter student full name" />
                        </InputBlock>
                        <InputBlock label="Student Email">
                          <input value={rosterStudentEmail} onChange={(e) => setRosterStudentEmail(e.target.value)} placeholder="Enter student email" />
                        </InputBlock>
                        <InputBlock label="Parent Email">
                          <input value={rosterParentEmail} onChange={(e) => setRosterParentEmail(e.target.value)} placeholder="Optional" />
                        </InputBlock>
                        <InputBlock label="Student ID">
                          <input value={rosterStudentId} onChange={(e) => setRosterStudentId(e.target.value)} placeholder="Optional" />
                        </InputBlock>
                        <ActionButton type="submit" disabled={rosterSaving}>
                          {rosterSaving ? "Adding..." : "Add Student To Class"}
                        </ActionButton>
                      </div>
                    </form>
                  </DetailCard>
                </div>
              ) : null}

              {selectedClassId && teacherSection === "create" ? (
                <div ref={createSectionRef}>
                  <DetailCard title="Create Assignment">
                    {!classHasCategories ? (
                      <NoticeBox>
                        <div style={{ display: "grid", gap: "12px" }}>
                          <div>
                            This class does not have assessment pathways available yet. Create assessment pathways and evidence tiers before creating competency-linked assignments.
                          </div>
                          <div>
                            <ActionButton
                              type="button"
                              onClick={handleSetupKduStructure}
                              disabled={loading || !selectedClassId}
                            >
                              {loading ? "Setting Up..." : "Set Up KDU Structure"}
                            </ActionButton>
                          </div>
                        </div>
                      </NoticeBox>
                    ) : null}

                    <form onSubmit={createAssignment}>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "minmax(0, 1.2fr) minmax(320px, 0.8fr)",
                          gap: "20px",
                          alignItems: "start",
                        }}
                      >
                        <div style={{ display: "grid", gap: "14px" }}>
                          <InputBlock label="Assessment Pathway">
                            <select
                              value={selectedCategoryId}
                              onChange={(e) => {
                                setSelectedCategoryId(e.target.value)
                                setSelectedSubcategoryId("")
                                setError("")
                                setMessage("")
                              }}
                            >
                              <option value="">Select assessment pathway</option>
                              {categories.map((category) => (
                                <option key={category.id} value={category.id}>
                                  {category.name} ({formatPercent(category.weight_percent)})
                                </option>
                              ))}
                            </select>
                          </InputBlock>

                          <InputBlock label="Evidence Tier">
                            <select
                              value={selectedSubcategoryId}
                              onChange={(e) => {
                                setSelectedSubcategoryId(e.target.value)
                                setError("")
                                setMessage("")
                              }}
                              disabled={!selectedCategoryId}
                            >
                              <option value="">Select evidence tier</option>
                              {availableSubcategories.map((subcategory) => (
                                <option key={subcategory.id} value={subcategory.id}>
                                  {subcategory.name} ({formatPercent(subcategory.weight_percent_of_parent)})
                                </option>
                              ))}
                            </select>
                          </InputBlock>

                          <InputBlock label="Assignment Title">
                            <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Enter assignment title" />
                          </InputBlock>

                          <InputBlock label="Description">
                            <RichTextEditor value={description} onChange={setDescription} placeholder="Enter assignment description." />
                          </InputBlock>

                          <AssignmentSubmissionSetting value={submissionRequired} onChange={setSubmissionRequired} />
                          {submissionRequired && <AssignmentAttemptLimit value={maxAttempts} onChange={setMaxAttempts}/>}
                          <InputBlock label="Points Possible">
                            <input type="number" min="0.01" step="0.01" value={pointsPossible} onChange={(e) => setPointsPossible(e.target.value)} />
                          </InputBlock>

                          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px" }}>
                            <InputBlock label="Available From">
                              <AssignmentDateTime value={availableFrom} onChange={setAvailableFrom} />
                            </InputBlock>
                            <InputBlock label="Due Date">
                              <AssignmentDueDate value={dueDate} onChange={setDueDate} min={availableFrom || undefined} />
                            </InputBlock>
                          </div>

                          <label style={{ display: "flex", alignItems: "flex-start", gap: "10px", padding: "14px", border: "1px solid #d7dce5", borderRadius: "12px", background: isPublished ? "#f0fdf4" : "#f8fafc", cursor: "pointer" }}>
                            <input type="checkbox" checked={isPublished} onChange={(e) => setIsPublished(e.target.checked)} style={{ marginTop: "3px" }} />
                            <span>
                              <strong>Publish to Students</strong>
                              <span style={{ display: "block", marginTop: "4px", color: "#4b5563", lineHeight: 1.4 }}>
                                {isPublished
                                  ? availableFrom ? "Students will see this assignment on the Available From date." : "Students can see this assignment immediately after it is saved."
                                  : "This assignment will be saved as a draft and hidden from students."}
                              </span>
                            </span>
                          </label>

                          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
                            <ActionButton type="submit" disabled={!classHasCategories || assignmentCreating}>
                              {assignmentCreating ? "Saving..." : isPublished ? "Save & Continue Setup" : "Save Draft & Continue Setup"}
                            </ActionButton>
                            <ActionButton quiet onClick={resetTeacherFormState}>
                              Reset Form
                            </ActionButton>
                            {assignmentCreatedMessage ? (
                              <span
                                role="status"
                                aria-live="polite"
                                style={{ alignSelf: "center", color: "#166534", fontSize: "18px", fontWeight: 800 }}
                              >
                                Assignment created successfully
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div>
                          <DetailCard title="Assignment Weight Preview">
                            <div style={{ display: "grid", gap: "12px" }}>
                              <div>
                                <strong>Selected Assessment Pathway:</strong>{" "}
                                {selectedCategory ? `${selectedCategory.name} (${formatPercent(selectedCategory.weight_percent)})` : "Not selected"}
                              </div>
                              <div>
                                <strong>Selected Evidence Tier:</strong>{" "}
                                {selectedSubcategory ? `${selectedSubcategory.name} (${formatPercent(selectedSubcategory.weight_percent_of_parent)})` : "Not selected"}
                              </div>
                              <div>
                                <strong>Calculated assignment weight:</strong>{" "}
                                {previewCalculatedWeight === null ? "Select assessment pathway and subcategory" : formatPercent(previewCalculatedWeight)}
                              </div>
                            </div>
                          </DetailCard>
                        </div>
                      </div>
                    </form>
                  </DetailCard>
                </div>
              ) : null}

              {selectedClassId && teacherSection === "import" ? (
                <div ref={importSectionRef}>
                  <DetailCard title="Assignment CSV Import">
                    <textarea
                      rows="10"
                      value={csvImportText}
                      onChange={(e) => setCsvImportText(e.target.value)}
                      placeholder={`title,category,subcategory,due_date,description
Quiz 1,Writing,Major Assessments,2026-04-01,First imported assignment`}
                      style={{ width: "100%", boxSizing: "border-box" }}
                    />
                    <div style={{ marginTop: "12px" }}>
                      <ActionButton onClick={importAssignmentsFromCsv} disabled={csvImportLoading}>
                        {csvImportLoading ? "Importing..." : "Import Assignments"}
                      </ActionButton>
                    </div>
                    {csvImportResult ? (
                      <pre style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(csvImportResult, null, 2)}</pre>
                    ) : null}
                  </DetailCard>
                </div>
              ) : null}

              {selectedClassId && teacherSection === "dingtalk" ? (
                <div ref={dingtalkSectionRef}>
                  <DetailCard title="DingTalk Assignment Send / Upload">
                    <div style={{ display: "grid", gap: "18px" }}>
                      <SectionHeader title="Send an Assignment to the DingTalk Group" subtitle="Connect this class once, then choose an assignment and send it to the class group." />
                      {dingtalkConfigured ? (
                        <NoticeBox>This class is connected to DingTalk ({dingtalkWebhookHint}). Paste a new webhook below only when you want to replace the connection.</NoticeBox>
                      ) : (
                        <NoticeBox>Not connected yet. In the DingTalk class group, add a Custom Robot and paste its webhook below.</NoticeBox>
                      )}
                      {dingtalkConnectionError ? <NoticeBox type="error">Connection failed: {dingtalkConnectionError}</NoticeBox> : null}
                      <InputBlock label={dingtalkConfigured ? "Replace DingTalk Webhook (optional)" : "DingTalk Group Bot Webhook"}>
                        <input type="password" value={dingtalkWebhookUrl} onChange={(event) => setDingtalkWebhookUrl(event.target.value)} placeholder="https://oapi.dingtalk.com/robot/send?access_token=..." />
                      </InputBlock>
                      <InputBlock label="DingTalk Signing Secret (recommended)">
                        <input type="password" value={dingtalkSigningSecret} onChange={(event) => setDingtalkSigningSecret(event.target.value)} placeholder="SEC..." />
                      </InputBlock>
                      <div>
                        <ActionButton onClick={saveDingtalkSettings} disabled={dingtalkSettingsSaving || !dingtalkWebhookUrl.trim()}>
                          {dingtalkSettingsSaving ? "Saving..." : dingtalkConfigured ? "Replace DingTalk Connection" : "Connect This Class"}
                        </ActionButton>
                      </div>
                      <InputBlock label="Assignment to Send">
                        <select value={dingtalkSendAssignmentId} onChange={(event) => setDingtalkSendAssignmentId(event.target.value)}>
                          <option value="">Select assignment</option>
                          {teacherAssignments.map((assignment) => <option key={assignment.id} value={assignment.id}>{assignment.title}</option>)}
                        </select>
                      </InputBlock>
                      <div>
                        <ActionButton onClick={sendAssignmentToDingtalk} disabled={dingtalkSending || !dingtalkConfigured || !dingtalkSendAssignmentId}>
                          {dingtalkSending ? "Sending..." : "Send to DingTalk Group"}
                        </ActionButton>
                      </div>
                      <hr style={{ width: "100%", border: 0, borderTop: "1px solid #e5e7eb" }} />
                      <SectionHeader title="Import Student Files from DingTalk" />
                      <NoticeBox>
                        Open the assignment form in DingTalk, download the submitted files, then load them here individually or as one batch. This works through the current teacher VPN connection.
                      </NoticeBox>
                      <InputBlock label="DingTalk Assignment Form Link">
                        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                          <input type="url" value={dingtalkFormUrl} onChange={(event) => setDingtalkFormUrl(event.target.value)} placeholder="Paste the DingTalk form link" style={{ flex: "1 1 420px" }} />
                          <ActionButton quiet disabled={!dingtalkFormUrl.trim()} onClick={() => window.open(dingtalkFormUrl.trim(), "_blank", "noopener,noreferrer")}>Open DingTalk</ActionButton>
                        </div>
                      </InputBlock>
                      <InputBlock label="Super-LMS Assignment">
                        <select value={dingtalkAssignmentId} onChange={(event) => setDingtalkAssignmentId(event.target.value)}>
                          <option value="">Select assignment</option>
                          {teacherAssignments.map((assignment) => <option key={assignment.id} value={assignment.id}>{assignment.title}</option>)}
                        </select>
                      </InputBlock>
                      <InputBlock label="Downloaded DingTalk Files">
                        <input type="file" multiple onChange={selectDingtalkFiles} />
                      </InputBlock>
                      {dingtalkFiles.length > 0 ? (
                        <div style={{ display: "grid", gap: "10px" }}>
                          {dingtalkFiles.map((file, fileIndex) => (
                            <div key={`${file.name}-${fileIndex}`} style={{ display: "grid", gridTemplateColumns: "minmax(220px, 1fr) minmax(260px, 1fr)", gap: "12px", alignItems: "center", border: "1px solid #e5e7eb", borderRadius: "10px", padding: "12px" }}>
                              <div style={{ overflowWrap: "anywhere" }}><strong>{file.name}</strong></div>
                              <select value={dingtalkStudentByFile[fileIndex] || ""} onChange={(event) => setDingtalkStudentByFile((current) => ({ ...current, [fileIndex]: event.target.value }))}>
                                <option value="">Match to student</option>
                                {classStudents.map((student) => {
                                  const email = student.email || student.student_email || ""
                                  const name = student.name || student.student_name || [student.first_name, student.last_name].filter(Boolean).join(" ") || email
                                  return <option key={`${student.id || email}-${fileIndex}`} value={email}>{name} — {email}</option>
                                })}
                              </select>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      <div>
                        <ActionButton onClick={importDingtalkSubmissions} disabled={dingtalkImportLoading || dingtalkFiles.length === 0}>
                          {dingtalkImportLoading ? "Importing..." : dingtalkFiles.length > 1 ? `Batch Import ${dingtalkFiles.length} Files` : "Import One File"}
                        </ActionButton>
                      </div>
                      {dingtalkImportResult ? <NoticeBox>{dingtalkImportResult.importedCount || 0} file(s) imported successfully.</NoticeBox> : null}
                    </div>
                  </DetailCard>
                </div>
              ) : null}

              {selectedClassId && teacherSection === "current" ? (
                <div ref={currentSectionRef}>
                  <DetailCard title="Current Assignments">
                    {loading ? (
                      <p>Loading assignments...</p>
                    ) : !classHasAssignments ? (
                      <NoticeBox>No assignments yet for this class.</NoticeBox>
                    ) : (
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "14px" }}>
                        {teacherAssignments.map((assignment) => {
                          const isEditing = String(editingAssignmentId) === String(assignment.id)
                          const statusLabel = getAssignmentStatusLabel(assignment, classStudentCount)

                          return (
                            <AssignmentCard
                              key={`${selectedClassId}:${assignment.id}`}
                              title={assignment.title}
                              compact={Boolean(sectionCounts) && statusLabel === "Completed" && !isEditing}
                            >
                              <div style={{ display: "grid", gap: "8px" }}>
                                <StatusPill label={statusLabel} />
                                <div
                                  aria-label="Assignment submission and grading counts"
                                  style={{ display: "flex", flexWrap: "wrap", gap: "8px 20px" }}
                                >
                                  <span><strong>Submitted:</strong> {sectionCounts ? `${getAssignmentSubmissionCount(assignment)} of ${Number(assignment.roster_count || 0)} students` : "Loading…"}</span>
                                  <span><strong>Not submitted:</strong> {sectionCounts ? assignment.not_submitted_count : "Loading…"}</span>
                                  <span><strong>Graded:</strong> {getAssignmentGradedCount(assignment)}</span>
                                  <span><strong>Ungraded:</strong> {getAssignmentUngradedCount(assignment)}</span>
                                </div>
                                <StatusPill label={assignment.is_published === true ? "Published" : "Draft — Hidden from Students"} />
                                <label style={{ display: "grid", gap: "6px" }}>
                                  <strong>Assigned to</strong>
                                  <select disabled={savingCohortId !== null} aria-label={`Assigned to: ${assignment.title}`} value={assignment.cohort_id || "all"}
                                    onChange={(event) => changeAssignmentCohort(assignment, event.target.value)}>
                                    <option value="all">All cohorts — shared assignment</option>
                                    {classes.filter(course => String(course.content_course_id || course.master_course_id || course.id) === String(assignment.class_id))
                                      .map(course => <option key={course.id} value={course.id}>{course.title || course.class_name}</option>)}
                                  </select>
                                </label>
                                {assignment.cohort_id && courseGroups.some(group => String(group.contentCourse.id) === String(assignment.class_id) && group.isMultiSection) && (
                                  <div>
                                    <ActionButton onClick={() => changeAssignmentCohort(assignment, "all")} disabled={savingCohortId !== null}>
                                      {savingCohortId === assignment.id ? "Moving to Master Class..." : "Move to Master Class"}
                                    </ActionButton>
                                    <p style={{margin: "6px 0", color: "#4b5563"}}>Share this same assignment with all cohorts. Files, rubric, submissions and marks stay attached. Published assignments become available to students in all cohorts; drafts remain drafts.</p>
                                  </div>
                                )}
                                {!assignment.cohort_id && <div><strong>Master Class assignment</strong> — shared with all cohorts.</div>}
                                <div>
                                  <strong>Due:</strong> {formatDate(assignment.due_date)}
                                </div>
                                <div>
                                  <strong>Points Possible:</strong> {Number(assignment.points_possible || 100)}
                                </div>
                                <div>
                                  <strong>Assessment Pathway:</strong> {assignment.category_name || "Not linked"}
                                </div>
                                <div>
                                  <strong>Evidence Tier:</strong> {assignment.subcategory_name || "Not linked"}
                                </div>
                                <div>
                                  <strong>Description:</strong>
                                  <FormattedText value={assignment.description} fallback="No description" style={{ marginTop: "6px" }} />
                                </div>
                                <div>
                                  <strong>Available:</strong> {assignment.available_from ? formatDate(assignment.available_from) : "Immediately"}
                                </div>
                                <div>
                                  <strong>Weight:</strong>{" "}
                                  {assignment.calculated_weight !== null && assignment.calculated_weight !== undefined
                                    ? formatPercent(assignment.calculated_weight)
                                    : "Not calculated"}
                                </div>

                                <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "8px" }}>
                                  <ActionButton quiet onClick={() => moveAssignment(assignment.id, "up")} disabled={movingAssignmentId === `${assignment.id}-up`}>
                                    {movingAssignmentId === `${assignment.id}-up` ? "Moving..." : "↑ Move Up"}
                                  </ActionButton>
                                  <ActionButton quiet onClick={() => moveAssignment(assignment.id, "down")} disabled={movingAssignmentId === `${assignment.id}-down`}>
                                    {movingAssignmentId === `${assignment.id}-down` ? "Moving..." : "↓ Move Down"}
                                  </ActionButton>
                                  <ActionButton onClick={() => openGradeAssignmentPage(assignment.id)}>
                                    Open Speed Grading
                                  </ActionButton>
                                  <ActionButton quiet onClick={() => openEditAssignmentPage(assignment.id)}>
                                    Open Edit Page
                                  </ActionButton>
                                  <ActionButton quiet onClick={() => duplicateAssignment(assignment)} disabled={String(duplicatingAssignmentId) === String(assignment.id)}>
                                    {String(duplicatingAssignmentId) === String(assignment.id) ? "Duplicating..." : "Duplicate"}
                                  </ActionButton>
                                  <ActionButton quiet onClick={() => beginEditAssignment(assignment)}>
                                    Inline Edit
                                  </ActionButton>
                                  <DangerActionButton onClick={() => beginDeleteAssignment(assignment)}>
                                    Delete
                                  </DangerActionButton>
                                </div>

                                {isEditing ? (
                                  <div style={{ display: "grid", gap: "10px", marginTop: "12px" }}>
                                    <InputBlock label="Title">
                                      <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                                    </InputBlock>
                                    <InputBlock label="Description">
                                      <RichTextEditor value={editDescription} onChange={setEditDescription} placeholder="Enter assignment description." />
                                    </InputBlock>
                                    <InputBlock label="Available From">
                                      <AssignmentDateTime value={editAvailableFrom} onChange={setEditAvailableFrom} />
                                    </InputBlock>
                                    <InputBlock label="Due Date">
                                      <AssignmentDueDate assignmentId={editingAssignmentId} onSaved={() => setAssignments(items => items.map(item => String(item.id) === String(editingAssignmentId) ? {...item, due_date: null} : item))} value={editDueDate} onChange={setEditDueDate} min={editAvailableFrom || undefined} />
                                    </InputBlock>
                                    <InputBlock label="Points Possible">
                                      <AssignmentSubmissionSetting value={editSubmissionRequired} onChange={setEditSubmissionRequired} />
                                      <input type="number" min="0.01" step="0.01" value={editPointsPossible} onChange={(e) => setEditPointsPossible(e.target.value)} />
                                    </InputBlock>
                                    <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer" }}>
                                      <input type="checkbox" checked={editIsPublished} onChange={(e) => setEditIsPublished(e.target.checked)} />
                                      <strong>Publish to Students</strong>
                                    </label>
                                    <ActionButton onClick={() => saveEditedAssignment(assignment.id)} disabled={editSaving}>
                                      {editSaving ? "Saving..." : "Save Changes"}
                                    </ActionButton>
                                  </div>
                                ) : null}
                              </div>
                            </AssignmentCard>
                          )
                        })}
                      </div>
                    )}
                  </DetailCard>
                </div>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <>
          <DetailCard title="Submit Assignment">
            <form onSubmit={submitAssignment}>
              <div style={{ display: "grid", gap: "14px", maxWidth: "760px" }}>
                <InputBlock label="Assignment">
                  <select
                    value={selectedAssignmentId}
                    onChange={(e) => {
                      setSelectedAssignmentId(e.target.value)
                      setSubmissionSaved(false)
                      setSubmissionSaving(false)
                      setError("")
                      setMessage("")
                    }}
                  >
                    <option value="">Select assignment</option>
                    {assignments.map((assignment) => (
                      <option key={assignment.id} value={assignment.id}>
                        {assignment.title} — {assignment.class_name || assignment.class_id}
                      </option>
                    ))}
                  </select>
                </InputBlock>

                {assignments.find(a => String(a.id) === String(selectedAssignmentId))?.submission_required === false ? <p>No submission required. Your teacher enters the mark. See My Grades and Feedback below.</p> : <>
                <InputBlock label="Submission Text">
                  <textarea rows="6" value={submissionText} onChange={(e) => setSubmissionText(e.target.value)} />
                </InputBlock>

                <InputBlock label="Attachments">
                  <input
                    id="submission-file-input"
                    type="file"
                    multiple
                    onChange={(e) => {
                      const files = e.target.files ? Array.from(e.target.files) : []
                      setSelectedFiles(files)
                    }}
                  />
                </InputBlock>

                <ActionButton type="submit" disabled={submissionSaving || submissionSaved}>
                  {submissionSaving ? "Saving..." : submissionSaved ? "Submission Saved" : "Submit Assignment"}
                </ActionButton></>}
              </div>
            </form>
          </DetailCard>

          <DetailCard title="My Grades and Feedback">
            {studentSubmissions.length === 0 ? (
              <p>No submissions yet.</p>
            ) : (
              <div style={{ display: "grid", gap: "16px" }}>
                {studentSubmissions.map((submission) => (
                  <DetailCard key={submission.id} title={submission.assignment_title || "Assignment"}>
                    <div>{submission.content || "No text submission"}</div>
                    <div>
                      <strong>Score:</strong>{" "}
                      {submission.score !== null && submission.score !== undefined ? submission.score : "Not graded"}
                    </div>
                    <div>
                      <strong>Grade:</strong> {submission.grade || "Not graded"}
                    </div>
                    <div>
                      <strong>Feedback:</strong> {submission.feedback || "No feedback yet"}
                    </div>
                  </DetailCard>
                ))}
              </div>
            )}
          </DetailCard>
        </>
      )}
    </div>
  )
}
