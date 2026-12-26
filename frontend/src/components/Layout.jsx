import { WORKSPACE_LOCATION_EVENT, readWorkspaceLocation } from "../services/workspaceLocation.js"
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom"
import { useEffect, useMemo, useState } from "react"
import { useAuth } from "../AuthContext.jsx"
import { loadTeacherDashboard } from "../services/teacherDashboard.js"
import { openRtiStudentSupport } from "../services/openRti.js"
import { setWorkspaceMode } from "../services/workspaceMode"
import {
  LayoutDashboard,
  Users,
  BookOpen,
  FileText,
  ClipboardList,
  ClipboardCheck,
  LibraryBig,
  BarChart3,
  UserCheck,
  UserPlus,
  CalendarCheck,
  CalendarDays,
  LogOut,
  Upload,
  Eye,
} from "lucide-react"

import { gradebookPath } from "../services/gradebookNavigation.js"
import { lessonWorkspacePath } from "../services/lessonNavigation.js"

export default function Layout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logout } = useAuth()

  const [teacherCourses, setTeacherCourses] = useState([])
  const [workspaceLocation, setWorkspaceLocation] = useState(() => readWorkspaceLocation())

  useEffect(() => {
    const syncLocation = () => setWorkspaceLocation(readWorkspaceLocation())
    syncLocation()
    window.addEventListener(WORKSPACE_LOCATION_EVENT, syncLocation)
    window.addEventListener("popstate", syncLocation)
    return () => {
      window.removeEventListener(WORKSPACE_LOCATION_EVENT, syncLocation)
      window.removeEventListener("popstate", syncLocation)
    }
  }, [location.pathname, location.search])

  const normalizedRole = String(user?.role || "").trim().toLowerCase()
  const dashboardPath = "/dashboard"
  const canAccessRti = normalizedRole === "teacher" || normalizedRole === "admin"
  const currentCourseId = new URLSearchParams(location.search).get("courseId") || ""
  const courseContextQuery = currentCourseId
    ? `?courseId=${encodeURIComponent(currentCourseId)}`
    : ""

  const isStudentRoute =
    location.pathname.startsWith("/student") &&
    !location.pathname.startsWith("/student-import")

  async function handleOpenRti() {
    try {
      await openRtiStudentSupport("/dashboard")
    } catch (error) {
      window.alert(error.message)
    }
  }

  useEffect(() => {
    if (normalizedRole === "admin" && !isStudentRoute) {
      setWorkspaceMode("teacher")
    }
  }, [normalizedRole, isStudentRoute])

  useEffect(() => {
    if (isStudentRoute) {
      setTeacherCourses([])
      return
    }

    const teacherId = user?.id

    if (!teacherId || (normalizedRole !== "teacher" && normalizedRole !== "admin")) {
      setTeacherCourses([])
      return
    }

    let isCancelled = false

    async function loadTeacherCourses() {
      try {
        const data = await loadTeacherDashboard(teacherId)
        const safeCourses = Array.isArray(data?.courses) ? data.courses : []

        if (!isCancelled) {
          setTeacherCourses(safeCourses)
        }
      } catch (error) {
        if (!isCancelled) {
          setTeacherCourses([])
        }
      }
    }

    loadTeacherCourses()

    return () => {
      isCancelled = true
    }
  }, [user?.id, normalizedRole, isStudentRoute])

  function getGradebookPath() {
    return gradebookPath(
      window.location.pathname,
      window.location.search,
      window.localStorage.getItem("super-lms-last-course-id") || ""
    )
  }

  const primaryGradebookPath = gradebookPath(
    workspaceLocation.pathname,
    workspaceLocation.search,
    window.localStorage.getItem("super-lms-last-course-id") || ""
  )

  function getAssignmentsPath() {
    // Course workspaces update browser history directly, so read the live URL
    // when the menu is clicked rather than relying on a stale router location.
    const params = new URLSearchParams(window.location.search)
    const courseId = params.get("sectionId") || params.get("courseId") || params.get("classId") ||
      window.localStorage.getItem("super-lms-last-course-id") || ""
    const query = new URLSearchParams({ section: "current" })
    if (courseId && courseId !== "all") query.set("classId", courseId)
    if (params.get("view") === "master") query.set("view", "master")
    return `/assignments?${query}`
  }

  function getLessonsPath() {
    return lessonWorkspacePath(window.location.pathname, window.location.search)
  }

  const attendancePath = useMemo(() => {
    const storedCourseId = window.localStorage.getItem("super-lms-last-course-id")
    const fallbackCourseId = teacherCourses[0]?.id
    const courseId = storedCourseId || fallbackCourseId

    return courseId ? `/courses/${courseId}/attendance` : "/attendance"
  }, [teacherCourses, location.pathname, location.search])

  function getNavLinkStyle(path) {
    const isActive =
      path === "/student"
        ? location.pathname === "/student"
        : location.pathname === path || location.pathname.startsWith(`${path}/`)

    return {
      color: isActive && !isStudentRoute ? "#1e40af" : "#111",
      textDecoration: "none",
      fontSize: "16px",
      display: "flex",
      alignItems: "center",
      gap: "10px",
      padding: "10px 12px",
      borderRadius: "10px",
      border: isActive ? `1px solid ${isStudentRoute ? "#d7d7d7" : "#1d4ed8"}` : "1px solid transparent",
      boxShadow: isActive && !isStudentRoute ? "inset 4px 0 0 #1d4ed8" : "none",
      background: isActive ? (isStudentRoute ? "#f3f4f6" : "#eff6ff") : "#ffffff",
      fontWeight: isActive ? 700 : 400,
      transition: "background 0.15s ease, border-color 0.15s ease",
    }
  }

  function getWorkspaceTitle() {
    if (location.pathname === "/dashboard" || location.pathname === "/admin") {
      return "Dashboard"
    }
    if (location.pathname === "/users") return "Users"
    if (location.pathname === "/courses") return "Courses"
    if (location.pathname === "/lessons") return "Lessons"
    if (location.pathname === "/assignments") return "Assignments"
    if (location.pathname === "/import-emergency-assignment") return "Import from Emergency Assignment"
    if (location.pathname === "/quiz-builder") return "Quiz & Test Builder"
    if (location.pathname === "/assessments") return "Assessments"
    if (location.pathname === "/question-banks") return "Question Banks"
    if (location.pathname.startsWith("/assignments/") && location.pathname.endsWith("/edit")) {
      return "Edit Assignment"
    }
    if (location.pathname.startsWith("/assignments/") && location.pathname.endsWith("/grade")) {
      return "Speed Grading"
    }
    if (location.pathname === "/gradebook") return "Gradebook"
    if (location.pathname === "/reports") return "Reports"
    if (location.pathname === "/student-import") return "Student Import"
    if (location.pathname === "/class-enrollment") return "Class Enrollment"
    if (location.pathname === "/homeform-assignment") return "Homeform Assignment"
    if (location.pathname === "/class-roster") return "Class Roster"
    if (location.pathname === "/enrolled-students") return "Class Roster"
    if (location.pathname === "/stock-game") return "Stock Market Game"
    if (location.pathname === "/fitness-tracker") return "Fitness Unit Tracker"
    if (location.pathname.endsWith("/attendance")) return "Attendance"
    if (location.pathname === "/calendar") return "School Calendar"
    if (location.pathname === "/self-study") return "Self-study iPads"

    if (location.pathname === "/student") return "My Learning"
    if (location.pathname === "/student-progress") return "My Progress"
    if (location.pathname === "/student-reports") return "My Reports"

    return isStudentRoute ? "Student Learning Environment" : "Teacher / Admin Workspace"
  }

  function getWorkspaceSubtitle() {
    if (isStudentRoute) {
      return "Clear navigation for learning, progress, and reports."
    }

    return "You are here:"
  }

  function getUserDisplayName() {
    const fullName = String(user?.name || "").trim()
    if (fullName) {
      return fullName
    }

    const email = String(user?.email || "").trim()
    if (email) {
      return email
    }

    return "Current User"
  }

  function getRoleDisplayName() {
    if (normalizedRole === "admin") return "Administrator viewing Teacher Workspace"
    if (normalizedRole === "teacher") return "Teacher"
    if (normalizedRole === "student") return "Student"
    if (normalizedRole === "observer") return "Observer"

    return isStudentRoute ? "Student" : "Teacher"
  }

  const workspaceTitle = getWorkspaceTitle()
  const workspaceSubtitle = getWorkspaceSubtitle()
  const userDisplayName = getUserDisplayName()
  const roleDisplayName = getRoleDisplayName()

  return (
    <div className={isStudentRoute ? undefined : "teacher-workspace"} style={{ display: "flex", minHeight: "100vh", fontFamily: "Arial, sans-serif" }}>
      <div
        style={{
          width: "260px",
          background: "white",
          color: "#111",
          padding: "24px",
          boxSizing: "border-box",
          borderRight: "1px solid #d7d7d7",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <h2 style={{ marginTop: 0, marginBottom: "40px", fontSize: "24px" }}>
          {isStudentRoute ? "Student Portal" : "Teacher Portal"}
        </h2>

        {!isStudentRoute && (
          <nav style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <NavItem
              to={dashboardPath}
              style={getNavLinkStyle(dashboardPath)}
              icon={LayoutDashboard}
            >
              Dashboard
            </NavItem>
            <button type="button" onClick={logout} style={logoutButtonStyle} title="Logout">
              <LogOut size={18} />
              <span>Logout</span>
            </button>

            <NavItem to={`/student-view${courseContextQuery}`} style={getNavLinkStyle("/student-view")} icon={Eye}>
              Student View
            </NavItem>
            <NavItem to="/users" style={getNavLinkStyle("/users")} icon={Users}>
              Users
            </NavItem>
            <NavItem to="/courses" style={getNavLinkStyle("/courses")} icon={BookOpen}>
              Courses
            </NavItem>
            <NavItem to={lessonWorkspacePath(workspaceLocation.pathname, workspaceLocation.search)} onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              navigate(getLessonsPath())
            }} style={getNavLinkStyle("/lessons")} icon={FileText}>
              Lessons
            </NavItem>
            <NavItem to={getAssignmentsPath()} onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              navigate(getAssignmentsPath())
            }} style={getNavLinkStyle("/assignments")} icon={ClipboardList}>
              Assignments
            </NavItem>
            <NavItem to="/import-emergency-assignment" style={getNavLinkStyle("/import-emergency-assignment")} icon={Upload}>
              Import from Emergency Assignment
            </NavItem>
            <NavItem to="/quiz-builder" style={getNavLinkStyle("/quiz-builder")} icon={ClipboardCheck}>
              Quiz &amp; Test Builder
            </NavItem>
            <NavItem to="/assessments" style={getNavLinkStyle("/assessments")} icon={ClipboardCheck}>
              Assessments
            </NavItem>
            <NavItem to="/question-banks" style={getNavLinkStyle("/question-banks")} icon={LibraryBig}>
              Question Banks
            </NavItem>
            <NavItem onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              navigate(getGradebookPath())
            }} to={primaryGradebookPath} style={getNavLinkStyle("/gradebook")} icon={BarChart3}>
              Gradebook
            </NavItem>
            <NavItem to="/reports" style={getNavLinkStyle("/reports")} icon={BarChart3}>
              Reports
            </NavItem>

            {canAccessRti ? (
              <button
                type="button"
                onClick={handleOpenRti}
                style={{ ...getNavLinkStyle("__rti_external__"), width: "100%", cursor: "pointer", fontFamily: "inherit" }}
                title="Open RTI / Student Support"
              >
                <ClipboardCheck size={18} />
                <span>RTI / Student Support</span>
              </button>
            ) : null}

            <div
              style={{
                borderTop: "1px solid #e5e7eb",
                marginTop: "12px",
                paddingTop: "12px",
              }}
            />

            <NavItem to="/student-import" style={getNavLinkStyle("/student-import")} icon={Upload}>
              Student Import
            </NavItem>
            <NavItem to="/class-enrollment" style={getNavLinkStyle("/class-enrollment")} icon={UserPlus}>
              Class Enrollment
            </NavItem>
            <NavItem to="/homeform-assignment" style={getNavLinkStyle("/homeform-assignment")} icon={UserCheck}>
              Homeform Assignment
            </NavItem>
            <NavItem to="/class-roster" style={getNavLinkStyle("/class-roster")} icon={UserCheck}>
              Class Roster
            </NavItem>
            <NavItem to={attendancePath} style={getNavLinkStyle(attendancePath)} icon={CalendarCheck}>
              Attendance
            </NavItem>
            <NavItem to="/stock-game" style={getNavLinkStyle("/stock-game")} icon={BarChart3}>Stock Market Game</NavItem>
            <NavItem to="/fitness-tracker" style={getNavLinkStyle("/fitness-tracker")} icon={ClipboardCheck}>Fitness Tracker</NavItem>
            <NavItem to="/announcements" style={getNavLinkStyle("/announcements")} icon={FileText}>Announcements</NavItem>
            <NavItem to="/calendar" style={getNavLinkStyle("/calendar")} icon={CalendarDays}>
              School Calendar
            </NavItem>
            <NavItem to="/self-study" style={getNavLinkStyle("/self-study")} icon={CalendarDays}>Self-study iPads</NavItem>

            <div
              style={{
                borderTop: "1px solid #e5e7eb",
                marginTop: "12px",
                paddingTop: "12px",
              }}
            />

            {normalizedRole === "admin" ? (
              <Link
                to="/admin"
                style={adminWorkspaceLinkStyle}
                onClick={() => setWorkspaceMode("admin")}
              >
                <LayoutDashboard size={18} />
                <span>Return to Admin Workspace</span>
              </Link>
            ) : null}

          </nav>
        )}

        {isStudentRoute && (
          <nav style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <NavItem to="/student" style={getNavLinkStyle("/student")} icon={BookOpen}>
              My Learning
            </NavItem>
            <button type="button" onClick={logout} style={logoutButtonStyle} title="Logout">
              <LogOut size={18} />
              <span>Logout</span>
            </button>

            <NavItem to="/student-read-aloud" style={getNavLinkStyle("/student-read-aloud")} icon={BookOpen}>Read aloud</NavItem>
            <NavItem to="/student-progress" style={getNavLinkStyle("/student-progress")} icon={BarChart3}>
              My Progress
            </NavItem>
            <NavItem to="/student-reports" style={getNavLinkStyle("/student-reports")} icon={FileText}>
              My Reports
            </NavItem>
            <NavItem to="/announcements" style={getNavLinkStyle("/announcements")} icon={FileText}>Announcements</NavItem>
            <NavItem to="/calendar" style={getNavLinkStyle("/calendar")} icon={CalendarDays}>
              School Calendar
            </NavItem>
            <NavItem to="/self-study" style={getNavLinkStyle("/self-study")} icon={CalendarDays}>Self-study iPads</NavItem>

            <div
              style={{
                borderTop: "1px solid #e5e7eb",
                marginTop: "12px",
                paddingTop: "12px",
              }}
            />

          </nav>
        )}
      </div>

      <div style={{ flex: 1, minWidth: 0, background: "#f7f7f7" }}>
        {!isStudentRoute && location.pathname !== dashboardPath ? (
          <Link to={dashboardPath} style={floatingDashboardButtonStyle}>
            ← Dashboard
          </Link>
        ) : null}

        <div
          style={{
            background: "white",
            padding: "24px",
            borderBottom: "1px solid #d7d7d7",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "16px",
            flexWrap: "wrap",
          }}
        >
          <div>
            <div
              style={{
                fontSize: "14px",
                fontWeight: "600",
                color: "#6b7280",
                marginBottom: "6px",
              }}
            >
              {workspaceSubtitle}
            </div>

            <div
              style={{
                fontSize: "22px",
                fontWeight: "700",
                color: "#111",
              }}
            >
              {workspaceTitle}
            </div>
          </div>

          <div
            style={{
              minWidth: "220px",
              border: "1px solid #d7d7d7",
              borderRadius: "12px",
              padding: "12px 14px",
              background: "#ffffff",
            }}
          >
            <div
              style={{
                fontSize: "13px",
                fontWeight: "600",
                color: "#6b7280",
                marginBottom: "6px",
              }}
            >
              Signed in as
            </div>

            <div
              style={{
                fontSize: "16px",
                fontWeight: "700",
                color: "#111",
                marginBottom: "6px",
                wordBreak: "break-word",
              }}
            >
              {userDisplayName}
            </div>

            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                border: "1px solid #d7d7d7",
                borderRadius: "999px",
                padding: "4px 10px",
                fontSize: "13px",
                fontWeight: "600",
                background: "#f9fafb",
              }}
            >
              {roleDisplayName}
            </div>
          </div>
        </div>

        <div style={{ padding: "24px" }}>
          <Outlet />
        </div>
      </div>
    </div>
  )
}

function NavItem({ to, style, icon: Icon, children, onClick }) {
  const { pathname } = useLocation()
  const targetPath = String(to).split("?")[0]
  const isCurrent = pathname === targetPath || pathname.startsWith(`${targetPath}/`)
  return (
    <Link to={to} aria-current={isCurrent ? "page" : undefined} onClick={onClick} title={typeof children === "string" ? children : ""} style={style}>
      <Icon size={18} />
      <span>{children}</span>
    </Link>
  )
}

const floatingDashboardButtonStyle = {
  position: "fixed",
  left: "24px",
  bottom: "24px",
  zIndex: 1200,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  border: "2px solid #111827",
  borderRadius: "999px",
  padding: "10px 14px",
  background: "#ffffff",
  color: "#111827",
  fontWeight: 900,
  textDecoration: "none",
  boxShadow: "0 10px 24px rgba(0, 0, 0, 0.22)",
}

const logoutButtonStyle = {
  color: "#111",
  fontSize: "16px",
  background: "#ffffff",
  border: "1px solid transparent",
  borderRadius: "10px",
  padding: "10px 12px",
  margin: 0,
  textAlign: "left",
  cursor: "pointer",
  font: "inherit",
  transition: "background 0.15s ease, border-color 0.15s ease",
  display: "flex",
  alignItems: "center",
  gap: "10px",
  width: "100%",
}

const adminWorkspaceLinkStyle = {
  color: "#111827",
  textDecoration: "none",
  fontSize: "15px",
  display: "flex",
  alignItems: "center",
  gap: "10px",
  padding: "10px 12px",
  borderRadius: "10px",
  border: "1px solid #111827",
  background: "#f9fafb",
  fontWeight: 700,
}
