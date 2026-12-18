import TeacherCalendarReminder from './components/TeacherCalendarReminder.jsx';
import StudentReadAloudPage from "./pages/StudentReadAloudPage.jsx";
import SelfStudyPage from "./pages/SelfStudyPage.jsx";
import StockGamePage from "./pages/StockGamePage.jsx";
import FitnessTrackerPage from "./pages/FitnessTrackerPage.jsx";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext.jsx";
import { getWorkspaceMode, usesAdminWorkspace } from "./services/workspaceMode";
import Layout from "./components/Layout.jsx";
import StudentAnnouncementAlert from "./components/StudentAnnouncementAlert.jsx";
import SurveyStudio from "./pages/admin/SurveyStudio.jsx";
import AdminLayout from "./components/admin/AdminLayout.jsx";
import ProtectedRoute from "./components/ProtectedRoute.jsx";

import AssignmentsPage from "./pages/AssignmentsPage.jsx";
import AssessmentsPage from "./pages/AssessmentsPage.jsx";
import AssignmentSpeedGradingPage from "./pages/AssignmentSpeedGradingPage.jsx";
import AttendancePage from "./pages/AttendancePage.jsx";
import ClassEnrollmentPage from "./pages/ClassEnrollmentPage.jsx";
import ClassRosterPage from "./pages/ClassRosterPage.jsx";
import AnnouncementsPage from "./pages/AnnouncementsPage.jsx";
import SchoolCalendarPage from "./pages/SchoolCalendarPage.jsx";
import CoursesPage from "./pages/CoursesPage.jsx";
import CourseAssignmentsPage from "./pages/CourseAssignmentsPage.jsx";
import CourseModulesPage from "./pages/CourseModulesPage.jsx";
import DashboardPage from "./pages/DashboardPage.jsx";
import EditAssignmentPage from "./pages/EditAssignmentPage.jsx";
import EmergencyAssignmentImportPage from "./pages/EmergencyAssignmentImportPage.jsx";
import GradebookPage from "./pages/GradebookPage.jsx";
import HomeformAssignmentPage from "./pages/HomeformAssignmentPage.jsx";
import LessonsPage from "./pages/LessonsPage.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import ObserverPage from "./pages/ObserverPage.jsx";
import QuestionBanksPage from "./pages/QuestionBanksPage.jsx";
import ReportsPage from "./pages/ReportsPage.jsx";
import RubricRepositoryPage from "./pages/RubricRepositoryPage.jsx";
import StudentDashboardPage from "./pages/StudentDashboardPage.jsx";
import StudentAssessmentsPage from "./pages/StudentAssessmentsPage.jsx";
import StudentImportPage from "./pages/StudentImportPage.jsx";
import StudentLearningPathsPage from "./pages/StudentLearningPathsPage.jsx";
import StudentProgressPage from "./pages/StudentProgressPage.jsx";
import StudentReportsPage from "./pages/StudentReportsPage.jsx";
import StudentSnapshotPage from "./pages/StudentSnapshotPage.jsx";
import TimetableBuilderPage from "./pages/TimetableBuilderPage.jsx";
import TeacherStudentViewPage from "./pages/TeacherStudentViewPage.jsx";
import UsersPage from "./pages/UsersPage.jsx";

import AdminDashboardPage from "./pages/admin/AdminDashboardPage.jsx";
import AdminCoursesPage from "./pages/admin/CoursesPage.jsx";
import AdminCourseWorkspacePage from "./pages/admin/AdminCourseWorkspacePage.jsx";
import AdminCourseLearningPathsPage from "./pages/admin/AdminCourseLearningPathsPage.jsx";
import AdminCourseLessonsPage from "./pages/admin/AdminCourseLessonsPage.jsx";
import AdminCourseStudentsPage from "./pages/admin/AdminCourseStudentsPage.jsx";
import AdminCourseTeacherPage from "./pages/admin/AdminCourseTeacherPage.jsx";
import AdminTeachersPage from "./pages/admin/AdminTeachersPage.jsx";
import AdminStudentsPage from "./pages/admin/AdminStudentsPage.jsx";
import AdminGradebooksPage from "./pages/admin/AdminGradebooksPage.jsx";
import AdminReportsPage from "./pages/admin/AdminReportsPage.jsx";
import AdminAnalyticsPage from "./pages/admin/AdminAnalyticsPage.jsx";
import AdminSafeReportsPage from "./pages/admin/AdminSafeReportsPage.jsx";
import AdminSchoolSettingsPage from "./pages/admin/AdminSchoolSettingsPage.jsx";
import AdminSystemPage from "./pages/admin/AdminSystemPage.jsx";
import AdminStudentSchedulePrinterPage from "./pages/admin/AdminStudentSchedulePrinterPage.jsx";
import AdminQuickEnrollmentPage from "./pages/admin/AdminQuickEnrollmentPage.jsx";

function LoginRoute() {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) return <LoginPage />;

  if (user.role === "student") {
    const quizPath=location.state?.from?.pathname;
    return <Navigate to={quizPath?.startsWith("/quizzes/") ? quizPath : "/student"} replace />;
  }

  if (user.role === "parent") {
    return <Navigate to="/parent" replace />;
  }

  if (user.role === "observer") {
    return <Navigate to="/observer" replace />;
  }

  if (user.role === "admin") {
    return <Navigate to="/admin" replace />;
  }

  return <Navigate to="/dashboard" replace />;
}

function TeacherProtectedLayout() {
  const { user } = useAuth();
  const adminWorkspace = usesAdminWorkspace(user?.role, getWorkspaceMode());
  return (
    <ProtectedRoute allowedRoles={["teacher", "admin"]}>
      {adminWorkspace ? <AdminLayout /> : <Layout />}
    </ProtectedRoute>
  );
}

function AdminProtectedLayout() {
  return (
    <ProtectedRoute allowedRoles={["admin"]}>
      <AdminLayout />
    </ProtectedRoute>
  );
}

function App() {
  return (
    <><TeacherCalendarReminder /><StudentAnnouncementAlert /><Routes>
      <Route path="/login" element={<LoginRoute />} />
      <Route path="/quizzes/:surveyId" element={<ProtectedRoute allowedRoles={["student", "teacher", "admin"]}><SurveyStudio publicSurvey quizMode /></ProtectedRoute>} />
      <Route path="/surveys/:surveyId" element={<SurveyStudio publicSurvey />} />

      <Route
        path="/assignments/:assignmentId/grade"
        element={
          <ProtectedRoute allowedRoles={["teacher", "admin"]}>
            <AssignmentSpeedGradingPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/assignments/:assignmentId/edit"
        element={
          <ProtectedRoute allowedRoles={["teacher", "admin"]}>
            <EditAssignmentPage />
          </ProtectedRoute>
        }
      />

      <Route element={<TeacherProtectedLayout />}>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/quiz-builder" element={<SurveyStudio quizMode />} />
        <Route path="/users" element={<UsersPage />} />
        <Route path="/courses" element={<CoursesPage />} />
        <Route path="/course-assignments/:courseId" element={<CourseAssignmentsPage />} />
        <Route path="/courses/:courseId/modules" element={<CourseModulesPage />} />
        <Route path="/lessons" element={<LessonsPage />} />
        <Route path="/assignments" element={<AssignmentsPage />} />
        <Route path="/import-emergency-assignment" element={<EmergencyAssignmentImportPage />} />
        <Route path="/assessments" element={<AssessmentsPage />} />
        <Route path="/question-banks" element={<QuestionBanksPage />} />
        <Route path="/gradebook" element={<GradebookPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/rubric-repository" element={<RubricRepositoryPage />} />
        <Route path="/timetable-builder" element={<TimetableBuilderPage />} />
        <Route path="/student-import" element={<StudentImportPage />} />
        <Route path="/homeform-assignment" element={<HomeformAssignmentPage />} />
        <Route path="/class-enrollment" element={<ClassEnrollmentPage />} />
        <Route path="/class-roster" element={<ClassRosterPage />} />
        <Route path="/enrolled-students" element={<Navigate to="/class-roster" replace />} />
        <Route path="/stock-game" element={<StockGamePage />} />
        <Route path="/fitness-tracker" element={<FitnessTrackerPage />} />
        <Route path="/attendance" element={<AttendancePage />} />
        <Route path="/courses/:courseId/attendance" element={<AttendancePage />} />
        <Route path="/student-snapshot/:courseId/:studentEmail" element={<StudentSnapshotPage />} />
      </Route>

      <Route
        path="/student-view"
        element={
          <ProtectedRoute allowedRoles={["teacher", "admin"]}>
            <TeacherStudentViewPage />
          </ProtectedRoute>
        }
      />

      <Route element={<AdminProtectedLayout />}>
        <Route path="/admin" element={<AdminDashboardPage />} />
        <Route path="/admin/quizzes" element={<SurveyStudio quizMode adminView />} />
        <Route path="/admin/surveys" element={<SurveyStudio />} />
        <Route path="/admin/courses" element={<AdminCoursesPage />} />
        <Route path="/admin/users" element={<UsersPage />} />
        <Route path="/admin/teachers" element={<AdminTeachersPage />} />
        <Route path="/admin/students" element={<AdminStudentsPage />} />
        <Route path="/admin/student-schedules" element={<AdminStudentSchedulePrinterPage />} />
        <Route path="/admin/class-rosters" element={<ClassRosterPage />} />
        <Route path="/admin/quick-enrollment" element={<AdminQuickEnrollmentPage />} />
        <Route path="/admin/calendar" element={<SchoolCalendarPage />} />
        <Route path="/admin/self-study" element={<SelfStudyPage />} />
        <Route path="/admin/stock-game" element={<StockGamePage />} />
        <Route path="/admin/fitness-tracker" element={<FitnessTrackerPage />} />
        <Route path="/admin/gradebooks" element={<AdminGradebooksPage />} />
        <Route path="/admin/reports" element={<AdminReportsPage />} />
        <Route path="/admin/print-reports" element={<ReportsPage />} />
        <Route path="/admin/safe-reports" element={<AdminSafeReportsPage />} />
        <Route path="/admin/analytics" element={<AdminAnalyticsPage />} />
        <Route path="/admin/settings" element={<AdminSchoolSettingsPage />} />
        <Route path="/admin/system" element={<AdminSystemPage />} />
        <Route path="/admin/import-emergency-assignment" element={<EmergencyAssignmentImportPage />} />
        <Route path="/admin/courses/:courseName" element={<AdminCourseWorkspacePage />} />
        <Route path="/admin/courses/:courseName/assignments" element={<CourseAssignmentsPage />} />
        <Route path="/admin/courses/:courseId/learning-paths" element={<AdminCourseLearningPathsPage />} />
        <Route path="/admin/courses/:courseId/lessons" element={<AdminCourseLessonsPage />} />
        <Route path="/admin/courses/:courseId/students" element={<AdminCourseStudentsPage />} />
        <Route path="/admin/courses/:courseId/teacher" element={<AdminCourseTeacherPage />} />
        <Route path="/admin/courses/:courseId/reports" element={<ReportsPage />} />
        <Route path="/admin/courses/:courseId/attendance" element={<AttendancePage />} />
        <Route path="/admin/courses/:courseId/analytics" element={<DashboardPage />} />
      </Route>

      <Route path="/student-stock-game" element={<ProtectedRoute allowedRoles={["student"]}><StockGamePage /></ProtectedRoute>} />
      <Route path="/student-fitness" element={<ProtectedRoute allowedRoles={["student"]}><FitnessTrackerPage /></ProtectedRoute>} />
      <Route
        path="/student"
        element={
          <ProtectedRoute allowedRoles={["student"]}>
            <StudentDashboardPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/student-assessments"
        element={
          <ProtectedRoute allowedRoles={["student"]}>
            <StudentAssessmentsPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/observer"
        element={
          <ProtectedRoute allowedRoles={["observer", "admin"]}>
            <ObserverPage />
          </ProtectedRoute>
        }
      />

      <Route path="/student-read-aloud" element={<ProtectedRoute allowedRoles={["student", "teacher", "admin"]}><StudentReadAloudPage /></ProtectedRoute>} />

      <Route path="/announcements" element={<ProtectedRoute allowedRoles={["admin", "teacher", "student"]}><AnnouncementsPage /></ProtectedRoute>} />

      <Route path="/self-study" element={<ProtectedRoute allowedRoles={["admin", "teacher", "observer", "parent", "student"]}><SelfStudyPage /></ProtectedRoute>} />

      <Route
        path="/calendar"
        element={
          <ProtectedRoute allowedRoles={["admin", "teacher", "observer", "parent", "student"]}>
            <SchoolCalendarPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/parent"
        element={
          <ProtectedRoute allowedRoles={["parent"]}>
            <ObserverPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/student-progress"
        element={
          <ProtectedRoute allowedRoles={["student"]}>
            <StudentProgressPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/student-learning-paths"
        element={
          <ProtectedRoute allowedRoles={["student"]}>
            <StudentLearningPathsPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/student-reports"
        element={
          <ProtectedRoute allowedRoles={["student"]}>
            <StudentReportsPage />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes></>
  );
}

export default App;
