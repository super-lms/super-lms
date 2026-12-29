const {loadHomeroomDirectory} = require("./homeroomDirectory");
const {loadObserverTestSummary} = require("./observerTestSummary");
const { calculateTeacherRubric } = require('./teacherRubricScoring');
const {gradebookSubmissionIndex,latestSubmissionByAssignment} = require('./gradebookSubmissions');
const express = require("express");
const crypto = require("crypto");
const cors = require("cors");
const pool = require("./db");
const { startDatabaseWatchdog } = require("./databaseWatchdog");
const { ensureAssignmentTimeZones } = require("./assignmentTime");
const { ensureAssignmentCohorts, resolveAssignmentCohort, cohortGradingMiddleware } = require("./assignmentCohorts");
const { loadGradingRoster } = require("./gradingRoster");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const xlsx = require("xlsx");
const authRoutes = require("../api/auth-api/routes");
const { ensurePasswordRecoveryTables } = authRoutes;
const { authenticateJWT, requireRole } = require("../middleware/auth");
const demoRoutes = require("./routes/demoRoutes");
const masterStudentRoutes = require("./routes/masterStudentRoutes");
const teacherDesignedRubricImportRoutes = require("./routes/teacherDesignedRubricImportRoutes");
const adminUserRoutes = require("./routes/adminUserRoutes");
const rubricRepositoryRoutes = require("./routes/rubricRepositoryRoutes");
const questionBankRoutes = require("./routes/questionBankRoutes");
const assessmentImportRoutes = require("./routes/assessmentImportRoutes");
const emergencyAssignmentImportRoutes = require("./routes/emergencyAssignmentImportRoutes");
const dingtalkRoutes = require("./routes/dingtalkRoutes");
const {
  router: assessmentRoutes,
  ensureAssessmentTables,
} = require("./routes/assessmentRoutes");
const {
  ensureCourseSectionStructure: ensureCourseSectionStructureWithPool,
  resolveContentCourseId: resolveContentCourseIdWithPool,
  getApprovedSectionIdentity,
} = require("./courseSections");
const { shouldShowCourseForTeacher } = require("./teacherCourseVisibility");
const { Document, Packer, Paragraph, Table, TableCell, TableRow, WidthType, TextRun } = require("docx");

const lateMarkPilot = require('./lateMarkPilot').createLateMarkPilot(pool);
const submissionClosure = require('./submissionClosure').createSubmissionClosure(pool);
const submissionDeadlines = require('./submissionDeadline').createSubmissionDeadline(pool, lateMarkPilot, submissionClosure);
const app = express();
const port = 3000;
let databaseServiceStatus = {
  state: "starting",
  consecutiveFailures: 0,
  restartRequested: false,
  checkedAt: null,
};
const RTI_APP_URL = String(
  process.env.RTI_APP_URL ||
    (process.env.NODE_ENV === "production"
      ? "https://repository-name-cbc-rti-paper-trail-production.up.railway.app"
      : "http://localhost:5050")
).trim();

function getRtiSsoSecret() {
  return String(
    process.env.RTI_SSO_SECRET ||
      (process.env.NODE_ENV === "production"
        ? ""
        : "super-lms-rti-local-development-secret")
  );
}

app.use(cors());
app.use(express.json({ limit: "75mb" }));
app.get("/api/system/database-status", (_req, res) => {
  const available = !["repairing", "restarting"].includes(databaseServiceStatus.state);
  return res.status(available ? 200 : 503).json({
    available,
    state: databaseServiceStatus.state,
    message: available
      ? "SUPER LMS database is available."
      : "SUPER LMS detected a database lock and is repairing it automatically. Please wait about one minute, then try again.",
    checked_at: databaseServiceStatus.checkedAt,
  });
});
app.use("/api", (req, res, next) => {
  if (!["repairing", "restarting"].includes(databaseServiceStatus.state)) return next();
  res.set("Retry-After", "30");
  return res.status(503).json({
    success: false,
    code: "DATABASE_AUTO_REPAIR",
    error: "SUPER LMS detected a database lock and is repairing it automatically. No work has been lost. Please wait about one minute, then try again.",
  });
});
app.use('/api', require('./accountActivity').createAccountActivity(pool).guard);
const assignmentAttempts = require('./assignmentAttempts').createAssignmentAttempts(pool, ensureSubmissionAttachmentsTable);
const {parseLimit:parseAssignmentAttemptLimit} = require('./assignmentAttempts');
const heldSubmissions = require('./heldSubmissions').createHeldSubmissions(pool, submissionDeadlines, ensureSubmissionAttachmentsTable, assignmentAttempts);
app.use('/api/assignments',require('./routes/assignmentAttemptRoutes').createAssignmentAttemptRouter(pool,assignmentAttempts));
app.use('/api',require('./routes/lateMarkPilotRoutes').createLateMarkPilotRouter(pool,lateMarkPilot));
app.use('/api/classes',require('./submissionClosure').createSubmissionClosureRouter(pool,submissionClosure));
app.use('/api/assignments',require('./routes/lateSubmissionRoutes').createLateSubmissionRouter(pool,submissionDeadlines,heldSubmissions,lateMarkPilot));
app.use('/api/assignments',require('./routes/readAloudRoutes').createReadAloudRouter(pool,submissionDeadlines,{studentHasLiveCourseAccess,assignmentIsAvailableToStudents}));
app.use('/api/stock-game',require('./routes/stockGameRoutes').createStockGameRouter(pool));
app.use('/api/fitness',require('./routes/fitnessRoutes').createFitnessRouter(pool));
app.use('/api/feedback-files',require('./routes/feedbackFileRoutes').createFeedbackFileRouter(pool));
app.use('/api/self-study',require('./routes/selfStudyRoutes').createSelfStudyRouter(pool));
app.use('/api/admin/grade-export',require('./schoolGradeExport').createSchoolGradeExportRouter(pool));
app.use('/api/admin/risk-alerts',require('./routes/adminRiskRoutes').createAdminRiskRouter(pool));
app.use('/api/admin/student-transfers', require('./routes/studentTransferRoutes').createStudentTransferRouter(pool, async () => { await ensureAttendanceTables(); await ensureStudentReportCommentsTable(); await ensureCourseScheduleSettingsTable(); }));
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  next();
});

const uploadDir = process.env.RAILWAY_VOLUME_MOUNT_PATH
  ? path.resolve(process.env.RAILWAY_VOLUME_MOUNT_PATH)
  : path.join(__dirname, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });
app.use('/api/pdf-feedback',require('./routes/pdfFeedbackRoutes').createPdfFeedbackRouter(pool,{uploadDir,ensureAttachments:ensureSubmissionAttachmentsTable}));
app.use('/api/assignments', require('./routes/assignmentBatchDownload').createAssignmentBatchDownloadRouter(pool, { uploadDir, ensureAttachments: ensureSubmissionAttachmentsTable }));

const upload = multer({
  dest: uploadDir,
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
});

const studentAttachmentUpload = multer({
  dest: uploadDir,
  limits: {
    fileSize: 50 * 1024 * 1024,
  },
});

function handleStudentAttachmentUpload(req, res, next) {
  studentAttachmentUpload.single("attachment")(req, res, (error) => {
    if (!error) return next();
    if (error.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ error: "Student attachments must be 50 MB or smaller" });
    }
    return res.status(400).json({ error: error.message || "The attachment could not be uploaded" });
  });
}

const { createTeacherResourceUpload } = require("./teacherResourceUpload");
const teacherResources = createTeacherResourceUpload();
const handleLessonResourceUpload = teacherResources.multiple;
const handleSingleResourceUpload = teacherResources.single;
const teacherDiskUpload = multer({
  dest: uploadDir,
  limits: { fileSize: 250 * 1024 * 1024 + 1 },
});
function handleTeacherDiskUpload(req, res, next) {
  teacherDiskUpload.single("attachment")(req, res, (error) => {
    if (!error) return next();
    return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
      error: error.code === "LIMIT_FILE_SIZE"
        ? "The resource must be 250 MB or smaller"
        : "The resource could not be uploaded",
    });
  });
}

async function saveCourseResource(client, { courseId, originalName, mimeType, fileData, createdBy }) {
  const extension = path.extname(String(originalName || "")).slice(0, 20);
  const storedName = `${Date.now()}-${crypto.randomUUID()}${extension}`;
  const result = await client.query(
    `INSERT INTO course_resources
       (course_id, stored_name, original_name, mime_type, file_size, file_data, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, course_id, original_name, mime_type, file_size, created_at`,
    [courseId, storedName, originalName, mimeType, fileData.length, fileData, createdBy || null]
  );
  return { ...result.rows[0], stored_name: storedName, file_path: `/course-resources/${storedName}` };
}

app.get("/uploads/:storedName", async (req, res, next) => {
  try {
    await ensureSubmissionAttachmentsTable();
    const storedName = path.basename(String(req.params.storedName || ""));

    if (!storedName) {
      return next();
    }

    const attachmentResult = await pool.query(
      `
      SELECT id, original_name, mime_type, file_data
      FROM submission_attachments
      WHERE stored_name = $1
      ORDER BY id DESC
      LIMIT 1
      `,
      [storedName]
    );

    if (attachmentResult.rows.length === 0) {
      return next();
    }

    const attachment = attachmentResult.rows[0];
    const filePath = path.join(uploadDir, storedName);
    let fileData = Buffer.isBuffer(attachment.file_data) ? attachment.file_data : null;

    if ((!fileData || fileData.length === 0) && fs.existsSync(filePath)) {
      fileData = fs.readFileSync(filePath);
      if (fileData.length > 0) {
        await pool.query(
          `UPDATE submission_attachments SET file_data = $1, size_bytes = $2 WHERE id = $3`,
          [fileData, fileData.length, attachment.id]
        );
      }
    }

    if (!fileData || fileData.length === 0) {
      return res.status(410).type("text/plain").send(
        "This older uploaded file is no longer available. Please ask the student to upload it again."
      );
    }
    const originalName = String(attachment.original_name || storedName)
      .replace(/[\r\n"]/g, "_");
    const originalExtension = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, "");
    const asciiFallbackName = `student-upload${originalExtension}`;
    const encodedOriginalName = encodeURIComponent(originalName)
      .replace(/['()]/g, escape)
      .replace(/\*/g, "%2A");
    const mimeType = String(attachment.mime_type || "application/octet-stream");

    res.type(mimeType);
    res.set(
      "Content-Disposition",
      `inline; filename="${asciiFallbackName}"; filename*=UTF-8''${encodedOriginalName}`
    );
    res.set("Cache-Control", "private, no-cache");
    return res.send(fileData);
  } catch (err) {
    console.error("GET /uploads/:storedName failed:", err);
    return next();
  }
});

app.get("/teacher-audio-feedback/:storedName", async (req, res, next) => {
  try {
    await ensureTeacherAudioFeedbackTable();
    const storedName = path.basename(String(req.params.storedName || ""));
    const result = await pool.query(
      `SELECT mime_type, file_data FROM teacher_audio_feedback WHERE stored_name = $1 LIMIT 1`,
      [storedName]
    );
    if (!result.rows[0]) return next();
    return res.type(result.rows[0].mime_type || "audio/webm").send(result.rows[0].file_data);
  } catch (error) {
    return next(error);
  }
});
app.use("/uploads", express.static(uploadDir));
app.use("/api/auth", authRoutes);
app.use("/api/quizzes", require("./routes/quizzes").createQuizzesRouter(pool));
app.use("/api/surveys", require("./routes/surveys").createSurveysRouter(pool));
app.use("/api/announcements", require("./routes/announcements").createAnnouncementsRouter(pool));
app.use("/api/demo", demoRoutes);
app.use("/api/master-students", upload.single("file"), masterStudentRoutes);
app.use("/api", teacherDesignedRubricImportRoutes);
app.use("/api", rubricRepositoryRoutes);
app.use("/api", questionBankRoutes);
app.use("/api", assessmentImportRoutes);
app.use("/api", assessmentRoutes);
app.use("/api", emergencyAssignmentImportRoutes);
app.use("/api", dingtalkRoutes);
app.use("/api/users", adminUserRoutes);
let studentInfoColumnsReady;
async function ensureStudentInfoColumns() {
  if (!studentInfoColumnsReady) {
    studentInfoColumnsReady = (async () => {
      const result = await pool.query(`
        SELECT COUNT(*) = 3 AS ready
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'users'
          AND column_name IN ('parent_email', 'student_id', 'observer_relationship')
      `);
      if (result.rows[0]?.ready) return;

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS parent_email TEXT`);
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS student_id TEXT`);
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS observer_relationship TEXT`);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    })().catch((error) => {
      studentInfoColumnsReady = undefined;
      throw error;
    });
  }
  return studentInfoColumnsReady;
}

let manualStudentDirectoryReady;
async function ensureManualStudentDirectorySupport() {
  if (!manualStudentDirectoryReady) {
    manualStudentDirectoryReady = (async () => {
      const result = await pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE column_name = 'parent_email') = 1 AS has_parent_email,
          BOOL_OR(column_name = 'pen' AND is_nullable = 'YES') AS pen_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'master_students'
      `);
      if (result.rows[0]?.has_parent_email && result.rows[0]?.pen_is_nullable) return;

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(`ALTER TABLE master_students ALTER COLUMN pen DROP NOT NULL`);
        await client.query(`ALTER TABLE master_students ADD COLUMN IF NOT EXISTS parent_email TEXT`);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    })().catch((error) => {
      manualStudentDirectoryReady = undefined;
      throw error;
    });
  }
  return manualStudentDirectoryReady;
}

let courseTypeColumnReady;
async function ensureCourseTypeColumn() {
  if (!courseTypeColumnReady) {
    courseTypeColumnReady = (async () => {
      const result = await pool.query(`
        SELECT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'courses' AND column_name = 'course_type'
        ) AS ready
      `);
      if (result.rows[0]?.ready) return;
      await pool.query(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS course_type TEXT DEFAULT 'custom_competency'`);
    })().catch((error) => {
      courseTypeColumnReady = undefined;
      throw error;
    });
  }
  return courseTypeColumnReady;
}

async function ensureCourseScheduleSettingsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS course_schedule_settings (
      course_id INTEGER PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
      semester TEXT NOT NULL DEFAULT 'unassigned',
      block_key TEXT NOT NULL DEFAULT 'unassigned',
      room TEXT NOT NULL DEFAULT 'TBA',
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);
}

async function ensureSchoolCalendarTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS school_calendar_events (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      starts_at TIMESTAMPTZ NOT NULL,
      ends_at TIMESTAMPTZ NOT NULL,
      all_day BOOLEAN NOT NULL DEFAULT false,
      location TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#2563eb',
      audiences JSONB NOT NULL DEFAULT '["bc_teacher", "chinese_homeroom_teacher", "parent", "observer", "student"]'::jsonb,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (ends_at >= starts_at)
    )
  `);

  // Existing events were created before students could use the calendar.
  // Run this once so staff do not need to recreate or edit those events.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS school_calendar_feature_migrations (
      migration_key TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const migration = await pool.query(
    `SELECT 1 FROM school_calendar_feature_migrations
     WHERE migration_key = 'calendar-events-visible-to-students-v1'`
  );
  if (migration.rowCount === 0) {
    await pool.query(`
      UPDATE school_calendar_events
      SET audiences = CASE
        WHEN audiences ? 'student' THEN audiences
        ELSE audiences || '"student"'::jsonb
      END,
      updated_at = NOW()
    `);
    await pool.query(
      `INSERT INTO school_calendar_feature_migrations (migration_key)
       VALUES ('calendar-events-visible-to-students-v1')
       ON CONFLICT (migration_key) DO NOTHING`
    );
  }
}

function calendarAudienceForUser(user) {
  const role = String(user?.role || '').trim().toLowerCase();
  if (role === 'parent') return 'parent';
  if (role === 'teacher') return 'bc_teacher';
  if (role === 'observer') {
    return String(user?.observer_relationship || '').trim().toLowerCase() === 'chinese_homeroom_teacher'
      ? 'chinese_homeroom_teacher'
      : 'observer';
  }
  return role;
}

function normaliseCalendarAudiences(value) {
  const allowed = new Set(['bc_teacher', 'chinese_homeroom_teacher', 'parent', 'observer', 'student']);
  const audiences = Array.isArray(value) ? value.map((item) => String(item || '').trim()) : [];
  return [...new Set(audiences.filter((item) => allowed.has(item)))];
}

async function ensureStudentReportCommentsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS student_report_comments (
      id SERIAL PRIMARY KEY,
      class_id INTEGER REFERENCES courses(id) ON DELETE CASCADE,
      student_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      com1 TEXT DEFAULT '',
      com2 TEXT DEFAULT '',
      updated_at TIMESTAMP DEFAULT NOW(),
      UNIQUE (class_id, student_user_id)
    )
  `);
}
async function ensureSafeReportTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS safe_reports (
      id SERIAL PRIMARY KEY,
      student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_name TEXT DEFAULT '',
      student_email TEXT DEFAULT '',
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      location TEXT DEFAULT '',
      people_involved TEXT DEFAULT '',
      attachment_original_name TEXT DEFAULT '',
      attachment_stored_name TEXT DEFAULT '',
      attachment_path TEXT DEFAULT '',
      attachment_mime_type TEXT DEFAULT '',
      attachment_size_bytes INTEGER DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'New',
      admin_notes TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);
}

async function ensureSubmissionAttachmentsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS submission_attachments (
      id SERIAL PRIMARY KEY,
      submission_id INTEGER REFERENCES submissions(id) ON DELETE CASCADE,
      assignment_id INTEGER REFERENCES assignments(id) ON DELETE CASCADE,
      student_email TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      mime_type TEXT DEFAULT '',
      size_bytes INTEGER DEFAULT 0,
      file_data BYTEA,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE submission_attachments ADD COLUMN IF NOT EXISTS file_data BYTEA`);
}

async function ensureTeacherAudioFeedbackTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS teacher_audio_feedback (
      id SERIAL PRIMARY KEY,
      submission_id INTEGER NOT NULL UNIQUE REFERENCES submissions(id) ON DELETE CASCADE,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      student_email TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'audio/webm',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      file_data BYTEA NOT NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);
}

async function ensureAttendanceTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS attendance_sessions (
      id SERIAL PRIMARY KEY,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      attendance_date DATE NOT NULL,
      teacher_email TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW(),
      CONSTRAINT attendance_sessions_unique_course_date UNIQUE (course_id, attendance_date)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS attendance_records (
      id SERIAL PRIMARY KEY,
      attendance_session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      student_email TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('Present', 'Absent', 'Late', 'Excused')),
      note TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW(),
      CONSTRAINT attendance_records_unique_session_student UNIQUE (
        attendance_session_id,
        student_email
      )
    )
  `);
}


const ensureCourseSectionStructure = () => ensureCourseSectionStructureWithPool(pool);
const resolveContentCourseId = (courseId, queryable = pool) =>
  resolveContentCourseIdWithPool(pool, courseId, queryable);

async function studentHasLiveCourseAccess(studentUserId, contentCourseId, cohortId = null) {
  const result = await pool.query(
    `SELECT 1
     FROM class_enrollments ce
     JOIN courses section_course ON section_course.id = ce.class_id
     WHERE ce.student_user_id = $1
       AND COALESCE(section_course.master_course_id, section_course.id) = $2
       AND section_course.is_live = TRUE
       AND ($3::INTEGER IS NULL OR ce.class_id = $3)
     LIMIT 1`,
    [Number(studentUserId), Number(contentCourseId), cohortId]
  );
  return result.rows.length > 0;
}

async function learnerCanAccessCourse(req, requestedCourseId) {
  const role = String(req.user?.role || "").toLowerCase();
  if (["admin", "teacher"].includes(role)) return true;
  const contentCourseId = await resolveContentCourseId(requestedCourseId);
  if (!contentCourseId) return false;
  if (role === "student") {
    return studentHasLiveCourseAccess(req.user?.id, contentCourseId);
  }
  if (role === "observer") {
    const result = await pool.query(
      `SELECT 1
       FROM observer_student_links osl
       JOIN class_enrollments ce ON ce.student_user_id = osl.student_user_id
       JOIN courses section_course ON section_course.id = ce.class_id
       WHERE osl.observer_user_id = $1
         AND section_course.is_live = TRUE
         AND COALESCE(section_course.master_course_id, section_course.id) = $2
       LIMIT 1`,
      [Number(req.user?.id), contentCourseId]
    );
    return result.rows.length > 0;
  }
  return false;
}

function assignmentIsAvailableToStudents(assignment) {
  if (!assignment || assignment.is_published !== true) return false;
  if (!assignment.available_from) return true;
  return new Date(assignment.available_from).getTime() <= Date.now();
}

let rubricFrameworkReady;
async function ensureRubricFrameworkTables() {
  if (rubricFrameworkReady) return rubricFrameworkReady;
  rubricFrameworkReady = (async () => {
  const existing = await pool.query(`
    SELECT
      to_regclass('public.main_competencies') IS NOT NULL AS has_main,
      to_regclass('public.competencies') IS NOT NULL AS has_competencies,
      to_regclass('public.sub_competency_facets') IS NOT NULL AS has_facets,
      to_regclass('public.assignment_rubrics') IS NOT NULL AS has_rubrics,
      to_regclass('public.rubric_criteria') IS NOT NULL AS has_criteria,
      to_regclass('public.rubric_scores') IS NOT NULL AS has_scores,
      to_regclass('public.teacher_designed_rubrics') IS NOT NULL AS has_teacher_rubrics,
      to_regclass('public.rubric_repository') IS NOT NULL AS has_repository,
      (SELECT COUNT(*) = 2 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'assignment_rubrics'
         AND column_name IN ('full_rubric_json', 'full_rubric_activity_type')) AS has_rubric_columns,
      (SELECT COUNT(*) = 2 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'rubric_criteria'
         AND column_name IN ('competency_bucket', 'bucket_weight_percent')) AS has_criteria_columns
  `);
  const schema = existing.rows[0] || {};
  if (schema.has_main && schema.has_competencies && schema.has_facets && schema.has_rubrics &&
      schema.has_criteria && schema.has_scores && schema.has_teacher_rubrics && schema.has_repository &&
      schema.has_rubric_columns && schema.has_criteria_columns) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS main_competencies (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT ''
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS competencies (
      id SERIAL PRIMARY KEY,
      main_competency_id INTEGER REFERENCES main_competencies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT DEFAULT ''
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sub_competency_facets (
      id SERIAL PRIMARY KEY,
      competency_id INTEGER REFERENCES competencies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT DEFAULT ''
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS assignment_rubrics (
      id SERIAL PRIMARY KEY,
      assignment_id INTEGER REFERENCES assignments(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS rubric_criteria (
      id SERIAL PRIMARY KEY,
      rubric_id INTEGER REFERENCES assignment_rubrics(id) ON DELETE CASCADE,
      facet_id INTEGER REFERENCES sub_competency_facets(id) ON DELETE SET NULL,
      criterion_text TEXT NOT NULL,
      sort_order INTEGER DEFAULT 1
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS rubric_scores (
      id SERIAL PRIMARY KEY,
      rubric_criterion_id INTEGER REFERENCES rubric_criteria(id) ON DELETE CASCADE,
      student_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      score NUMERIC,
      evidence_note TEXT DEFAULT '',
      updated_at TIMESTAMP DEFAULT NOW(),
      UNIQUE (rubric_criterion_id, student_user_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS teacher_designed_rubrics (
      id SERIAL PRIMARY KEY,
      assignment_id INTEGER REFERENCES assignments(id) ON DELETE CASCADE UNIQUE,
      title TEXT DEFAULT '',
      level_count INTEGER DEFAULT 4,
      criteria_json JSONB DEFAULT '[]'::jsonb,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS rubric_repository (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'PERSONAL',
      status TEXT NOT NULL DEFAULT 'DRAFT',
      department TEXT DEFAULT '',
      course TEXT DEFAULT '',
      grade TEXT DEFAULT '',
      subject TEXT DEFAULT '',
      level_count INTEGER DEFAULT 4,
      criteria_json JSONB DEFAULT '[]'::jsonb,
      created_by TEXT DEFAULT '',
      approved_by TEXT DEFAULT '',
      parent_rubric_id INTEGER REFERENCES rubric_repository(id) ON DELETE SET NULL,
      version TEXT DEFAULT '1.0',
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE assignment_rubrics
    ADD COLUMN IF NOT EXISTS full_rubric_json JSONB
  `);

  await pool.query(`
    ALTER TABLE assignment_rubrics
    ADD COLUMN IF NOT EXISTS full_rubric_activity_type TEXT
  `);

  await pool.query(`ALTER TABLE rubric_criteria ADD COLUMN IF NOT EXISTS competency_bucket TEXT`);
  await pool.query(`ALTER TABLE rubric_criteria ADD COLUMN IF NOT EXISTS bucket_weight_percent NUMERIC`);

  await pool.query(`
    INSERT INTO main_competencies (name, description)
    VALUES
      ('Comprehend and Connect', 'Analyze, interpret, and critique texts.'),
      ('Create and Communicate', 'Write, speak, and communicate for varied purposes.'),
      ('Contextual Knowledge', 'Understand genre, form, literary elements, perspectives, and context.')
    ON CONFLICT (name) DO NOTHING
  `);
  })().catch((error) => {
    rubricFrameworkReady = undefined;
    throw error;
  });
  return rubricFrameworkReady;
}

function rubricScoreToPercent(score) {
  const numericScore = Number(score);

  if (Number.isNaN(numericScore)) {
    return null;
  }

  if (numericScore >= 6) return 100;
  if (numericScore >= 5) return 86 + ((numericScore - 5) * (100 - 86));
  if (numericScore >= 4) return 73 + ((numericScore - 4) * (86 - 73));
  if (numericScore >= 3) return 60 + ((numericScore - 3) * (73 - 60));
  if (numericScore >= 2) return 50 + ((numericScore - 2) * (60 - 50));
  if (numericScore >= 1) return 40 + ((numericScore - 1) * (50 - 40));

  return 40;
}

function average(values) {
  const safeValues = values
    .map((value) => Number(value))
    .filter((value) => !Number.isNaN(value));

  if (safeValues.length === 0) {
    return null;
  }

  const total = safeValues.reduce((sum, value) => sum + value, 0);
  return total / safeValues.length;
}

function parseCsvLine(line) {
  const values = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const nextChar = line[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      values.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  values.push(current.trim());
  return values;
}

function parseCsvTextToRows(csvText) {
  const lines = String(csvText || "")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");

  if (lines.length < 2) {
    throw new Error("CSV must contain a header row and at least one student row");
  }

  const header = parseCsvLine(lines[0]).map((value) => value.trim());
  const requiredHeaders = [
    "class_name",
    "student_name",
    "student_email",
    "parent_email",
    "student_id",
  ];

  for (const requiredHeader of requiredHeaders) {
    if (!header.includes(requiredHeader)) {
      throw new Error(`CSV is missing required header: ${requiredHeader}`);
    }
  }

  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const row = {};

    header.forEach((columnName, index) => {
      row[columnName] = String(values[index] || "").trim();
    });

    return row;
  });
}

async function importClassRows(rows) {
  await ensureStudentInfoColumns();

  const className = String(rows[0]?.class_name || "").trim();

  if (!className) {
    throw new Error("class_name is required");
  }

  const classResult = await pool.query(
    `
    SELECT id
    FROM courses
    WHERE title = $1
    LIMIT 1
    `,
    [className]
  );

  let classId;

  if (classResult.rows.length > 0) {
    classId = classResult.rows[0].id;
  } else {
    const insertedClassResult = await pool.query(
      `
      INSERT INTO courses (title, description)
      VALUES ($1, $2)
      RETURNING id
      `,
      [className, ""]
    );

    classId = insertedClassResult.rows[0].id;
  }

  let createdStudents = 0;
  let updatedStudentRoles = 0;
  let enrolledStudents = 0;

  for (const row of rows) {
    const studentName = String(row.student_name || "").trim();
    const studentEmail = String(row.student_email || "").trim().toLowerCase();
    const parentEmail = String(row.parent_email || "").trim().toLowerCase();
    const studentId = String(row.student_id || "").trim();

    if (!studentName || !studentEmail) {
      continue;
    }

    const userResult = await pool.query(
      `
      SELECT id, role
      FROM users
      WHERE LOWER(email) = $1
      LIMIT 1
      `,
      [studentEmail]
    );

    let userId;

    if (userResult.rows.length > 0) {
      userId = userResult.rows[0].id;

      const currentRole = String(userResult.rows[0].role || "").trim().toLowerCase();

      const nameParts = studentName.split(/\s+/).filter(Boolean);
      const firstName = nameParts[0] || "Student";
      const lastName = nameParts.slice(1).join(" ") || "User";

      await pool.query(
        `
        UPDATE users
        SET first_name = $1,
            last_name = $2,
            role = 'student',
            parent_email = $3,
            student_id = $4,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $5
        `,
        [firstName, lastName, parentEmail, studentId, userId]
      );

      if (currentRole !== "student") {
        updatedStudentRoles += 1;
      }
    } else {
      const nameParts = studentName.split(/\s+/).filter(Boolean);
      const firstName = nameParts[0] || "Student";
      const lastName = nameParts.slice(1).join(" ") || "User";

      const insertedUserResult = await pool.query(
        `
        INSERT INTO users (first_name, last_name, email, password_hash, role, parent_email, student_id)
        VALUES ($1, $2, $3, 'TEMP_PASSWORD_NEEDS_RESET', $4, $5, $6)
        RETURNING id
        `,
        [firstName, lastName, studentEmail, "student", parentEmail, studentId]
      );

      userId = insertedUserResult.rows[0].id;
      createdStudents += 1;
    }

    const enrollmentCheckResult = await pool.query(
      `
      SELECT id
      FROM class_enrollments
      WHERE class_id = $1
        AND student_user_id = $2
      LIMIT 1
      `,
      [classId, userId]
    );

    if (enrollmentCheckResult.rows.length === 0) {
      await pool.query(
        `
        INSERT INTO class_enrollments (class_id, student_user_id)
        VALUES ($1, $2)
        `,
        [classId, userId]
      );

      enrolledStudents += 1;
    }
  }

  return {
    success: true,
    classId,
    className,
    createdStudents,
    updatedStudentRoles,
    enrolledStudents,
  };
}

async function getAssignmentsForClass(classId) {
  const result = await pool.query(
    `
    SELECT
      a.id,
      a.class_id,
      a.title,
      a.description,
      a.due_date,
      a.subcategory_id,
      a.is_published
    FROM assignments a
    WHERE a.class_id = $1
    ORDER BY a.due_date ASC NULLS LAST, a.id ASC
    `,
    [classId]
  );

  return result.rows.map((assignment) => ({
    ...assignment,
    calculated_weight: null,
  }));
}

async function getOrCreateMainCompetency(name, description) {
  const existingResult = await pool.query(
    `
    SELECT id
    FROM main_competencies
    WHERE name = $1
    LIMIT 1
    `,
    [name]
  );

  if (existingResult.rows.length > 0) {
    return existingResult.rows[0].id;
  }

  const insertedResult = await pool.query(
    `
    INSERT INTO main_competencies (name, description)
    VALUES ($1, $2)
    RETURNING id
    `,
    [name, description]
  );

  return insertedResult.rows[0].id;
}

async function getOrCreateCompetency(mainCompetencyId, name, description) {
  const existingResult = await pool.query(
    `
    SELECT id
    FROM competencies
    WHERE main_competency_id = $1
      AND name = $2
    LIMIT 1
    `,
    [mainCompetencyId, name]
  );

  if (existingResult.rows.length > 0) {
    return existingResult.rows[0].id;
  }

  const insertedResult = await pool.query(
    `
    INSERT INTO competencies (main_competency_id, name, description)
    VALUES ($1, $2, $3)
    RETURNING id
    `,
    [mainCompetencyId, name, description]
  );

  return insertedResult.rows[0].id;
}

async function getOrCreateFacet(competencyId, name, description) {
  const existingResult = await pool.query(
    `
    SELECT id
    FROM sub_competency_facets
    WHERE competency_id = $1
      AND name = $2
    LIMIT 1
    `,
    [competencyId, name]
  );

  if (existingResult.rows.length > 0) {
    return existingResult.rows[0].id;
  }

  const insertedResult = await pool.query(
    `
    INSERT INTO sub_competency_facets (competency_id, name, description)
    VALUES ($1, $2, $3)
    RETURNING id
    `,
    [competencyId, name, description]
  );

  return insertedResult.rows[0].id;
}

async function ensureEnglishStudiesRubricFramework() {
  await ensureRubricFrameworkTables();

  const comprehendId = await getOrCreateMainCompetency(
    "Comprehend and Connect",
    "Analyze, interpret, and critique texts."
  );

  const createId = await getOrCreateMainCompetency(
    "Create and Communicate",
    "Write, speak, and communicate for varied purposes."
  );

  const contextId = await getOrCreateMainCompetency(
    "Contextual Knowledge",
    "Understand genre, form, literary elements, perspectives, and context."
  );

  const analyzeTextsId = await getOrCreateCompetency(
    comprehendId,
    "Analyze and Interpret Texts",
    "Students analyze structure, meaning, evidence, and interpretation."
  );

  const evidenceId = await getOrCreateCompetency(
    comprehendId,
    "Use Evidence",
    "Students use details, quotations, and examples to support interpretation."
  );

  const writingProcessId = await getOrCreateCompetency(
    createId,
    "Apply Writing Processes",
    "Students plan, draft, revise, edit, and publish writing."
  );

  const communicationId = await getOrCreateCompetency(
    createId,
    "Communicate for Purpose",
    "Students communicate clearly for audience, purpose, and form."
  );

  const genreId = await getOrCreateCompetency(
    contextId,
    "Understand Genre and Form",
    "Students understand forms, genres, literary devices, and conventions."
  );

  const perspectivesId = await getOrCreateCompetency(
    contextId,
    "Explore Perspective and Context",
    "Students connect texts to perspectives, culture, and reconciliation."
  );

  return {
    poeticStructureFacetId: await getOrCreateFacet(
      analyzeTextsId,
      "Analyze Text Structure",
      "Recognize how poetic structure shapes meaning."
    ),
    interpretationFacetId: await getOrCreateFacet(
      analyzeTextsId,
      "Interpret Theme and Meaning",
      "Develop thoughtful interpretation of theme and meaning."
    ),
    evidenceFacetId: await getOrCreateFacet(
      evidenceId,
      "Use Textual Evidence",
      "Use relevant and accurate evidence from the poem."
    ),
    writingProcessFacetId: await getOrCreateFacet(
      writingProcessId,
      "Apply Writing Process",
      "Organize, revise, and polish written response."
    ),
    clarityFacetId: await getOrCreateFacet(
      communicationId,
      "Communicate Clearly",
      "Communicate ideas clearly using appropriate academic language."
    ),
    genreFacetId: await getOrCreateFacet(
      genreId,
      "Understand Poetic Devices",
      "Explain literary and poetic devices accurately."
    ),
    contextFacetId: await getOrCreateFacet(
      perspectivesId,
      "Connect Perspective and Context",
      "Connect text to perspective, context, or reconciliation where appropriate."
    ),
  };
}

async function getOrCreateDemoTeacherId() {
  const teacherResult = await pool.query(
    `
    SELECT id
    FROM users
    WHERE LOWER(COALESCE(role, '')) = 'teacher'
    ORDER BY id ASC
    LIMIT 1
    `
  );

  if (teacherResult.rows.length > 0) {
    return teacherResult.rows[0].id;
  }

  const insertedTeacherResult = await pool.query(
    `
    INSERT INTO users (first_name, last_name, email, role)
    VALUES ($1, $2, $3, $4)
    RETURNING id
    `,
    ["Demo", "Teacher", "demo.teacher@school.ca", "teacher"]
  );

  return insertedTeacherResult.rows[0].id;
}

async function ensureDemoStudentsForClass(classId) {
  await ensureStudentInfoColumns();

  const existingStudentsResult = await pool.query(
    `
    SELECT
      ce.student_user_id,
      CONCAT(u.first_name, ' ', u.last_name) AS name,
      u.email
    FROM class_enrollments ce
    JOIN users u
      ON u.id = ce.student_user_id
    WHERE ce.class_id = $1
    ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
    `,
    [classId]
  );

  if (existingStudentsResult.rows.length > 0) {
    return existingStudentsResult.rows;
  }

  const demoStudents = [
    {
      name: "Jordan Lee",
      email: `jordan.lee.class${classId}@school.ca`,
      parentEmail: "parent1@email.com",
      studentId: `S${classId}001`,
    },
    {
      name: "Avery Smith",
      email: `avery.smith.class${classId}@school.ca`,
      parentEmail: "parent2@email.com",
      studentId: `S${classId}002`,
    },
    {
      name: "Morgan Chen",
      email: `morgan.chen.class${classId}@school.ca`,
      parentEmail: "parent3@email.com",
      studentId: `S${classId}003`,
    },
  ];

  for (const student of demoStudents) {
    const userResult = await pool.query(
      `
      INSERT INTO users (first_name, last_name, email, role, parent_email, student_id)
      VALUES ($1, $2, $3, 'student', $4, $5)
      ON CONFLICT (email) DO UPDATE
      SET first_name = EXCLUDED.first_name,
          last_name = EXCLUDED.last_name,
          role = 'student',
          parent_email = EXCLUDED.parent_email,
          student_id = EXCLUDED.student_id
      RETURNING id
      `,
      [
        student.name.split(/\s+/).filter(Boolean)[0] || "Student",
        student.name.split(/\s+/).filter(Boolean).slice(1).join(" ") || "User",
        student.email,
        student.parentEmail,
        student.studentId,
      ]
    );

    const userId = userResult.rows[0].id;

    await pool.query(
      `
      INSERT INTO class_enrollments (class_id, student_user_id)
      SELECT $1, $2
      WHERE NOT EXISTS (
        SELECT 1
        FROM class_enrollments
        WHERE class_id = $1
          AND student_user_id = $2
      )
      `,
      [classId, userId]
    );
  }

  const refreshedStudentsResult = await pool.query(
    `
    SELECT
      ce.student_user_id,
      CONCAT(u.first_name, ' ', u.last_name) AS name,
      u.email
    FROM class_enrollments ce
    JOIN users u
      ON u.id = ce.student_user_id
    WHERE ce.class_id = $1
    ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
    `,
    [classId]
  );

  return refreshedStudentsResult.rows;
}

async function seedRubricDemoForClass(classId) {
  await ensureRubricFrameworkTables();
  await ensureStudentInfoColumns();

  const classResult = await pool.query(
    `
    SELECT id, title, teacher_id
    FROM courses
    WHERE id = $1
    LIMIT 1
    `,
    [classId]
  );

  if (classResult.rows.length === 0) {
    throw new Error("Class not found");
  }

  const course = classResult.rows[0];
  const teacherId = course.teacher_id || (await getOrCreateDemoTeacherId());
  const framework = await ensureEnglishStudiesRubricFramework();
  const students = await ensureDemoStudentsForClass(classId);

  let assignmentResult = await pool.query(
    `
    SELECT id
    FROM assignments
    WHERE class_id = $1
      AND title = $2
    LIMIT 1
    `,
    [classId, "Poetry Analysis Rubric Evidence"]
  );

  let assignmentId;

  if (assignmentResult.rows.length > 0) {
    assignmentId = assignmentResult.rows[0].id;
  } else {
    const insertedAssignmentResult = await pool.query(
      `
      INSERT INTO assignments (
        class_id,
        teacher_id,
        title,
        description,
        available_from,
        due_date,
        subcategory_id,
        is_published
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id
      `,
      [
        classId,
        teacherId,
        "Poetry Analysis Rubric Evidence",
        "Demo poetry analysis assignment scored through the standard 6-point competency rubric.",
        "2026-10-15",
        null,
        true,
      ]
    );

    assignmentId = insertedAssignmentResult.rows[0].id;
  }

  let rubricResult = await pool.query(
    `
    SELECT id
    FROM assignment_rubrics
    WHERE assignment_id = $1
      AND title = $2
    LIMIT 1
    `,
    [assignmentId, "Standard 6-Point Literary Analysis Rubric"]
  );

  let rubricId;

  if (rubricResult.rows.length > 0) {
    rubricId = rubricResult.rows[0].id;
  } else {
    const insertedRubricResult = await pool.query(
      `
      INSERT INTO assignment_rubrics (assignment_id, title)
      VALUES ($1, $2)
      RETURNING id
      `,
      [assignmentId, "Standard 6-Point Literary Analysis Rubric"]
    );

    rubricId = insertedRubricResult.rows[0].id;
  }

  const criteria = [
    {
      facetId: framework.poeticStructureFacetId,
      text: "Analyzes how poetic structure shapes meaning.",
      sortOrder: 1,
    },
    {
      facetId: framework.interpretationFacetId,
      text: "Interprets theme and meaning with insight.",
      sortOrder: 2,
    },
    {
      facetId: framework.evidenceFacetId,
      text: "Uses relevant textual evidence to support interpretation.",
      sortOrder: 3,
    },
    {
      facetId: framework.genreFacetId,
      text: "Explains poetic devices accurately.",
      sortOrder: 4,
    },
    {
      facetId: framework.writingProcessFacetId,
      text: "Organizes and revises written response effectively.",
      sortOrder: 5,
    },
    {
      facetId: framework.clarityFacetId,
      text: "Communicates ideas clearly for academic purpose.",
      sortOrder: 6,
    },
    {
      facetId: framework.contextFacetId,
      text: "Connects the poem to perspective or context.",
      sortOrder: 7,
    },
  ];

  const criterionIds = [];

  for (const criterion of criteria) {
    const existingCriterionResult = await pool.query(
      `
      SELECT id
      FROM rubric_criteria
      WHERE rubric_id = $1
        AND criterion_text = $2
      LIMIT 1
      `,
      [rubricId, criterion.text]
    );

    let criterionId;

    if (existingCriterionResult.rows.length > 0) {
      criterionId = existingCriterionResult.rows[0].id;

      await pool.query(
        `
        UPDATE rubric_criteria
        SET facet_id = $1,
            sort_order = $2
        WHERE id = $3
        `,
        [criterion.facetId, criterion.sortOrder, criterionId]
      );
    } else {
      const insertedCriterionResult = await pool.query(
        `
        INSERT INTO rubric_criteria (
          rubric_id,
          facet_id,
          criterion_text,
          sort_order
        )
        VALUES ($1, $2, $3, $4)
        RETURNING id
        `,
        [rubricId, criterion.facetId, criterion.text, criterion.sortOrder]
      );

      criterionId = insertedCriterionResult.rows[0].id;
    }

    criterionIds.push(criterionId);
  }

  const scorePattern = [6, 5, 5.5, 4.5, 4, 3.5, 3];

  for (const student of students) {
    for (let index = 0; index < criterionIds.length; index += 1) {
      const criterionId = criterionIds[index];
      const score = scorePattern[(index + Number(student.student_user_id || 0)) % scorePattern.length];

      await pool.query(
        `
        INSERT INTO rubric_scores (
          rubric_criterion_id,
          student_user_id,
          score,
          evidence_note,
          updated_at
        )
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (rubric_criterion_id, student_user_id)
        DO UPDATE
        SET score = EXCLUDED.score,
            evidence_note = EXCLUDED.evidence_note,
            updated_at = NOW()
        `,
        [
          criterionId,
          student.student_user_id,
          score,
          "Seeded demo evidence for standard 6-point rubric-to-percent gradebook pipeline.",
        ]
      );
    }
  }

  return {
    success: true,
    classId,
    className: course.title,
    assignmentId,
    rubricId,
    criteriaCount: criterionIds.length,
    studentCount: students.length,
    rubricScale: "6-point",
  };
}

async function buildRubricGradebookStudents(classId, contentClassId = classId) {
  const studentsResult = await pool.query(
    `
    SELECT
      ce.student_user_id,
      CONCAT(u.first_name, ' ', u.last_name) AS student_name,
      u.email AS student_email,
      u.student_id,
      u.parent_email
    FROM class_enrollments ce
    JOIN users u
      ON ce.student_user_id = u.id
    WHERE ce.class_id = $1
    ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
    `,
    [classId]
  );

  const rubricScoresResult = await pool.query(
    `
    SELECT
      rs.student_user_id,
      rs.score,
      rs.evidence_note,
      rc.id AS rubric_criterion_id,
      rc.criterion_text,
      scf.id AS facet_id,
      scf.name AS facet_name,
      comp.id AS competency_id,
      comp.name AS competency_name,
      mc.id AS main_competency_id,
      mc.name AS main_competency_name
    FROM rubric_scores rs
    JOIN rubric_criteria rc
      ON rc.id = rs.rubric_criterion_id
    LEFT JOIN sub_competency_facets scf
      ON scf.id = rc.facet_id
    LEFT JOIN competencies comp
      ON comp.id = scf.competency_id
    LEFT JOIN main_competencies mc
      ON mc.id = comp.main_competency_id
    JOIN assignment_rubrics ar
      ON ar.id = rc.rubric_id
    JOIN assignments a
      ON a.id = ar.assignment_id
    WHERE a.class_id = $1 AND (a.cohort_id IS NULL OR a.cohort_id = $2)
    `,
    [contentClassId, classId]
  );

  const rubricScoresByStudent = new Map();

  for (const row of rubricScoresResult.rows) {
    const key = String(row.student_user_id);

    if (!rubricScoresByStudent.has(key)) {
      rubricScoresByStudent.set(key, []);
    }

    rubricScoresByStudent.get(key).push(row);
  }

  return studentsResult.rows.map((student) => {
    const studentScores = rubricScoresByStudent.get(String(student.student_user_id)) || [];
    const scoresByMainCompetency = new Map();

    for (const scoreRow of studentScores) {
      const mainName = scoreRow.main_competency_name || "Unmapped Evidence";

      if (!scoresByMainCompetency.has(mainName)) {
        scoresByMainCompetency.set(mainName, []);
      }

      scoresByMainCompetency.get(mainName).push(Number(scoreRow.score));
    }

    const competency_profile = {};

    for (const [mainName, scoreValues] of scoresByMainCompetency.entries()) {
      const avgScore = average(scoreValues);
      const percent = rubricScoreToPercent(avgScore);

      competency_profile[mainName] = {
        average_score: avgScore === null ? null : Number(avgScore.toFixed(2)),
        percent: percent === null ? null : Number(percent.toFixed(1)),
      };
    }

    const competencyPercents = Object.values(competency_profile)
      .map((entry) => entry.percent)
      .filter((value) => value !== null && value !== undefined);

    const finalPercentAverage = average(competencyPercents);
    const finalPercent =
      finalPercentAverage === null ? 0 : Math.round(finalPercentAverage);

    return {
      student_user_id: student.student_user_id,
      student_name: student.student_name,
      student_email: student.student_email,
      student_id: student.student_id,
      parent_email: student.parent_email,
      average: finalPercent,
      weighted_total: finalPercent,
      final_percent: finalPercent,
      competency_profile,
      scores: {},
    };
  });
}


let learningPathItemTablesReady;
async function ensureLearningPathItemTables() {
  if (learningPathItemTablesReady) return learningPathItemTablesReady;
  learningPathItemTablesReady = (async () => {
  const existing = await pool.query(`
    SELECT
      to_regclass('public.learning_paths') IS NOT NULL AS has_paths,
      to_regclass('public.learning_path_items') IS NOT NULL AS has_items,
      (SELECT COUNT(*) = 2 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'learning_paths'
         AND column_name IN ('is_published', 'grading_category_id')) AS has_columns
  `);
  if (existing.rows[0]?.has_paths && existing.rows[0]?.has_items && existing.rows[0]?.has_columns) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS learning_paths (
      id SERIAL PRIMARY KEY,
      course_id INTEGER REFERENCES courses(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'Learning Path',
      description TEXT DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS learning_path_items (
      id SERIAL PRIMARY KEY,
      learning_path_id INTEGER REFERENCES learning_paths(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL DEFAULT 'lesson',
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      resource_url TEXT DEFAULT '',
      assignment_id INTEGER REFERENCES assignments(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_required BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE learning_paths
    ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT false
  `);

  await pool.query(`
    ALTER TABLE learning_paths
    ADD COLUMN IF NOT EXISTS grading_category_id INTEGER REFERENCES course_categories(id) ON DELETE CASCADE
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS learning_paths_grading_category_unique
    ON learning_paths (grading_category_id)
  `);
  })().catch((error) => {
    learningPathItemTablesReady = undefined;
    throw error;
  });
  return learningPathItemTablesReady;
}


async function ensureCourseStructureTemplateTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS course_structure_templates (
      id SERIAL PRIMARY KEY,
      template_name TEXT NOT NULL,
      template_description TEXT DEFAULT '',
      source_course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
      created_by_teacher_email TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS course_structure_template_categories (
      id SERIAL PRIMARY KEY,
      template_id INTEGER REFERENCES course_structure_templates(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      weight_percent NUMERIC NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 1
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS course_structure_template_subcategories (
      id SERIAL PRIMARY KEY,
      template_category_id INTEGER REFERENCES course_structure_template_categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      weight_percent_of_parent NUMERIC NOT NULL DEFAULT 0,
      level_number INTEGER,
      sort_order INTEGER NOT NULL DEFAULT 1
    )
  `);
}


let assignmentRuntimeColumnsReady;
async function ensureAssignmentRuntimeColumns() {
  await assignmentAttempts.ensure();
  if (!assignmentRuntimeColumnsReady) {
    assignmentRuntimeColumnsReady = (async () => {
      const result = await pool.query(`
        SELECT COUNT(*) = 8 AS ready
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'assignments'
          AND column_name IN (
            'scoring_method', 'single_score_know_percent', 'single_score_do_percent',
            'single_score_understand_percent', 'source_type', 'available_from',
            'submission_required', 'points_possible'
          )
      `);
      if (result.rows[0]?.ready) return;
      await pool.query(`
        ALTER TABLE assignments
        ADD COLUMN IF NOT EXISTS scoring_method TEXT DEFAULT 'rubric',
        ADD COLUMN IF NOT EXISTS single_score_know_percent NUMERIC DEFAULT 25,
        ADD COLUMN IF NOT EXISTS single_score_do_percent NUMERIC DEFAULT 50,
        ADD COLUMN IF NOT EXISTS single_score_understand_percent NUMERIC DEFAULT 25,
        ADD COLUMN IF NOT EXISTS source_type TEXT DEFAULT 'assignment',
        ADD COLUMN IF NOT EXISTS available_from TIMESTAMP,
        ADD COLUMN IF NOT EXISTS submission_required BOOLEAN NOT NULL DEFAULT TRUE,
        ADD COLUMN IF NOT EXISTS points_possible NUMERIC NOT NULL DEFAULT 100
      `);
    })().catch((error) => {
      assignmentRuntimeColumnsReady = undefined;
      throw error;
    });
  }
  return assignmentRuntimeColumnsReady;
}

let assignmentSectionTablesReady;
async function ensureAssignmentSectionTables() {
  if (!assignmentSectionTablesReady) {
    assignmentSectionTablesReady = (async () => {
      await ensureAssignmentRuntimeColumns();
      await ensureAssignmentTimeZones(pool);
      const ready = await pool.query(`
        SELECT
          to_regclass('public.assignment_sections') IS NOT NULL AS has_sections,
          to_regclass('public.student_section_scores') IS NOT NULL AS has_scores,
          EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'student_section_scores'
              AND column_name = 'student_user_id'
          ) AS has_student_user_id
      `);
      const schema = ready.rows[0] || {};
      if (schema.has_sections && schema.has_scores && schema.has_student_user_id) return;

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(`
          CREATE TABLE IF NOT EXISTS assignment_sections (
            id SERIAL PRIMARY KEY,
            assignment_id INTEGER REFERENCES assignments(id) ON DELETE CASCADE,
            section_name TEXT NOT NULL,
            competency_bucket TEXT NOT NULL,
            max_points NUMERIC NOT NULL DEFAULT 0,
            section_weight NUMERIC NOT NULL DEFAULT 1,
            sort_order INTEGER NOT NULL DEFAULT 1,
            created_at TIMESTAMP DEFAULT NOW()
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS student_section_scores (
            id SERIAL PRIMARY KEY,
            student_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            assignment_section_id INTEGER REFERENCES assignment_sections(id) ON DELETE CASCADE,
            earned_points NUMERIC,
            converted_competency_level NUMERIC,
            updated_at TIMESTAMP DEFAULT NOW(),
            UNIQUE (student_user_id, assignment_section_id)
          )
        `);
        await client.query(`ALTER TABLE student_section_scores ADD COLUMN IF NOT EXISTS student_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE`);
        await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS student_section_scores_student_section_unique ON student_section_scores (student_user_id, assignment_section_id)`);
        await client.query(`
          DO $$ BEGIN
            IF EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'student_section_scores'
                AND column_name = 'student_email'
            ) THEN
              ALTER TABLE student_section_scores ALTER COLUMN student_email DROP NOT NULL;
            END IF;
          END $$
        `);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    })().catch((error) => {
      assignmentSectionTablesReady = undefined;
      throw error;
    });
  }
  return assignmentSectionTablesReady;
}

async function ensureAssignmentResourceTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS assignment_resources (
      id SERIAL PRIMARY KEY,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      resource_type TEXT NOT NULL,
      title TEXT NOT NULL,
      resource_url TEXT NOT NULL,
      original_name TEXT DEFAULT '',
      stored_name TEXT DEFAULT '',
      file_path TEXT DEFAULT '',
      mime_type TEXT DEFAULT '',
      size_bytes INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS assignment_resources_assignment_id_idx
    ON assignment_resources (assignment_id)
  `);
}

function rawPercentToCompetencyLevel(earnedPoints, maxPoints) {
  const earned = Number(earnedPoints);
  const max = Number(maxPoints);

  if (!Number.isFinite(earned) || !Number.isFinite(max) || max <= 0) {
    return null;
  }

  const percent = (earned / max) * 100;

  if (percent >= 92) return 6;
  if (percent >= 80) return 5;
  if (percent >= 67) return 4;
  if (percent >= 50) return 3;
  if (percent >= 35) return 2;
  return 1;
}

function averageSectionLevels(sectionRows, bucketName) {
  const matchingRows = sectionRows.filter(
    (row) => String(row.competency_bucket || "").toUpperCase() === bucketName
  );

  const scoredRows = matchingRows.filter((row) =>
    Number.isFinite(Number(row.converted_competency_level))
  );

  if (scoredRows.length === 0) {
    return null;
  }

  const totalWeight = scoredRows.reduce(
    (sum, row) => sum + Number(row.section_weight || 1),
    0
  );

  if (totalWeight <= 0) {
    return null;
  }

  const weightedTotal = scoredRows.reduce(
    (sum, row) =>
      sum +
      Number(row.converted_competency_level) * Number(row.section_weight || 1),
    0
  );

  return Number((weightedTotal / totalWeight).toFixed(2));
}

async function syncSectionScoresToSubmission(assignmentId, studentUserId, queryable = pool) {
  const studentResult = await queryable.query(
    `
    SELECT id, CONCAT(first_name, ' ', last_name) AS name, email
    FROM users
    WHERE id = $1
    LIMIT 1
    `,
    [studentUserId]
  );

  if (studentResult.rows.length === 0) {
    throw new Error("Student not found");
  }

  const student = studentResult.rows[0];
  const studentEmail = String(student.email || "").trim().toLowerCase();

  const assignmentResult = await queryable.query(
    `
    SELECT id, teacher_id, class_id, title
    FROM assignments
    WHERE id = $1
    LIMIT 1
    `,
    [assignmentId]
  );

  if (assignmentResult.rows.length === 0) {
    throw new Error("Assignment not found");
  }

  const teacherId = assignmentResult.rows[0].teacher_id
    ? Number(assignmentResult.rows[0].teacher_id)
    : null;

  const courseId = assignmentResult.rows[0].class_id
    ? Number(assignmentResult.rows[0].class_id)
    : null;

  const assignmentTitle = String(assignmentResult.rows[0].title || "").trim() || "Untitled Assignment";

  if (!teacherId) {
    throw new Error("Assignment teacher_id is required before syncing raw marks");
  }

  if (!courseId) {
    throw new Error("Assignment class_id is required before syncing raw marks");
  }

  const sectionScoresResult = await queryable.query(
    `
    SELECT
      aps.id AS assignment_section_id,
      aps.competency_bucket,
      aps.section_weight,
      sss.earned_points,
      sss.converted_competency_level
    FROM assignment_sections aps
    LEFT JOIN student_section_scores sss
      ON sss.assignment_section_id = aps.id
      AND sss.student_user_id = $2
    WHERE aps.assignment_id = $1
    ORDER BY aps.sort_order ASC, aps.id ASC
    `,
    [assignmentId, studentUserId]
  );

  const doScore = averageSectionLevels(sectionScoresResult.rows, "DO");
  const knowScore = averageSectionLevels(sectionScoresResult.rows, "KNOW");
  const understandScore = averageSectionLevels(sectionScoresResult.rows, "UNDERSTAND");

  const rubricSelection = {
    DO: doScore,
    KNOW: knowScore,
    UNDERSTAND: understandScore,
  };

  const weightedScore =
    Number(doScore || 0) * 0.5 +
    Number(knowScore || 0) * 0.25 +
    Number(understandScore || 0) * 0.25;

  const percentScore = Number(((weightedScore / 6) * 100).toFixed(2));

  const existingResult = await queryable.query(
    `
    SELECT id
    FROM submissions
    WHERE assignment_id = $1
      AND LOWER(student_email) = $2
    LIMIT 1
    `,
    [assignmentId, studentEmail]
  );

  if (existingResult.rows.length > 0) {
    await queryable.query(
      `
      UPDATE submissions
      SET score = $1,
          grade = $2,
          feedback = $3,
          rubric_selection = $4
      WHERE id = $5
      `,
      [
        percentScore,
        `${percentScore}%`,
        "Raw section marks converted to KDU scores.",
        rubricSelection,
        existingResult.rows[0].id,
      ]
    );
  } else {
    await queryable.query(
      `
      INSERT INTO submissions (
        assignment_id,
        student_id,
        teacher_id,
        course_id,
        assignment_title,
        original_file_name,
        stored_file_name,
        file_path,
        student_name,
        student_email,
        content,
        score,
        grade,
        feedback,
        rubric_selection
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      `,
      [
        assignmentId,
        studentUserId,
        teacherId,
        courseId,
        assignmentTitle,
        "teacher-entered-raw-marks.txt",
        "teacher-entered-raw-marks.txt",
        "teacher-entered-raw-marks.txt",
        student.name || studentEmail,
        studentEmail,
        "Teacher-entered raw section marks.",
        percentScore,
        `${percentScore}%`,
        "Raw section marks converted to KDU scores.",
        rubricSelection,
      ]
    );
  }

  return {
    rubric_selection: rubricSelection,
    weighted_score: Number(weightedScore.toFixed(2)),
    percent_score: percentScore,
  };
}

/* ROOT */
app.get("/", (req, res) => {
  res.send("Super LMS backend running");
});


async function ensureLessonsTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS lessons (
      id SERIAL PRIMARY KEY,
      course_id INTEGER REFERENCES courses(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      content TEXT DEFAULT '',
      order_index INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS course_id INTEGER REFERENCES courses(id) ON DELETE CASCADE
  `);

  await pool.query(`
    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT 'Untitled Lesson'
  `);

  await pool.query(`
    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS content TEXT DEFAULT ''
  `);

  await pool.query(`
    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS order_index INTEGER DEFAULT 0
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS lesson_files (
      id SERIAL PRIMARY KEY,
      lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      stored_name TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT,
      file_size BIGINT,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE lesson_files
    ADD COLUMN IF NOT EXISTS file_data BYTEA
  `);

  await pool.query(`
    ALTER TABLE lesson_files
    ADD COLUMN IF NOT EXISTS file_path TEXT DEFAULT ''
  `);

  await pool.query(`
    ALTER TABLE lesson_files
    ALTER COLUMN file_path SET DEFAULT ''
  `);

  await pool.query(`ALTER TABLE lesson_files ADD COLUMN IF NOT EXISTS cohort_id INTEGER REFERENCES courses(id)`);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS lesson_files_lesson_id_idx
    ON lesson_files(lesson_id)
  `);

}

async function lessonUploadSection(req, lessonCourseId) {
  const selected = Number(req.body?.selected_class_id);
  if (!Number.isInteger(selected) || selected <= 0) throw Object.assign(new Error('Select a class or Master Class before uploading.'), {status:400});
  const result = await pool.query('SELECT id,master_course_id FROM courses WHERE id=$1', [selected]);
  const course = result.rows[0];
  const content = await resolveContentCourseId(lessonCourseId);
  if (!course || Number(course.master_course_id || course.id) !== Number(content)) throw Object.assign(new Error('The selected class does not belong to this module.'), {status:400});
  if (req.body?.upload_scope === 'master') {
    if (Number(course.id) !== Number(content)) throw Object.assign(new Error('Choose Master Class to share resources.'), {status:400});
    return null;
  }
  return Number(course.id);
}

async function ensureCourseResourcesTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS course_resources (
      id SERIAL PRIMARY KEY,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      stored_name TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      mime_type TEXT,
      file_size BIGINT,
      file_data BYTEA NOT NULL,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS course_resources_course_id_idx
    ON course_resources(course_id)
  `);
}

async function backfillLegacyCourseResources() {
  try {
    await pool.query(`
      INSERT INTO course_resources (
        course_id, stored_name, original_name, mime_type, file_size, file_data, created_by
      )
      SELECT
        COALESCE(c.master_course_id, c.id),
        'legacy-lesson-' || lf.id || '-' || lf.stored_name,
        lf.original_name,
        lf.mime_type,
        lf.file_size,
        lf.file_data,
        NULL
      FROM lesson_files lf
      JOIN lessons l ON l.id = lf.lesson_id
      JOIN courses c ON c.id = l.course_id
      WHERE lf.file_data IS NOT NULL
        AND OCTET_LENGTH(lf.file_data) > 0
        AND NOT EXISTS (
          SELECT 1
          FROM course_resources cr
          WHERE cr.course_id = COALESCE(c.master_course_id, c.id)
            AND LOWER(cr.original_name) = LOWER(lf.original_name)
            AND cr.file_size = lf.file_size
        )
      ON CONFLICT (stored_name) DO NOTHING
    `);

    const legacyAssignments = await pool.query(`
      SELECT ar.id, ar.original_name, ar.title, ar.mime_type, ar.file_path,
             ar.resource_url, a.class_id, a.teacher_id
      FROM assignment_resources ar
      JOIN assignments a ON a.id = ar.assignment_id
      WHERE ar.resource_type = 'file'
        AND COALESCE(ar.resource_url, '') NOT LIKE '/course-resources/%'
    `);

    for (const resource of legacyAssignments.rows) {
      const storedName = path.basename(String(resource.resource_url || resource.file_path || ""));
      const candidates = [
        String(resource.file_path || ""),
        storedName ? path.join(uploadDir, storedName) : "",
      ].filter(Boolean);
      const legacyPath = candidates.find((candidate) => fs.existsSync(candidate));
      if (!legacyPath) continue;

      const fileData = fs.readFileSync(legacyPath);
      if (!fileData.length) continue;
      const courseId = await resolveContentCourseId(resource.class_id);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const saved = await saveCourseResource(client, {
          courseId,
          originalName: resource.original_name || resource.title || storedName,
          mimeType: resource.mime_type || "application/octet-stream",
          fileData,
          createdBy: resource.teacher_id,
        });
        await client.query(
          `UPDATE assignment_resources
           SET resource_url = $1, stored_name = $2, file_path = ''
           WHERE id = $3`,
          [saved.file_path, saved.stored_name, resource.id]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error(`Failed to restore legacy assignment resource ${resource.id}:`, error);
      } finally {
        client.release();
      }
    }
  } catch (error) {
    console.error("Legacy course repository backfill failed:", error);
  }
}

let courseModulesReadyPromise = null;

async function ensureCourseModuleTables() {
  if (!courseModulesReadyPromise) {
    courseModulesReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS lms_course_modules (
          id SERIAL PRIMARY KEY,
          course_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 1,
          is_published BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS lms_course_module_items (
          id SERIAL PRIMARY KEY,
          module_id INTEGER NOT NULL REFERENCES lms_course_modules(id) ON DELETE CASCADE,
          item_type TEXT NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          lesson_id INTEGER,
          assignment_id INTEGER,
          course_resource_id INTEGER,
          sort_order INTEGER NOT NULL DEFAULT 1,
          is_published BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);
      await pool.query(`CREATE INDEX IF NOT EXISTS lms_course_modules_course_order_idx ON lms_course_modules(course_id, sort_order, id)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS lms_course_module_items_module_order_idx ON lms_course_module_items(module_id, sort_order, id)`);
    })().catch((error) => {
      courseModulesReadyPromise = null;
      throw error;
    });
  }
  return courseModulesReadyPromise;
}

async function loadCourseModules(requestedCourseId, includeDrafts = false) {
  await ensureCourseModuleTables();
  const courseId = await resolveContentCourseId(Number(requestedCourseId || 0));
  if (!courseId) return [];
  const result = await pool.query(
    `SELECT m.*,
      COALESCE(JSON_AGG(JSON_BUILD_OBJECT(
        'id', i.id, 'module_id', i.module_id, 'item_type', i.item_type,
        'title', i.title, 'description', i.description, 'sort_order', i.sort_order,
        'is_published', i.is_published, 'lesson_id', i.lesson_id,
        'lesson_title', l.title, 'lesson_content', l.content,
        'lesson_files', COALESCE((SELECT JSON_AGG(JSON_BUILD_OBJECT(
          'id', lf.id, 'original_name', lf.original_name,
          'file_path', '/lesson-resources/' || lf.stored_name
        ) ORDER BY lf.id) FROM lesson_files lf WHERE lf.lesson_id = l.id), '[]'::json),
        'assignment_id', i.assignment_id, 'assignment_title', a.title,
        'assignment_description', a.description, 'assignment_due_date', a.due_date,
        'course_resource_id', i.course_resource_id, 'resource_name', cr.original_name,
        'resource_path', CASE WHEN cr.id IS NULL THEN NULL ELSE '/course-resources/' || cr.stored_name END
      ) ORDER BY i.sort_order, i.id) FILTER (WHERE i.id IS NOT NULL), '[]'::json) AS items
     FROM lms_course_modules m
     LEFT JOIN lms_course_module_items i ON i.module_id = m.id AND ($2::boolean OR i.is_published = TRUE)
     LEFT JOIN lessons l ON l.id = i.lesson_id
     LEFT JOIN assignments a ON a.id = i.assignment_id
     LEFT JOIN course_resources cr ON cr.id = i.course_resource_id
     WHERE m.course_id = $1 AND ($2::boolean OR m.is_published = TRUE)
     GROUP BY m.id ORDER BY m.sort_order, m.id`,
    [courseId, includeDrafts]
  );
  return result.rows;
}

async function authorizeCourseModuleAccess(req, requestedCourseId) {
  const requestedId = Number(requestedCourseId || 0);
  const contentCourseId = await resolveContentCourseId(requestedId);
  if (!requestedId || !contentCourseId) return { allowed: false, status: 404, courseId: 0 };

  const role = String(req.user?.role || '').toLowerCase();
  if (role === 'admin') return { allowed: true, status: 200, courseId: contentCourseId };

  if (role === 'teacher') {
    const result = await pool.query(
      `SELECT 1
       FROM courses c
       LEFT JOIN course_teachers ct ON ct.course_id = c.id
       WHERE (c.id = $1 OR COALESCE(c.master_course_id, c.id) = $2)
         AND (c.teacher_id = $3 OR ct.teacher_id = $3)
       LIMIT 1`,
      [requestedId, contentCourseId, Number(req.user?.id)]
    );
    return { allowed: result.rows.length > 0, status: 403, courseId: contentCourseId };
  }

  if (role === 'student') {
    const result = await pool.query(
      `SELECT 1
       FROM class_enrollments ce
       JOIN courses c ON c.id = ce.class_id
       WHERE ce.student_user_id = $1
         AND (c.id = $2 OR COALESCE(c.master_course_id, c.id) = $3)
         AND c.is_live = TRUE
       LIMIT 1`,
      [Number(req.user?.id), requestedId, contentCourseId]
    );
    return { allowed: result.rows.length > 0, status: 403, courseId: contentCourseId };
  }

  return { allowed: false, status: 403, courseId: contentCourseId };
}

async function authorizeModuleMutation(req, moduleId) {
  await ensureCourseModuleTables();
  const result = await pool.query('SELECT course_id FROM lms_course_modules WHERE id = $1 LIMIT 1', [Number(moduleId)]);
  if (!result.rows[0]) return { allowed: false, status: 404, courseId: 0 };
  return authorizeCourseModuleAccess(req, result.rows[0].course_id);
}

app.get('/api/courses/:courseId/modules', authenticateJWT, requireRole('admin', 'teacher', 'student', 'observer'), async (req, res) => {
  try {
    const access = await authorizeCourseModuleAccess(req, req.params.courseId);
    if (!access.allowed) return res.status(access.status).json({ error: access.status === 404 ? 'Course not found' : 'You do not have access to these course modules' });
    const includeDrafts = ['admin', 'teacher'].includes(String(req.user?.role || '').toLowerCase());
    return res.json(await loadCourseModules(access.courseId, includeDrafts));
  } catch (error) {
    console.error('GET course modules failed:', error);
    return res.status(503).json({ error: 'Modules are temporarily unavailable. Other LMS features are unaffected.' });
  }
});

app.post('/api/courses/:courseId/modules', authenticateJWT, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    await ensureCourseModuleTables();
    const access = await authorizeCourseModuleAccess(req, req.params.courseId);
    if (!access.allowed) return res.status(access.status).json({ error: access.status === 404 ? 'Course not found' : 'You are not assigned to this course' });
    const courseId = access.courseId;
    const title = String(req.body?.title || '').trim();
    if (!courseId || !title) return res.status(400).json({ error: 'Course and module title are required' });
    const order = await pool.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM lms_course_modules WHERE course_id = $1', [courseId]);
    const result = await pool.query(
      'INSERT INTO lms_course_modules (course_id, title, description, sort_order, is_published) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [courseId, title, String(req.body?.description || ''), order.rows[0].next_order, Boolean(req.body?.is_published)]
    );
    return res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('POST course module failed:', error);
    return res.status(503).json({ error: 'The module could not be created. Teacher access remains available.' });
  }
});

app.put('/api/modules/:moduleId', authenticateJWT, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const access = await authorizeModuleMutation(req, req.params.moduleId);
    if (!access.allowed) return res.status(access.status).json({ error: access.status === 404 ? 'Module not found' : 'You are not assigned to this course' });
    const result = await pool.query(
      `UPDATE lms_course_modules SET title = COALESCE($2, title), description = COALESCE($3, description),
       is_published = COALESCE($4, is_published), updated_at = NOW() WHERE id = $1 RETURNING *`,
      [Number(req.params.moduleId), req.body?.title ?? null, req.body?.description ?? null, typeof req.body?.is_published === 'boolean' ? req.body.is_published : null]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Module not found' });
    return res.json(result.rows[0]);
  } catch (error) { return res.status(503).json({ error: 'Failed to update module' }); }
});

app.delete('/api/modules/:moduleId', authenticateJWT, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const access = await authorizeModuleMutation(req, req.params.moduleId);
    if (!access.allowed) return res.status(access.status).json({ error: access.status === 404 ? 'Module not found' : 'You are not assigned to this course' });
    await pool.query('DELETE FROM lms_course_modules WHERE id = $1', [Number(req.params.moduleId)]);
    return res.json({ success: true });
  } catch (error) { return res.status(503).json({ error: 'Failed to delete module' }); }
});

app.post('/api/modules/:moduleId/items', authenticateJWT, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const access = await authorizeModuleMutation(req, req.params.moduleId);
    if (!access.allowed) return res.status(access.status).json({ error: access.status === 404 ? 'Module not found' : 'You are not assigned to this course' });
    const type = String(req.body?.item_type || '').trim().toLowerCase();
    if (!['heading', 'instruction', 'lesson', 'assignment', 'resource'].includes(type)) return res.status(400).json({ error: 'Choose a valid module item type' });
    const order = await pool.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM lms_course_module_items WHERE module_id = $1', [Number(req.params.moduleId)]);
    const result = await pool.query(
      `INSERT INTO lms_course_module_items
       (module_id,item_type,title,description,lesson_id,assignment_id,course_resource_id,sort_order,is_published)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [Number(req.params.moduleId), type, String(req.body?.title || ''), String(req.body?.description || ''), req.body?.lesson_id || null, req.body?.assignment_id || null, req.body?.course_resource_id || null, order.rows[0].next_order, req.body?.is_published !== false]
    );
    return res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('POST module item failed:', error);
    return res.status(503).json({ error: 'Failed to add module item' });
  }
});

app.put('/api/modules/:moduleId/items/reorder', authenticateJWT, requireRole('admin', 'teacher'), async (req, res) => {
  let client = null;
  let transactionStarted = false;
  try {
    const access = await authorizeModuleMutation(req, req.params.moduleId);
    if (!access.allowed) return res.status(access.status).json({ error: access.status === 404 ? 'Module not found' : 'You are not assigned to this course' });
    const ids = Array.isArray(req.body?.item_ids) ? req.body.item_ids.map(Number).filter(Boolean) : [];
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    for (let index = 0; index < ids.length; index += 1) await client.query('UPDATE lms_course_module_items SET sort_order = $1, updated_at = NOW() WHERE id = $2 AND module_id = $3', [index + 1, ids[index], Number(req.params.moduleId)]);
    await client.query('COMMIT');
    return res.json({ success: true });
  } catch (error) { if (transactionStarted) await client.query('ROLLBACK'); return res.status(503).json({ error: 'Failed to reorder module items' }); }
  finally { if (client) client.release(); }
});

app.put('/api/courses/:courseId/modules/reorder', authenticateJWT, requireRole('admin', 'teacher'), async (req, res) => {
  let client = null;
  let transactionStarted = false;
  try {
    const access = await authorizeCourseModuleAccess(req, req.params.courseId);
    if (!access.allowed) return res.status(access.status).json({ error: access.status === 404 ? 'Course not found' : 'You are not assigned to this course' });
    const courseId = access.courseId;
    const ids = Array.isArray(req.body?.module_ids) ? req.body.module_ids.map(Number).filter(Boolean) : [];
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    for (let index = 0; index < ids.length; index += 1) await client.query('UPDATE lms_course_modules SET sort_order = $1, updated_at = NOW() WHERE id = $2 AND course_id = $3', [index + 1, ids[index], courseId]);
    await client.query('COMMIT');
    return res.json({ success: true });
  } catch (error) { if (transactionStarted) await client.query('ROLLBACK'); return res.status(503).json({ error: 'Failed to reorder modules' }); }
  finally { if (client) client.release(); }
});

app.delete('/api/module-items/:itemId', authenticateJWT, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    await ensureCourseModuleTables();
    const moduleResult = await pool.query('SELECT module_id FROM lms_course_module_items WHERE id = $1 LIMIT 1', [Number(req.params.itemId)]);
    if (!moduleResult.rows[0]) return res.status(404).json({ error: 'Module item not found' });
    const access = await authorizeModuleMutation(req, moduleResult.rows[0].module_id);
    if (!access.allowed) return res.status(access.status).json({ error: access.status === 404 ? 'Module not found' : 'You are not assigned to this course' });
    await pool.query('DELETE FROM lms_course_module_items WHERE id = $1', [Number(req.params.itemId)]);
    return res.json({ success: true });
  } catch (error) { return res.status(503).json({ error: 'Failed to remove module item' }); }
});

app.get("/course-resources/:storedName", async (req, res, next) => {
  try {
    const storedName = path.basename(String(req.params.storedName || ""));
    if (!storedName) return next();
    const result = await pool.query(
      `SELECT original_name, mime_type, file_data
       FROM course_resources WHERE stored_name = $1 LIMIT 1`,
      [storedName]
    );
    if (result.rows.length === 0) return next();
    const resource = result.rows[0];
    const safeName = String(resource.original_name || "class-resource").replace(/[\r\n"]/g, "_");
    const encodedName = encodeURIComponent(safeName).replace(/['()]/g, escape).replace(/\*/g, "%2A");
    const extension = path.extname(safeName).replace(/[^a-zA-Z0-9.]/g, "");
    const asciiName = `course-resource${extension}`;
    const fileData = Buffer.isBuffer(resource.file_data)
      ? resource.file_data
      : Buffer.from(resource.file_data || "");
    if (fileData.length === 0) return res.status(404).send("Course resource is empty");
    const isPdf =
      String(resource.mime_type || "").toLowerCase() === "application/pdf" ||
      String(safeName).toLowerCase().endsWith(".pdf");
    const disposition = isPdf && String(req.query.view || "") === "1" ? "inline" : "attachment";
    res.setHeader("Content-Type", isPdf ? "application/pdf" : resource.mime_type || "application/octet-stream");
    res.setHeader("Content-Disposition", `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`);
    res.setHeader("Content-Length", String(fileData.length));
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.end(fileData);
  } catch (err) {
    console.error("GET /course-resources/:storedName failed:", err);
    return res.status(500).send("Failed to load class resource");
  }
});

app.get(
  "/api/courses/:courseId/resources",
  authenticateJWT,
  requireRole("admin", "teacher", "student", "observer"),
  async (req, res) => {
    try {
      const requestedCourseId = Number(req.params.courseId || 0);
      if (!(await learnerCanAccessCourse(req, requestedCourseId))) {
        return res.status(403).json({ error: "This course section is not live yet" });
      }
      const courseId = await resolveContentCourseId(requestedCourseId);
      if (!courseId) return res.status(400).json({ error: "Valid courseId is required" });
      const result = await pool.query(
        `SELECT id, course_id, original_name, mime_type, file_size, created_at,
                '/course-resources/' || stored_name AS file_path
         FROM course_resources WHERE course_id = $1 OR course_id=$2 ORDER BY created_at DESC, id DESC`,
        [courseId, requestedCourseId]
      );
      return res.json({ course_id: courseId, resources: result.rows });
    } catch (err) {
      console.error("GET /api/courses/:courseId/resources failed:", err);
      return res.status(500).json({ error: "Failed to load class resources" });
    }
  }
);

app.post(
  "/api/courses/:courseId/resources",
  authenticateJWT,
  requireRole("admin", "teacher"),
  handleLessonResourceUpload,
  async (req, res) => {
    const files = Array.isArray(req.files) ? req.files.slice(0, 20) : [];
    let client;
    try {
      const courseId = await resolveContentCourseId(Number(req.params.courseId || 0));
      if (!courseId) return res.status(400).json({ error: "Valid courseId is required" });
      if (files.length === 0) return res.status(400).json({ error: "Choose at least one class resource" });
      client = await pool.connect();
      await client.query("BEGIN");
      const saved = [];
      for (const file of files) {
        saved.push(await saveCourseResource(client, {
          courseId, originalName: file.originalname, mimeType: file.mimetype,
          fileData: await fs.promises.readFile(file.path), createdBy: req.user?.id,
        }));
      }
      await client.query("COMMIT");
      return res.status(201).json({ success: true, resources: saved });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("POST /api/courses/:courseId/resources failed:", err);
      return res.status(500).json({ error: "Failed to save class resources" });
    } finally {
      if (client) client.release();
    }
  }
);

app.delete(
  "/api/courses/:courseId/resources/:resourceId",
  authenticateJWT,
  requireRole("admin", "teacher"),
  async (req, res) => {
    try {
      const courseId = await resolveContentCourseId(Number(req.params.courseId || 0));
      const resourceId = Number(req.params.resourceId || 0);
      const result = await pool.query(
        `DELETE FROM course_resources WHERE id = $1 AND course_id = $2 RETURNING id`,
        [resourceId, courseId]
      );
      if (result.rows.length === 0) return res.status(404).json({ error: "Class resource not found" });
      return res.json({ success: true });
    } catch (err) {
      console.error("DELETE /api/courses/:courseId/resources/:resourceId failed:", err);
      return res.status(500).json({ error: "Failed to remove class resource" });
    }
  }
);

/* LESSONS API */
app.get("/api/lessons", authenticateJWT, requireRole("admin", "teacher", "student", "observer"), async (req, res) => {
  try {
    const viewerRole = String(req.user?.role || "").toLowerCase();
    const learnerFilter = viewerRole === "student"
      ? `WHERE EXISTS (
           SELECT 1 FROM class_enrollments ce
           JOIN courses section_course ON section_course.id = ce.class_id
           WHERE ce.student_user_id = $1
             AND section_course.is_live = TRUE
             AND COALESCE(section_course.master_course_id, section_course.id) = l.course_id
         )`
      : viewerRole === "observer"
        ? `WHERE EXISTS (
             SELECT 1 FROM observer_student_links osl
             JOIN class_enrollments ce ON ce.student_user_id = osl.student_user_id
             JOIN courses section_course ON section_course.id = ce.class_id
             WHERE osl.observer_user_id = $1
               AND section_course.is_live = TRUE
               AND COALESCE(section_course.master_course_id, section_course.id) = l.course_id
           )`
        : "";
    const learnerParams = ["student", "observer"].includes(viewerRole) ? [Number(req.user.id)] : [];
    const result = await pool.query(`
      SELECT
        l.id,
        l.course_id,
        COALESCE(NULLIF(c.master_title, ''), c.title) AS course_title,
        l.title,
        l.content,
        l.order_index,
        l.created_at,
        l.updated_at,
        COALESCE(
          (
            SELECT JSON_AGG(
              JSON_BUILD_OBJECT(
                'id', lf.id, 'cohort_id', (to_jsonb(lf)->>'cohort_id')::integer,
                'original_name', lf.original_name,
                'mime_type', lf.mime_type,
                'file_size', lf.file_size,
                'file_path', '/lesson-resources/' || lf.stored_name,
                'created_at', lf.created_at
              )
              ORDER BY lf.id ASC
            )
            FROM lesson_files lf
            WHERE lf.lesson_id = l.id AND ((to_jsonb(lf)->>'cohort_id')::integer IS NULL OR ${viewerRole === 'student' ? "EXISTS (SELECT 1 FROM class_enrollments scope_ce WHERE scope_ce.student_user_id=$1 AND scope_ce.class_id=(to_jsonb(lf)->>'cohort_id')::integer)" : viewerRole === 'observer' ? "EXISTS (SELECT 1 FROM observer_student_links scope_os JOIN class_enrollments scope_ce ON scope_ce.student_user_id=scope_os.student_user_id WHERE scope_os.observer_user_id=$1 AND scope_ce.class_id=(to_jsonb(lf)->>'cohort_id')::integer)" : 'TRUE'})
          ),
          '[]'::json
        ) AS files
      FROM lessons l
      LEFT JOIN courses c
        ON c.id = l.course_id
      ${learnerFilter}
      ORDER BY c.title ASC NULLS LAST, l.order_index ASC, l.id ASC
    `, learnerParams);

    return res.json(result.rows);
  } catch (err) {
    console.error("GET /api/lessons failed:", err);
    return res.status(500).json({ error: "Failed to fetch lessons" });
  }
});

app.get("/lesson-resources/:storedName", async (req, res, next) => {
  try {
    const storedName = path.basename(String(req.params.storedName || ""));
    if (!storedName) return next();

    const result = await pool.query(
      `SELECT original_name, mime_type, file_data
       FROM lesson_files
       WHERE stored_name = $1
       ORDER BY id DESC
       LIMIT 1`,
      [storedName]
    );

    if (result.rows.length === 0) return next();
    const resource = result.rows[0];

    if (!resource.file_data) {
      const legacyPath = path.join(uploadDir, storedName);
      if (!fs.existsSync(legacyPath)) return res.status(404).send("Lesson resource not found");
      return res.download(legacyPath, resource.original_name || "lesson-resource");
    }

    const safeName = String(resource.original_name || "lesson-resource")
      .replace(/[\r\n"]/g, "_");
    const isPdf =
      String(resource.mime_type || "").toLowerCase() === "application/pdf" ||
      String(safeName).toLowerCase().endsWith(".pdf");
    const disposition = isPdf && String(req.query.view || "") === "1" ? "inline" : "attachment";
    res.setHeader("Content-Type", isPdf ? "application/pdf" : resource.mime_type || "application/octet-stream");
    res.setHeader("Content-Disposition", `${disposition}; filename="${safeName}"`);
    return res.send(resource.file_data);
  } catch (err) {
    console.error("GET /lesson-resources/:storedName failed:", err);
    return res.status(500).send("Failed to load lesson resource");
  }
});

app.post(
  "/api/lesson-files/:lessonId",
  authenticateJWT,
  requireRole("admin", "teacher"),
  handleLessonResourceUpload,
  async (req, res) => {
    const files = Array.isArray(req.files) ? req.files.slice(0, 20) : [];
    let client;
    try {
      await ensureLessonsTables();
      const lessonId = Number(req.params.lessonId || 0);

      if (!lessonId) return res.status(400).json({ error: "Valid lessonId is required" });
      if (files.length === 0) return res.status(400).json({ error: "Choose at least one lesson resource" });

      const lessonResult = await pool.query({
        text: `SELECT id, course_id FROM lessons WHERE id = $1 LIMIT 1`,
        values: [lessonId],
        query_timeout: 15000,
      });
      if (lessonResult.rows.length === 0) return res.status(404).json({ error: "Lesson not found" });

      const cohortId = await lessonUploadSection(req, lessonResult.rows[0].course_id);
      client = await pool.connect();
      await client.query("BEGIN");
      const savedFiles = [];
      const contentCourseId = await resolveContentCourseId(lessonResult.rows[0].course_id);
      for (const file of files) {
        const fileData = await fs.promises.readFile(file.path);
        const extension = path.extname(String(file.originalname || "")).slice(0, 20);
        const storedName = `${Date.now()}-${crypto.randomUUID()}${extension}`;
        const result = await client.query(
          `INSERT INTO lesson_files (lesson_id, stored_name, original_name, mime_type, file_size, file_data, cohort_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, lesson_id, original_name, mime_type, file_size, created_at`,
          [lessonId, storedName, file.originalname, file.mimetype, file.size, fileData, cohortId]
        );
        savedFiles.push({ ...result.rows[0], file_path: `/lesson-resources/${storedName}` });
        await saveCourseResource(client, {
          courseId: cohortId || contentCourseId, originalName: file.originalname,
          mimeType: file.mimetype, fileData, createdBy: req.user?.id,
        });
      }
      await client.query("COMMIT");

      return res.status(201).json({ success: true, files: savedFiles });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("POST /api/lesson-files/:lessonId failed:", err);
      return res.status(500).json({ error: "Failed to save lesson resources" });
    } finally {
      if (client) client.release();
    }
  }
);

app.post(
  "/api/lesson-file-data/:lessonId",
  authenticateJWT,
  requireRole("admin", "teacher"),
  async (req, res) => {
    let stage = "validating the file";
    let client;
    try {
      await ensureLessonsTables();
      const lessonId = Number(req.params.lessonId || 0);
      const originalName = String(req.body?.name || "").trim();
      const mimeType = String(req.body?.type || "application/octet-stream").trim();
      const encodedData = String(req.body?.data || "");

      if (!lessonId) return res.status(400).json({ error: "Valid lessonId is required" });
      if (!originalName || !encodedData) {
        return res.status(400).json({ error: "A named lesson resource is required" });
      }

      const fileData = Buffer.from(encodedData, "base64");
      if (!fileData.length) return res.status(400).json({ error: "The selected file is empty" });
      if (fileData.length > 50 * 1024 * 1024) {
        return res.status(400).json({ error: "Each lesson resource must be 50 MB or smaller" });
      }

      const extension = path.extname(originalName).slice(0, 20);
      const storedName = `${Date.now()}-${crypto.randomUUID()}${extension}`;
      const lessonResult = await pool.query(`SELECT course_id FROM lessons WHERE id = $1`, [lessonId]);
      if (!lessonResult.rows.length) return res.status(404).json({ error: "Lesson not found" });
      const contentCourseId = await resolveContentCourseId(lessonResult.rows[0].course_id);
      const cohortId = await lessonUploadSection(req, lessonResult.rows[0].course_id);
      stage = "saving the file in the database";
      client = await pool.connect();
      await client.query("BEGIN");
      const result = await client.query({
        text: `INSERT INTO lesson_files (lesson_id, stored_name, original_name, mime_type, file_size, file_data, file_path, cohort_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
               RETURNING id, lesson_id, original_name, mime_type, file_size, created_at`,
        values: [lessonId, storedName, originalName, mimeType, fileData.length, fileData, `/lesson-resources/${storedName}`, cohortId],
        query_timeout: 20000,
      });
      await saveCourseResource(client, { courseId: cohortId || contentCourseId, originalName, mimeType, fileData, createdBy: req.user?.id });
      await client.query("COMMIT");

      return res.status(201).json({
        success: true,
        files: [{ ...result.rows[0], file_path: `/lesson-resources/${storedName}` }],
      });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error(`POST /api/lesson-file-data/:lessonId failed while ${stage}:`, err);
      const reason = err?.code === "57014"
        ? `Timed out while ${stage}`
        : err?.code === "23503"
          ? "The lesson no longer exists; refresh the page and try again"
          : `Failed while ${stage}${err?.column ? `: missing ${err.column}` : ""}${err?.code ? ` (${err.code})` : ""}`;
      return res.status(500).json({ error: reason });
    } finally {
      if (client) client.release();
    }
  }
);

app.post("/api/lesson-files/:lessonId/from-repository", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureLessonsTables();
    const lessonId = Number(req.params.lessonId || 0);
    const resourceId = Number(req.body?.resource_id || 0);
    const lessonResult = await pool.query(`SELECT course_id FROM lessons WHERE id = $1`, [lessonId]);
    if (!lessonResult.rows.length) return res.status(404).json({ error: "Lesson not found" });
    const courseId = await resolveContentCourseId(lessonResult.rows[0].course_id);
    const cohortId = await lessonUploadSection(req, lessonResult.rows[0].course_id);
    const storedName = `${Date.now()}-${crypto.randomUUID()}`;
    const result = await pool.query(
      `INSERT INTO lesson_files (lesson_id, stored_name, original_name, mime_type, file_size, file_data, file_path, cohort_id)
       SELECT $1, $2, original_name, mime_type, file_size, file_data, $3, $6
       FROM course_resources WHERE id = $4 AND (course_id = $5 OR course_id = $6)
       RETURNING id, lesson_id, original_name, mime_type, file_size, created_at`,
      [lessonId, storedName, `/lesson-resources/${storedName}`, resourceId, courseId, cohortId]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Repository file not found" });
    return res.status(201).json({ success: true, file: result.rows[0] });
  } catch (err) {
    console.error("Attach lesson repository file failed:", err);
    return res.status(500).json({ error: "Failed to attach repository file" });
  }
});

app.post("/api/lessons", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureLessonsTables();

    const courseId = Number(req.body.course_id || 0);
    const title = String(req.body.title || "").trim();
    const content = String(req.body.content || "").trim();

    if (!courseId) {
      return res.status(400).json({ error: "Valid course_id is required" });
    }

    if (!title) {
      return res.status(400).json({ error: "Lesson title is required" });
    }

    const courseResult = await pool.query(
      `
      SELECT id, master_course_id
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const contentCourseId = Number(
      courseResult.rows[0].master_course_id || courseResult.rows[0].id
    );

    const orderResult = await pool.query(
      `
      SELECT COALESCE(MAX(order_index), 0) + 1 AS next_order_index
      FROM lessons
      WHERE course_id = $1
      `,
      [contentCourseId]
    );

    const orderIndex = Number(orderResult.rows[0]?.next_order_index || 1);

    const result = await pool.query(
      `
      INSERT INTO lessons (
        course_id,
        title,
        content,
        order_index,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, NOW(), NOW())
      RETURNING *
      `,
      [contentCourseId, title, content, orderIndex]
    );

    return res.json(result.rows[0]);
  } catch (err) {
    console.error("POST /api/lessons failed:", err);
    return res.status(500).json({ error: "Failed to create lesson" });
  }
});

app.put("/api/lessons/:lessonId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureLessonsTables();
    const lessonId = Number(req.params.lessonId || 0);
    const title = String(req.body?.title || "").trim();
    const content = String(req.body?.content || "").trim();
    if (!lessonId) return res.status(400).json({ error: "Valid lessonId is required" });
    if (!title) return res.status(400).json({ error: "Lesson title is required" });
    const result = await pool.query(
      `UPDATE lessons SET title = $2, content = $3, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [lessonId, title, content]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Lesson not found" });
    return res.json(result.rows[0]);
  } catch (err) {
    console.error("PUT /api/lessons/:lessonId failed:", err);
    return res.status(500).json({ error: "Failed to update lesson" });
  }
});

app.delete("/api/lessons/:lessonId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureLessonsTables();

    const lessonId = Number(req.params.lessonId || 0);

    if (!lessonId) {
      return res.status(400).json({ error: "Valid lessonId is required" });
    }

    const result = await pool.query(
      `
      DELETE FROM lessons
      WHERE id = $1
      RETURNING id, course_id, title
      `,
      [lessonId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Lesson not found" });
    }

    return res.json({
      success: true,
      deleted: result.rows[0],
    });
  } catch (err) {
    console.error("DELETE /api/lessons/:lessonId failed:", err);
    return res.status(500).json({ error: "Failed to delete lesson" });
  }
});

/* GET COURSES */
app.get("/api/rti/sso", authenticateJWT, async (req, res) => {
  try {
    const secret = getRtiSsoSecret();
    const result = await pool.query(
      `SELECT id, name, email, role, observer_relationship
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [req.user.id]
    );
    const user = result.rows[0];
    if (!user) return res.status(404).json({ error: "User not found." });

    const isAdmin = user.role === "admin";
    const isTeacher = user.role === "teacher";
    const isHomeroomTeacher =
      user.role === "observer" && user.observer_relationship === "chinese_homeroom_teacher";
    if (!isAdmin && !isTeacher && !isHomeroomTeacher) {
      return res.status(403).json({ error: "RTI access is limited to administrators and teachers." });
    }

    if (!secret) {
      return res.json({
        url: RTI_APP_URL,
        authentication: "rti_staff_login",
      });
    }

    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss: "super-lms",
      aud: "cbc-rti",
      sub: String(user.id),
      email: user.email,
      name: user.name,
      role: isAdmin ? "Admin" : "Teacher",
      staffType: isAdmin
        ? "administrator"
        : isTeacher
          ? "bc_teacher"
          : "chinese_homeroom_teacher",
      iat: now,
      exp: now + 60,
    };
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signature = crypto.createHmac("sha256", secret).update(body).digest("base64url");
    const url = new URL(RTI_APP_URL);
    url.searchParams.set("sso", `${body}.${signature}`);
    return res.json({ url: url.toString() });
  } catch (error) {
    console.error("RTI SSO error:", error);
    return res.status(500).json({ error: "Unable to open RTI / Student Support." });
  }
});

app.get("/api/courses", authenticateJWT, requireRole("admin", "teacher", "student", "observer"), async (req, res) => {
  try {
    const isAdminTeacherWorkspace =
      String(req.user?.role || "").toLowerCase() === "admin" &&
      String(req.get("X-Super-LMS-Workspace") || "").toLowerCase() === "teacher";
    const teacherWorkspaceWhereSql = isAdminTeacherWorkspace
      ? `WHERE c.teacher_id = $1
          OR EXISTS (
            SELECT 1
            FROM course_teachers workspace_teacher
            WHERE workspace_teacher.course_id IN (c.id, COALESCE(c.master_course_id, c.id))
              AND workspace_teacher.teacher_id = $1
          )`
      : "";
    const teacherWorkspaceParams = isAdminTeacherWorkspace ? [Number(req.user.id)] : [];

    const userColumnsResult = await pool.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'users'
    `);

    const userColumns = new Set(userColumnsResult.rows.map((row) => row.column_name));
    const hasNameColumn = userColumns.has("name");
    const hasFirstNameColumn = userColumns.has("first_name");
    const hasLastNameColumn = userColumns.has("last_name");

    let teacherNameSql = "'Unknown Teacher'";
    const teacherGroupByColumns = [];

    if (hasNameColumn) {
      teacherNameSql = "COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), ''), u.email, 'Unknown Teacher')";
      teacherGroupByColumns.push("u.first_name");
      teacherGroupByColumns.push("u.last_name");
    } else if (hasFirstNameColumn || hasLastNameColumn) {
      const firstNameSql = hasFirstNameColumn ? "COALESCE(u.first_name, '')" : "''";
      const lastNameSql = hasLastNameColumn ? "COALESCE(u.last_name, '')" : "''";
      teacherNameSql = `COALESCE(NULLIF(TRIM(CONCAT(${firstNameSql}, ' ', ${lastNameSql})), ''), u.email, 'Unknown Teacher')`;

      if (hasFirstNameColumn) {
        teacherGroupByColumns.push("u.first_name");
      }

      if (hasLastNameColumn) {
        teacherGroupByColumns.push("u.last_name");
      }
    }

    const teacherGroupBySql =
      teacherGroupByColumns.length > 0
        ? `,
        ${teacherGroupByColumns.join(",\n        ")}`
        : "";

    const result = await pool.query(`
      SELECT
        c.id,
        c.title,
        c.description,
        c.teacher_id,
        c.school_id,
        c.term_id,
        c.master_course_id,
        c.master_title,
        c.section_code,
        c.is_live,
        c.access_updated_at,
        c.access_updated_by,
        COALESCE((
          SELECT NULLIF(TRIM(CONCAT(access_user.first_name, ' ', access_user.last_name)), '')
          FROM users access_user
          WHERE access_user.id = c.access_updated_by
          LIMIT 1
        ), '') AS access_updated_by_name,
        COALESCE(c.master_course_id, c.id) AS content_course_id,
        c.created_at,
        ${teacherNameSql} AS teacher_name,
        u.email AS teacher_email,
        COALESCE((
          SELECT json_agg(DISTINCT course_teacher.teacher_id)
          FROM course_teachers course_teacher
          WHERE course_teacher.course_id IN (c.id, COALESCE(c.master_course_id, c.id))
        ), '[]'::json) AS shared_teacher_ids,
        COUNT(ce.student_user_id)::int AS student_count
      FROM courses c
      LEFT JOIN users u
        ON c.teacher_id = u.id
      LEFT JOIN class_enrollments ce
        ON ce.class_id = c.id
      ${teacherWorkspaceWhereSql}
      GROUP BY
        c.id,
        c.title,
        c.description,
        c.teacher_id,
        c.school_id,
        c.term_id,
        c.master_course_id,
        c.master_title,
        c.section_code,
        c.is_live,
        c.access_updated_at,
        c.access_updated_by,
        c.created_at,
        u.email${teacherGroupBySql}
      ORDER BY c.id ASC
    `, teacherWorkspaceParams);

    if (String(req.user?.role || "").toLowerCase() !== "teacher") {
      return res.json(result.rows);
    }

    const viewerResult = await pool.query(
      `SELECT email FROM users WHERE id = $1 LIMIT 1`,
      [Number(req.user.id)]
    );
    const viewerEmail = viewerResult.rows[0]?.email || "";
    const visibleCourses = result.rows.filter((course) =>
      shouldShowCourseForTeacher({
        email: viewerEmail,
        teacherId: Number(req.user.id),
        course,
      })
    );

    return res.json(visibleCourses);
  } catch (err) {
    console.error("GET /api/courses failed:", err);
    return res.status(500).json({ error: "Failed to fetch courses" });
  }
});

/* LIST AVAILABLE TEACHERS FOR ADMIN COURSE ASSIGNMENT */
app.get("/api/admin/teachers", authenticateJWT, requireRole("admin"), async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, CONCAT(first_name, ' ', last_name) AS name, email, role
       FROM users
       WHERE role IN ('teacher', 'admin')
       ORDER BY first_name ASC, last_name ASC, email ASC`
    );
    return res.json({ success: true, teachers: result.rows });
  } catch (err) {
    console.error("GET /api/admin/teachers failed:", err);
    return res.status(500).json({ error: "Failed to load teachers" });
  }
});

/* GET TEACHER FOR ONE COURSE - ADMIN COURSE WORKSPACE */
app.get("/api/admin/courses/:courseId/teacher", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    const courseId = Number(req.params.courseId);

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    const [result, coTeacherResult] = await Promise.all([
      pool.query(
      `
      SELECT
        c.id AS course_id,
        c.title AS course_title,
        c.teacher_id,
        u.id AS teacher_user_id,
        CONCAT(u.first_name, ' ', u.last_name) AS teacher_name,
        u.email AS teacher_email,
        u.role AS teacher_role,
        EXISTS (
          SELECT 1
          FROM course_teachers viewer_course_teacher
          WHERE viewer_course_teacher.course_id = c.id
            AND viewer_course_teacher.teacher_id = $2
        ) OR c.teacher_id = $2 AS viewer_has_teacher_access
      FROM courses c
      LEFT JOIN users u
        ON u.id = c.teacher_id
      WHERE c.id = $1
      LIMIT 1
      `,
        [courseId, Number(req.user.id)]
      ),
      pool.query(
        `SELECT u.id, CONCAT(u.first_name, ' ', u.last_name) AS name, u.email, u.role
         FROM course_teachers ct
         JOIN users u ON u.id = ct.teacher_id
         WHERE ct.course_id = $1 AND ct.role = 'co-teacher'
         ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC`,
        [courseId]
      ),
    ]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    return res.json({
      success: true,
      course: {
        id: result.rows[0].course_id,
        title: result.rows[0].course_title,
      },
      teacher: {
        id: result.rows[0].teacher_user_id,
        name: result.rows[0].teacher_name,
        email: result.rows[0].teacher_email,
        role: result.rows[0].teacher_role,
      },
      coTeachers: coTeacherResult.rows,
      viewerHasTeacherAccess: Boolean(result.rows[0].viewer_has_teacher_access),
    });
  } catch (err) {
    console.error("GET /api/admin/courses/:courseId/teacher failed:", err);
    return res.status(500).json({ error: "Failed to load course teacher" });
  }
});

/* ADD A CO-TEACHER WITHOUT REPLACING THE PRIMARY TEACHER */
app.post("/api/admin/courses/:courseId/co-teachers", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    const courseId = Number(req.params.courseId);
    const teacherId = Number(req.body?.teacher_id);
    if (!courseId || !teacherId) return res.status(400).json({ error: "A course and teacher are required" });

    const teacherResult = await pool.query(
      `SELECT id, CONCAT(first_name, ' ', last_name) AS name, email, role
       FROM users WHERE id = $1 AND role IN ('teacher', 'admin') LIMIT 1`,
      [teacherId]
    );
    if (teacherResult.rows.length === 0) return res.status(400).json({ error: "Selected user is not a teacher" });

    const inserted = await pool.query(
      `INSERT INTO course_teachers (course_id, teacher_id, role, section_inherited)
       SELECT $1, $2, 'co-teacher', false
       WHERE EXISTS (SELECT 1 FROM courses WHERE id = $1)
       ON CONFLICT (course_id, teacher_id) DO UPDATE
       SET role = CASE WHEN course_teachers.role = 'primary' THEN 'primary' ELSE EXCLUDED.role END,
           section_inherited = false
       RETURNING teacher_id`,
      [courseId, teacherId]
    );
    if (inserted.rows.length === 0) return res.status(404).json({ error: "Course not found" });
    return res.json({ success: true, teacher: teacherResult.rows[0] });
  } catch (err) {
    console.error("POST /api/admin/courses/:courseId/co-teachers failed:", err);
    return res.status(500).json({ error: "Failed to add co-teacher" });
  }
});

/* REMOVE A CO-TEACHER WITHOUT AFFECTING THE PRIMARY TEACHER */
app.delete("/api/admin/courses/:courseId/co-teachers/:teacherId", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    const courseId = Number(req.params.courseId);
    const teacherId = Number(req.params.teacherId);
    if (!courseId || !teacherId) return res.status(400).json({ error: "A course and teacher are required" });

    const result = await pool.query(
      `DELETE FROM course_teachers
       WHERE course_id = $1 AND teacher_id = $2 AND role = 'co-teacher'
       RETURNING teacher_id`,
      [courseId, teacherId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: "Co-teacher not found" });
    return res.json({ success: true, teacher_id: teacherId });
  } catch (err) {
    console.error("DELETE /api/admin/courses/:courseId/co-teachers/:teacherId failed:", err);
    return res.status(500).json({ error: "Failed to remove co-teacher" });
  }
});

/* REPLACE THE PRIMARY TEACHER FOR ONE COURSE */
app.put("/api/admin/courses/:courseId/teacher", authenticateJWT, requireRole("admin"), async (req, res) => {
  const client = await pool.connect();
  try {
    const courseId = Number(req.params.courseId);
    const teacherId = Number(req.body?.teacher_id);
    if (!courseId || !teacherId) {
      return res.status(400).json({ error: "A course and teacher are required" });
    }

    await client.query("BEGIN");
    const [courseResult, teacherResult] = await Promise.all([
      client.query(`SELECT id, title FROM courses WHERE id = $1 LIMIT 1`, [courseId]),
      client.query(
        `SELECT id, CONCAT(first_name, ' ', last_name) AS name, email, role
         FROM users WHERE id = $1 AND role IN ('teacher', 'admin') LIMIT 1`,
        [teacherId]
      ),
    ]);
    if (courseResult.rows.length === 0) throw new Error("Course not found");
    if (teacherResult.rows.length === 0) throw new Error("Selected user is not a teacher");

    await client.query(`UPDATE courses SET teacher_id = $1 WHERE id = $2`, [teacherId, courseId]);
    await client.query(`DELETE FROM course_teachers WHERE course_id = $1 AND role = 'primary'`, [courseId]);
    await client.query(
      `INSERT INTO course_teachers (course_id, teacher_id, role, section_inherited)
       VALUES ($1, $2, 'primary', false)
       ON CONFLICT (course_id, teacher_id) DO UPDATE
       SET role = EXCLUDED.role, section_inherited = false`,
      [courseId, teacherId]
    );
    await client.query("COMMIT");

    return res.json({ success: true, course: courseResult.rows[0], teacher: teacherResult.rows[0] });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("PUT /api/admin/courses/:courseId/teacher failed:", err);
    return res.status(err.message === "Course not found" || err.message === "Selected user is not a teacher" ? 400 : 500)
      .json({ error: err.message || "Failed to replace course teacher" });
  } finally {
    client.release();
  }
});

/* ADD THE SIGNED-IN ADMINISTRATOR TO THE COURSE'S TEACHER WORKSPACE */
app.put("/api/admin/courses/:courseId/assign-to-me", authenticateJWT, requireRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    const courseId = Number(req.params.courseId);
    const teacherId = Number(req.user?.id);

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!teacherId) {
      return res.status(400).json({ error: "Signed-in administrator account was not found" });
    }

    await client.query("BEGIN");

    const courseResult = await client.query(
      `
      SELECT id, title, teacher_id
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Course not found" });
    }

    await client.query(
      `
      INSERT INTO course_teachers (course_id, teacher_id, role)
      VALUES ($1, $2, 'co-teacher')
      ON CONFLICT (course_id, teacher_id) DO UPDATE
      SET role = EXCLUDED.role,
          section_inherited = false
      `,
      [courseId, teacherId]
    );

    const teacherResult = await client.query(
      `
      SELECT
        id,
        CONCAT(first_name, ' ', last_name) AS name,
        email,
        role
      FROM users
      WHERE id = $1
      LIMIT 1
      `,
      [teacherId]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      course: courseResult.rows[0],
      workspaceTeacher: teacherResult.rows[0] || null,
      viewerHasTeacherAccess: true,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("PUT /api/admin/courses/:courseId/assign-to-me failed:", err);
    return res.status(500).json({ error: "Failed to add course to Teacher Workspace" });
  } finally {
    client.release();
  }
});

/* GET STUDENTS FOR ONE COURSE - ADMIN COURSE WORKSPACE */
app.get("/api/admin/courses/:courseId/students", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    const courseId = Number(req.params.courseId);

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    const courseResult = await pool.query(
      `
      SELECT id, title, master_course_id
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const studentsResult = await pool.query(
      `
      SELECT
        ce.student_user_id,
        u.id,
        CONCAT(u.first_name, ' ', u.last_name) AS student_name,
        u.email AS student_email
      FROM class_enrollments ce
      JOIN users u
        ON u.id = ce.student_user_id
      WHERE ce.class_id = $1
      ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
      `,
      [courseId]
    );

    return res.json({
      success: true,
      course: courseResult.rows[0],
      students: studentsResult.rows,
    });
  } catch (err) {
    console.error("GET /api/admin/courses/:courseId/students failed:", err);
    return res.status(500).json({ error: "Failed to load course students" });
  }
});

/* SCHOOL-WIDE STUDENT SCHEDULE PRINTER */
app.get("/api/admin/student-schedules", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    await ensureStudentInfoColumns();
    await ensureCourseScheduleSettingsTable();

    const result = await pool.query(`
      SELECT
        c.id AS course_id,
        c.title AS course_title,
        COALESCE(
          NULLIF(TRIM(CONCAT(t.first_name, ' ', t.last_name)), ''),
          t.email,
          'Teacher TBA'
        ) AS teacher_name,
        ARRAY(
          SELECT COALESCE(NULLIF(TRIM(CONCAT(st.first_name, ' ', st.last_name)), ''), st.email)
          FROM users st
          WHERE st.id = c.teacher_id
             OR EXISTS (
               SELECT 1 FROM course_teachers ct
               WHERE ct.teacher_id = st.id
                 AND (ct.course_id = c.id
                      OR (ct.course_id = c.master_course_id AND ct.role = 'co-teacher'))
             )
          ORDER BY CASE WHEN st.id = c.teacher_id THEN 0 ELSE 1 END,
                   st.first_name, st.last_name, st.id
        ) AS teacher_names,
        t.email AS teacher_email,
        COALESCE(c.description, '') AS course_description,
        COALESCE(
          css.semester,
          CASE WHEN LOWER(c.title) LIKE 'bc calculus%' THEN 'semester2' ELSE 'unassigned' END
        ) AS semester,
        COALESCE(
          css.block_key,
          CASE WHEN LOWER(c.title) LIKE 'bc calculus%' THEN 'after_school' ELSE 'unassigned' END
        ) AS block_key,
        COALESCE(NULLIF(css.room, ''), 'TBA') AS room,
        s.id AS student_user_id,
        COALESCE(
          NULLIF(TRIM(CONCAT(s.first_name, ' ', s.last_name)), ''),
          s.email,
          'Unnamed Student'
        ) AS student_name,
        s.email AS student_email,
        s.student_id
      FROM courses c
      LEFT JOIN users t ON t.id = c.teacher_id
      LEFT JOIN course_schedule_settings css ON css.course_id = c.id
      LEFT JOIN class_enrollments ce ON ce.class_id = c.id
      LEFT JOIN users s ON s.id = ce.student_user_id
      ORDER BY c.title ASC, student_name ASC, s.email ASC
    `);

    return res.json({ success: true, rows: result.rows });
  } catch (err) {
    console.error("GET /api/admin/student-schedules failed:", err);
    return res.status(500).json({ error: "Failed to load student schedules" });
  }
});

app.put("/api/admin/student-schedules/courses/:courseId", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    await ensureCourseScheduleSettingsTable();

    const courseId = Number(req.params.courseId);
    const semester = String(req.body?.semester || "unassigned").trim();
    const blockKey = String(req.body?.block_key || "unassigned").trim();
    const room = String(req.body?.room || "TBA").trim() || "TBA";

    const allowedSemesters = new Set(["unassigned", "semester1", "semester2", "full_year"]);
    const allowedBlocks = new Set(["unassigned", "block1", "block2", "block3", "block4", "after_school"]);

    if (!courseId) return res.status(400).json({ error: "Valid courseId is required" });
    if (!allowedSemesters.has(semester)) return res.status(400).json({ error: "Invalid semester" });
    if (!allowedBlocks.has(blockKey)) return res.status(400).json({ error: "Invalid block" });

    const result = await pool.query(
      `
      INSERT INTO course_schedule_settings (course_id, semester, block_key, room, updated_at)
      VALUES ($1, $2, $3, $4, NOW())
      ON CONFLICT (course_id) DO UPDATE
      SET semester = EXCLUDED.semester,
          block_key = EXCLUDED.block_key,
          room = EXCLUDED.room,
          updated_at = NOW()
      RETURNING course_id, semester, block_key, room, updated_at
      `,
      [courseId, semester, blockKey, room]
    );

    return res.json({ success: true, setting: result.rows[0] });
  } catch (err) {
    console.error("PUT /api/admin/student-schedules/courses/:courseId failed:", err);
    return res.status(500).json({ error: "Failed to save course schedule" });
  }
});

app.post("/api/admin/student-schedules/courses/:courseId/merge-delete", authenticateJWT, requireRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    const courseId = Number(req.params.courseId);
    const replacementCourseId = Number(req.body?.replacement_course_id);

    if (!courseId || !replacementCourseId || courseId === replacementCourseId) {
      return res.status(400).json({ error: "A valid different replacement course is required" });
    }

    await client.query("BEGIN");
    const coursesResult = await client.query(
      `
      SELECT id, title, master_course_id, master_title, section_code
      FROM courses
      WHERE id = ANY($1::int[])
      FOR UPDATE
      `,
      [[courseId, replacementCourseId]]
    );
    const source = coursesResult.rows.find((course) => Number(course.id) === courseId);
    const replacement = coursesResult.rows.find((course) => Number(course.id) === replacementCourseId);

    if (!source || !replacement) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Course or replacement course not found" });
    }

    const familyTitle = String(source.master_title || replacement.master_title || source.title || replacement.title)
      .replace(/\s*([A-D])$/i, "")
      .trim();

    await client.query(
      `
      INSERT INTO class_enrollments (class_id, student_user_id)
      SELECT $1, source_enrollment.student_user_id
      FROM class_enrollments source_enrollment
      WHERE source_enrollment.class_id = $2
        AND NOT EXISTS (
          SELECT 1
          FROM class_enrollments existing
          WHERE existing.class_id = $1
            AND existing.student_user_id = source_enrollment.student_user_id
        )
      `,
      [replacementCourseId, courseId]
    );

    await client.query(
      `UPDATE courses SET master_course_id = $1 WHERE master_course_id = $2 AND id <> $1`,
      [replacementCourseId, courseId]
    );
    await client.query(
      `
      UPDATE courses
      SET title = $1,
          course_name = $1,
          master_course_id = NULL,
          master_title = NULL,
          section_code = NULL
      WHERE id = $2
      `,
      [familyTitle, replacementCourseId]
    );

    await client.query(`DELETE FROM class_enrollments WHERE class_id = $1`, [courseId]);
    await client.query(`DELETE FROM course_categories WHERE course_id = $1`, [courseId]);
    const deletedResult = await client.query(
      `DELETE FROM courses WHERE id = $1 RETURNING id, title`,
      [courseId]
    );

    await client.query("COMMIT");
    return res.json({
      success: true,
      deleted: deletedResult.rows[0],
      replacement: { id: replacementCourseId, title: familyTitle },
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("Student schedule course merge rollback failed:", rollbackErr);
    }
    console.error("POST /api/admin/student-schedules/courses/:courseId/merge-delete failed:", err);
    return res.status(500).json({ error: "Failed to remove the duplicate course safely" });
  } finally {
    client.release();
  }
});

/* QUICK STUDENT REGISTRATION AND SCHEDULE ENROLLMENT */
app.get("/api/admin/quick-enrollment-options", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    await ensureCourseScheduleSettingsTable();
    const result = await pool.query(`
      SELECT c.id, c.title, c.master_course_id, c.master_title, c.section_code,
             COALESCE(css.semester, 'unassigned') AS semester,
             COALESCE(css.block_key, 'unassigned') AS block_key
      FROM courses c
      LEFT JOIN course_schedule_settings css ON css.course_id = c.id
      WHERE NOT EXISTS (SELECT 1 FROM courses child WHERE child.master_course_id = c.id)
         OR UPPER(COALESCE(c.section_code, '')) = 'A'
         OR c.title ~* '(10|11|12)[[:space:]]*A[[:space:]]*$'
      ORDER BY c.title ASC
    `);
    return res.json({ success: true, courses: result.rows });
  } catch (err) {
    console.error("GET /api/admin/quick-enrollment-options failed:", err);
    return res.status(500).json({ error: "Failed to load enrollment choices" });
  }
});

app.post("/api/admin/quick-enroll-student", authenticateJWT, requireRole("admin"), async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureStudentInfoColumns();
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const grade = Number(req.body?.grade);
    const section = String(req.body?.section || "").trim().toUpperCase();
    const courseIds = [...new Set((Array.isArray(req.body?.course_ids) ? req.body.course_ids : []).map(Number).filter(Boolean))];
    if (!name || !email) return res.status(400).json({ error: "Student name and email are required" });
    if (![10, 11, 12].includes(grade) || !["A", "B", "C", "D"].includes(section)) {
      return res.status(400).json({ error: "Choose a valid grade and section" });
    }
    if (grade !== 10 && section === "D") return res.status(400).json({ error: "Section D is only available for Grade 10" });
    if (courseIds.length === 0) return res.status(400).json({ error: "Choose at least one course" });

    await client.query("BEGIN");
    const validCourses = await client.query(
      `SELECT id
       FROM courses
       WHERE id = ANY($1::int[])
         AND (
           NOT EXISTS (SELECT 1 FROM courses child WHERE child.master_course_id = courses.id)
           OR UPPER(COALESCE(courses.section_code, '')) = 'A'
           OR courses.title ~* '(10|11|12)[[:space:]]*A[[:space:]]*$'
         )`,
      [courseIds]
    );
    if (validCourses.rows.length !== courseIds.length) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "One or more selected courses are unavailable" });
    }

    const parts = name.split(/\s+/);
    const firstName = parts[0] || "Student";
    const lastName = parts.slice(1).join(" ") || "User";
    const existing = await client.query(
      `SELECT id, role FROM users WHERE LOWER(BTRIM(email)) = $1 ORDER BY id LIMIT 1 FOR UPDATE`,
      [email]
    );
    let studentId;
    if (existing.rows[0]) {
      if (String(existing.rows[0].role || "").toLowerCase() !== "student") {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "That email belongs to a non-student account" });
      }
      studentId = existing.rows[0].id;
      await client.query(
        `UPDATE users SET name=$2, first_name=$3, last_name=$4 WHERE id=$1`,
        [studentId, name, firstName, lastName]
      );
    } else {
      const inserted = await client.query(
        `INSERT INTO users (name, first_name, last_name, email, role, password_hash)
         VALUES ($1,$2,$3,$4,'student','STUDENT_PENDING_PASSWORD') RETURNING id`,
        [name, firstName, lastName, email]
      );
      studentId = inserted.rows[0].id;
    }

    let added = 0;
    for (const courseId of courseIds) {
      const result = await client.query(
        `INSERT INTO class_enrollments (class_id, student_user_id)
         SELECT $1,$2 WHERE NOT EXISTS (
           SELECT 1 FROM class_enrollments WHERE class_id=$1 AND student_user_id=$2
         )`,
        [courseId, studentId]
      );
      added += result.rowCount;
    }
    await client.query("COMMIT");
    return res.status(201).json({ success: true, student_id: studentId, added, already_enrolled: courseIds.length - added });
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (_) {}
    console.error("POST /api/admin/quick-enroll-student failed:", err);
    return res.status(500).json({ error: "Failed to register and enroll student" });
  } finally {
    client.release();
  }
});



/* SCHOOL CALENDAR */
require('./calendarReminders').registerCalendarReminders(app, {pool, authenticateJWT, requireRole, ensureSchoolCalendarTables, calendarAudienceForUser});

app.get('/api/calendar/events', authenticateJWT, requireRole('admin', 'teacher', 'observer', 'parent', 'student'), async (req, res) => {
  try {
    await ensureSchoolCalendarTables();
    const userResult = await pool.query(
      `SELECT role, observer_relationship FROM users WHERE id = $1 LIMIT 1`,
      [req.user.id]
    );
    const audience = calendarAudienceForUser({ ...req.user, ...(userResult.rows[0] || {}) });
    const params = [];
    const filters = [];

    if (String(req.user?.role || '').toLowerCase() !== 'admin') {
      params.push(audience);
      params.push(req.user.id);
      filters.push(`(audiences ? $${params.length-1} OR created_by = $${params.length})`);
    }

    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    if (from) {
      params.push(from);
      filters.push(`ends_at >= $${params.length}::timestamptz`);
    }
    if (to) {
      params.push(to);
      filters.push(`starts_at < $${params.length}::timestamptz`);
    }

    const result = await pool.query(
      `SELECT id, title, description, starts_at, ends_at, all_day, location, color, audiences, created_by, created_at, updated_at
       FROM school_calendar_events
       ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
       ORDER BY starts_at ASC, id ASC`,
      params
    );
    return res.json({ events: result.rows });
  } catch (error) {
    console.error('GET /api/calendar/events failed:', error);
    return res.status(500).json({ error: 'Could not load calendar events' });
  }
});

app.post('/api/calendar/events', authenticateJWT, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    await ensureSchoolCalendarTables();
    const title = String(req.body?.title || '').trim();
    const startsAt = String(req.body?.starts_at || '').trim();
    const endsAt = String(req.body?.ends_at || '').trim();
    const audiences = normaliseCalendarAudiences(req.body?.audiences);
    if (!title || !startsAt || !endsAt || audiences.length === 0) {
      return res.status(400).json({ error: 'Title, start, end, and at least one audience are required' });
    }
    if (!Number.isFinite(Date.parse(startsAt)) || !Number.isFinite(Date.parse(endsAt)) || new Date(endsAt).getTime() < new Date(startsAt).getTime()) {
      return res.status(400).json({ error: 'The event end must be after its start' });
    }
    const result = await pool.query(
      `INSERT INTO school_calendar_events
        (title, description, starts_at, ends_at, all_day, location, color, audiences, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
       RETURNING id, title, description, starts_at, ends_at, all_day, location, color, audiences, created_by, created_at, updated_at`,
      [
        title,
        String(req.body?.description || '').trim(),
        startsAt,
        endsAt,
        Boolean(req.body?.all_day),
        String(req.body?.location || '').trim(),
        /^#[0-9a-fA-F]{6}$/.test(String(req.body?.color || '')) ? req.body.color : '#2563eb',
        JSON.stringify(audiences),
        req.user.id,
      ]
    );
    return res.status(201).json({ event: result.rows[0] });
  } catch (error) {
    console.error('POST /api/calendar/events failed:', error);
    return res.status(500).json({ error: 'Could not create calendar event' });
  }
});

app.put('/api/calendar/events/:eventId', authenticateJWT, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    await ensureSchoolCalendarTables();
    const eventId = Number(req.params.eventId);
    const title = String(req.body?.title || '').trim();
    const startsAt = String(req.body?.starts_at || '').trim();
    const endsAt = String(req.body?.ends_at || '').trim();
    const audiences = normaliseCalendarAudiences(req.body?.audiences);
    if (!eventId || !title || !startsAt || !endsAt || audiences.length === 0) {
      return res.status(400).json({ error: 'Title, start, end, and at least one audience are required' });
    }
    if (!Number.isFinite(Date.parse(startsAt)) || !Number.isFinite(Date.parse(endsAt)) || new Date(endsAt).getTime() < new Date(startsAt).getTime()) {
      return res.status(400).json({ error: 'The event end must be after its start' });
    }
    const result = await pool.query(
      `UPDATE school_calendar_events
       SET title=$1, description=$2, starts_at=$3, ends_at=$4, all_day=$5, location=$6, color=$7, audiences=$8::jsonb, updated_at=NOW()
       WHERE id=$9 AND ($10::boolean OR created_by=$11)
       RETURNING id, title, description, starts_at, ends_at, all_day, location, color, audiences, created_by, created_at, updated_at`,
      [title, String(req.body?.description || '').trim(), startsAt, endsAt, Boolean(req.body?.all_day), String(req.body?.location || '').trim(), /^#[0-9a-fA-F]{6}$/.test(String(req.body?.color || '')) ? req.body.color : '#2563eb', JSON.stringify(audiences), eventId, String(req.user.role).toLowerCase() === 'admin', req.user.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Calendar event not found' });
    return res.json({ event: result.rows[0] });
  } catch (error) {
    console.error('PUT /api/calendar/events/:eventId failed:', error);
    return res.status(500).json({ error: 'Could not update calendar event' });
  }
});

app.delete('/api/calendar/events/:eventId', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    await ensureSchoolCalendarTables();
    const result = await pool.query('DELETE FROM school_calendar_events WHERE id=$1 RETURNING id', [Number(req.params.eventId)]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Calendar event not found' });
    return res.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/calendar/events/:eventId failed:', error);
    return res.status(500).json({ error: 'Could not delete calendar event' });
  }
});

/* CREATE OBSERVER / PARENT USER - ADMIN USER MANAGEMENT */
app.post("/api/observers", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    await ensureStudentInfoColumns();

    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const relationship = String(req.body?.relationship || "parent").trim();

    if (!name) {
      return res.status(400).json({ error: "Observer name is required" });
    }

    if (!email) {
      return res.status(400).json({ error: "Observer email is required" });
    }

    if (!["parent", "chinese_homeroom_teacher", "observer"].includes(relationship)) {
      return res.status(400).json({ error: "Invalid observer relationship" });
    }

    const firstName = name.split(/\s+/)[0] || "Observer";
    const lastName = name.split(/\s+/).slice(1).join(" ") || "User";

    const insertedResult = await pool.query(
      `
      INSERT INTO users (name, first_name, last_name, email, role, observer_relationship, password_hash)
      VALUES ($1, $2, $3, $4, 'observer', $5, 'OBSERVER_PENDING_PASSWORD')
      ON CONFLICT (email) DO UPDATE
      SET name = EXCLUDED.name,
          first_name = EXCLUDED.first_name,
          last_name = EXCLUDED.last_name,
          role = 'observer',
          observer_relationship = EXCLUDED.observer_relationship,
          password_hash = COALESCE(users.password_hash, EXCLUDED.password_hash)
      RETURNING id, name, first_name, last_name, email, role, observer_relationship
      `,
      [name, firstName, lastName, email, relationship]
    );

    return res.status(201).json({
      success: true,
      action: "observer_created_or_updated",
      observer: insertedResult.rows[0],
      relationship,
    });
  } catch (err) {
    console.error("POST /api/observers failed:", err);
    return res.status(500).json({ error: "Failed to create observer" });
  }
});


/* GET OBSERVER STUDENT LINKS - ADMIN USER PERMISSIONS */
app.get("/api/admin/observer-links/:observerId", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    const observerId = Number(req.params.observerId);

    if (!observerId) {
      return res.status(400).json({ error: "Valid observerId is required" });
    }

    const observerResult = await pool.query(
      `
      SELECT id, name, email, role
      FROM users
      WHERE id = $1
        AND LOWER(COALESCE(role, '')) IN ('observer', 'parent')
      LIMIT 1
      `,
      [observerId]
    );

    if (observerResult.rows.length === 0) {
      return res.status(404).json({ error: "Observer user not found" });
    }

    const linksResult = await pool.query(
      `
      SELECT
        osl.relationship,
        u.id AS student_user_id,
        u.name AS student_name,
        u.email AS student_email,
        u.student_id,
        u.first_name,
        u.last_name
      FROM observer_student_links osl
      JOIN users u
        ON u.id = osl.student_user_id
      WHERE osl.observer_user_id = $1
      ORDER BY u.first_name ASC, u.last_name ASC, u.name ASC, u.email ASC
      `,
      [observerId]
    );

    const relationship = linksResult.rows[0]?.relationship || "observer";

    return res.json({
      success: true,
      observer: observerResult.rows[0],
      relationship,
      studentIds: linksResult.rows.map((row) => row.student_user_id),
      students: linksResult.rows,
    });
  } catch (err) {
    console.error("GET /api/admin/observer-links/:observerId failed:", err);
    return res.status(500).json({ error: "Failed to load observer links" });
  }
});

/* SAVE OBSERVER STUDENT LINKS - ADMIN USER PERMISSIONS */
app.post("/api/admin/observer-links/:observerId", authenticateJWT, requireRole("admin"), async (req, res) => {
  const client = await pool.connect();

  try {
    const observerId = Number(req.params.observerId);
    const relationship = String(req.body.relationship || "parent").trim();
    const requestedStudentIds = Array.isArray(req.body.studentIds)
      ? req.body.studentIds.map(Number).filter(Boolean)
      : [];

    if (!observerId) {
      return res.status(400).json({ error: "Valid observerId is required" });
    }

    if (!["parent", "chinese_homeroom_teacher", "observer"].includes(relationship)) {
      return res.status(400).json({ error: "Invalid observer relationship" });
    }

    const uniqueStudentIds = [...new Set(requestedStudentIds)];

    const observerResult = await client.query(
      `
      SELECT id, name, email, role
      FROM users
      WHERE id = $1
        AND LOWER(COALESCE(role, '')) IN ('observer', 'parent')
      LIMIT 1
      `,
      [observerId]
    );

    if (observerResult.rows.length === 0) {
      return res.status(404).json({ error: "Observer user not found" });
    }

    if (uniqueStudentIds.length > 0) {
      const validStudentsResult = await client.query(
        `
        SELECT id
        FROM users
        WHERE LOWER(COALESCE(role, '')) = 'student'
          AND id = ANY($1::int[])
        `,
        [uniqueStudentIds]
      );

      if (validStudentsResult.rows.length !== uniqueStudentIds.length) {
        return res.status(400).json({
          error: "One or more selected students are invalid",
        });
      }
    }

    await client.query("BEGIN");

    await client.query(
      `
      DELETE FROM observer_student_links
      WHERE observer_user_id = $1
      `,
      [observerId]
    );

    for (const studentId of uniqueStudentIds) {
      await client.query(
        `
        INSERT INTO observer_student_links (
          observer_user_id,
          student_user_id,
          relationship,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT (observer_user_id, student_user_id)
        DO UPDATE SET
          relationship = EXCLUDED.relationship,
          updated_at = CURRENT_TIMESTAMP
        `,
        [observerId, studentId, relationship]
      );
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      observer: observerResult.rows[0],
      relationship,
      studentIds: uniqueStudentIds,
      linkedCount: uniqueStudentIds.length,
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("POST /api/admin/observer-links/:observerId failed:", err);
    return res.status(500).json({ error: "Failed to save observer links" });
  } finally {
    client.release();
  }
});


/* GET CLASSES FOR GRADEBOOK */
app.get("/api/classes", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        c.id,
        c.title AS class_name,
        c.title,
        c.description,
        c.teacher_id,
        c.school_id,
        c.term_id,
        c.master_course_id,
        c.master_title,
        c.section_code,
        c.is_live,
        c.access_updated_at,
        c.access_updated_by,
        COALESCE((
          SELECT NULLIF(TRIM(CONCAT(access_user.first_name, ' ', access_user.last_name)), '')
          FROM users access_user
          WHERE access_user.id = c.access_updated_by
          LIMIT 1
        ), '') AS access_updated_by_name,
        COALESCE(c.master_course_id, c.id) AS content_course_id,
        c.created_at,
        COALESCE((
          SELECT json_agg(DISTINCT ct.teacher_id)
          FROM course_teachers ct
          WHERE ct.course_id IN (c.id, COALESCE(c.master_course_id, c.id))
        ), '[]'::json) AS shared_teacher_ids
      FROM courses c
      ORDER BY c.id ASC
    `);

    if (String(req.user?.role || "").toLowerCase() !== "teacher") {
      return res.json(result.rows);
    }

    const teacherResult = await pool.query(
      `SELECT email FROM users WHERE id = $1 LIMIT 1`,
      [Number(req.user.id)]
    );
    const teacherEmail = teacherResult.rows[0]?.email || "";
    const visibleCourses = result.rows.filter((course) =>
      shouldShowCourseForTeacher({
        email: teacherEmail,
        teacherId: Number(req.user.id),
        course,
      })
    );

    return res.json(visibleCourses);
  } catch (err) {
    console.error("GET /api/classes failed:", err);
    return res.status(500).json({ error: "Failed to fetch classes" });
  }
});

/* GET COURSES FOR ONE STUDENT */
app.get("/api/students/:email/classes", authenticateJWT, requireRole("admin", "student"), async (req, res) => {
  try {
    const studentEmail = String(req.params.email || "").trim().toLowerCase();

    if (!studentEmail) {
      return res.status(400).json({ error: "Student email is required" });
    }

    if (
      String(req.user?.role || "").trim().toLowerCase() === "student" &&
      String(req.user?.email || "").trim().toLowerCase() !== studentEmail
    ) {
      return res.status(403).json({ error: "Students may only open their own classes" });
    }

    await ensureCourseScheduleSettingsTable();

    const result = await pool.query(
      `
      SELECT
        c.id,
        c.title AS class_name,
        c.title,
        c.description,
        c.teacher_id,
        c.school_id,
        c.term_id,
        c.master_course_id,
        c.master_title,
        c.section_code,
        COALESCE(c.master_course_id, c.id) AS content_course_id,
        c.created_at,
        COALESCE(
          NULLIF(TRIM(CONCAT(direct_teacher.first_name, ' ', direct_teacher.last_name)), ''),
          direct_teacher.email,
          NULLIF(TRIM(CONCAT(linked_teacher.first_name, ' ', linked_teacher.last_name)), ''),
          linked_teacher.email,
          NULLIF(TRIM(CONCAT(master_teacher.first_name, ' ', master_teacher.last_name)), ''),
          master_teacher.email
        ) AS teacher_name,
        COALESCE(direct_teacher.email, linked_teacher.email, master_teacher.email) AS teacher_email,
        '2026–2027' AS school_year,
        CASE COALESCE(course_schedule.semester, master_schedule.semester)
          WHEN 'semester1' THEN 'Semester 1'
          WHEN 'semester2' THEN 'Semester 2'
          WHEN 'full_year' THEN 'Full Year'
          ELSE NULL
        END AS semester,
        '[]'::json AS shared_teacher_ids
      FROM users u
      JOIN class_enrollments ce
        ON ce.student_user_id = u.id
      JOIN courses c
        ON c.id = ce.class_id
      LEFT JOIN users direct_teacher
        ON direct_teacher.id = c.teacher_id
      LEFT JOIN courses master_course
        ON master_course.id = c.master_course_id
      LEFT JOIN users master_teacher
        ON master_teacher.id = master_course.teacher_id
      LEFT JOIN LATERAL (
        SELECT teacher_user.first_name, teacher_user.last_name, teacher_user.email
        FROM course_teachers course_teacher
        JOIN users teacher_user ON teacher_user.id = course_teacher.teacher_id
        WHERE course_teacher.course_id IN (c.id, COALESCE(c.master_course_id, c.id))
        ORDER BY
          CASE WHEN course_teacher.role = 'primary' THEN 0 ELSE 1 END,
          CASE WHEN course_teacher.course_id = c.id THEN 0 ELSE 1 END,
          course_teacher.id ASC
        LIMIT 1
      ) linked_teacher ON true
      LEFT JOIN course_schedule_settings course_schedule
        ON course_schedule.course_id = c.id
      LEFT JOIN course_schedule_settings master_schedule
        ON master_schedule.course_id = c.master_course_id
      WHERE LOWER(u.email) = $1
        AND c.is_live = TRUE
      ORDER BY c.title ASC, c.id ASC
      `,
      [studentEmail]
    );

    return res.json(result.rows);
  } catch (err) {
    console.error("GET /api/students/:email/classes failed:", err);
    return res.status(500).json({ error: "Failed to fetch student classes" });
  }
});

/* CONTROL STUDENT ACCESS FOR ONE COURSE SECTION */
app.put("/api/courses/:courseId/live-status", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const courseId = Number(req.params.courseId);
    const isLive = req.body?.is_live;

    if (!courseId) return res.status(400).json({ error: "Valid courseId is required" });
    if (typeof isLive !== "boolean") return res.status(400).json({ error: "is_live must be true or false" });

    const courseResult = await pool.query(
      `SELECT id, title, teacher_id, master_course_id, section_code, is_live FROM courses WHERE id = $1 LIMIT 1`,
      [courseId]
    );
    const course = courseResult.rows[0];
    if (!course) return res.status(404).json({ error: "Course section not found" });

    if (String(req.user?.role || "").toLowerCase() === "teacher") {
      const accessResult = await pool.query(
        `SELECT 1
         FROM courses section_course
         LEFT JOIN course_teachers direct_teacher
           ON direct_teacher.course_id = section_course.id AND direct_teacher.teacher_id = $2
         LEFT JOIN course_teachers master_teacher
           ON master_teacher.course_id = COALESCE(section_course.master_course_id, section_course.id)
          AND master_teacher.teacher_id = $2
         WHERE section_course.id = $1
           AND (section_course.teacher_id = $2 OR direct_teacher.id IS NOT NULL OR master_teacher.id IS NOT NULL)
         LIMIT 1`,
        [courseId, Number(req.user.id)]
      );
      if (accessResult.rows.length === 0) {
        return res.status(403).json({ error: "You are not assigned to this course section" });
      }
    }

    const activityResult = !isLive
      ? await pool.query(
          `SELECT COUNT(*)::int AS count
           FROM submissions s
           JOIN assignments a ON a.id = s.assignment_id
           WHERE a.class_id = COALESCE((SELECT master_course_id FROM courses WHERE id = $1), $1)`,
          [courseId]
        )
      : { rows: [{ count: 0 }] };

    const result = await pool.query(
      `UPDATE courses
       SET is_live = $2, access_updated_at = NOW(), access_updated_by = $3
       WHERE id = $1
       RETURNING id, title, master_course_id, section_code, is_live, access_updated_at, access_updated_by`,
      [courseId, isLive, Number(req.user.id)]
    );

    const updaterResult = await pool.query(
      `SELECT COALESCE(NULLIF(TRIM(CONCAT(first_name, ' ', last_name)), ''), email, '') AS name
       FROM users WHERE id = $1 LIMIT 1`,
      [Number(req.user.id)]
    );

    return res.json({
      success: true,
      course: {
        ...result.rows[0],
        access_updated_by_name: updaterResult.rows[0]?.name || "Current user",
      },
      existing_activity_count: Number(activityResult.rows[0]?.count || 0),
    });
  } catch (err) {
    console.error("PUT /api/courses/:courseId/live-status failed:", err);
    return res.status(500).json({ error: "Failed to update section availability" });
  }
});

/* GET KDU CATEGORIES FOR COURSE */
app.get("/api/courses/:courseId/categories", authenticateJWT, requireRole("admin", "teacher", "student", "observer"), async (req, res) => {
  try {
    const requestedCourseId = Number(req.params.courseId);

    if (!requestedCourseId) {
      return res.status(400).json({ error: "Valid courseId required" });
    }
    if (!(await learnerCanAccessCourse(req, requestedCourseId))) {
      return res.status(403).json({ error: "This course section is not live yet" });
    }
    const courseId = await resolveContentCourseId(requestedCourseId);
    if (!courseId) return res.status(404).json({ error: "Course not found" });

    const result = await pool.query(
      `
      SELECT id, course_id, name, weight_percent, sort_order
      FROM course_categories
      WHERE course_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [courseId]
    );

    return res.json(result.rows);
  } catch (err) {
    console.error("GET categories failed:", err);
    return res.status(500).json({ error: "Failed to load categories" });
  }
});

/* UPDATE CATEGORY */

app.put("/api/categories/:categoryId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const categoryId = Number(req.params.categoryId);
    const { name, weight_percent } = req.body;

    if (!categoryId || !String(name || "").trim() || weight_percent === undefined) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const result = await pool.query(
      `
      UPDATE course_categories
      SET name = $1,
          weight_percent = $2
      WHERE id = $3
      RETURNING id, course_id, name, weight_percent
      `,
      [String(name).trim(), Number(weight_percent), categoryId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Category not found" });
    }

    return res.json(result.rows[0]);
  } catch (err) {
    console.error("PUT /api/categories/:categoryId failed:", err);
    return res.status(500).json({ error: "Failed to update category" });
  }
});


/* REORDER CATEGORY */
app.post("/api/categories/:categoryId/reorder", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    const categoryId = Number(req.params.categoryId);
    const direction = String(req.body.direction || "").trim().toLowerCase();

    if (!categoryId) {
      return res.status(400).json({ error: "Valid categoryId is required" });
    }

    if (!["up", "down"].includes(direction)) {
      return res.status(400).json({ error: "Direction must be up or down" });
    }

    await client.query("BEGIN");

    const currentResult = await client.query(
      `
      SELECT id, course_id, sort_order
      FROM course_categories
      WHERE id = $1
      LIMIT 1
      `,
      [categoryId]
    );

    if (currentResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Assessment pathway not found" });
    }

    const current = currentResult.rows[0];

    await client.query(
      `
      WITH ordered AS (
        SELECT
          id,
          ROW_NUMBER() OVER (ORDER BY sort_order ASC, id ASC) AS new_sort_order
        FROM course_categories
        WHERE course_id = $1
      )
      UPDATE course_categories cc
      SET sort_order = ordered.new_sort_order
      FROM ordered
      WHERE cc.id = ordered.id
      `,
      [current.course_id]
    );

    const refreshedCurrentResult = await client.query(
      `
      SELECT id, course_id, sort_order
      FROM course_categories
      WHERE id = $1
      LIMIT 1
      `,
      [categoryId]
    );

    const refreshedCurrent = refreshedCurrentResult.rows[0];

    const neighborResult = await client.query(
      direction === "up"
        ? `
          SELECT id, sort_order
          FROM course_categories
          WHERE course_id = $1
            AND sort_order < $2
          ORDER BY sort_order DESC, id DESC
          LIMIT 1
          `
        : `
          SELECT id, sort_order
          FROM course_categories
          WHERE course_id = $1
            AND sort_order > $2
          ORDER BY sort_order ASC, id ASC
          LIMIT 1
          `,
      [refreshedCurrent.course_id, refreshedCurrent.sort_order]
    );

    if (neighborResult.rows.length === 0) {
      await client.query("COMMIT");
      return res.json({
        success: true,
        moved: false,
        reason: direction === "up" ? "Already first" : "Already last",
      });
    }

    const neighbor = neighborResult.rows[0];

    await client.query(
      `
      UPDATE course_categories
      SET sort_order = CASE
        WHEN id = $1 THEN $4
        WHEN id = $3 THEN $2
        ELSE sort_order
      END
      WHERE id IN ($1, $3)
      `,
      [
        refreshedCurrent.id,
        refreshedCurrent.sort_order,
        neighbor.id,
        neighbor.sort_order,
      ]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      moved: true,
      category_id: refreshedCurrent.id,
      swapped_with_category_id: neighbor.id,
      direction,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/categories/:categoryId/reorder rollback failed:", rollbackErr);
    }

    console.error("POST /api/categories/:categoryId/reorder failed:", err);
    return res.status(500).json({ error: "Failed to reorder assessment pathway" });
  } finally {
    client.release();
  }
});


/* GET SUBCATEGORIES */
app.post("/api/courses/:courseId/categories", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    const requestedCourseId = Number(req.params.courseId);
    const name = String(req.body.name || "").trim();
    const weightPercent = Number(req.body.weight_percent || 0);
    const insertAfterCategoryId = req.body.insert_after_category_id
      ? Number(req.body.insert_after_category_id)
      : null;

    if (!requestedCourseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!name) {
      return res.status(400).json({ error: "Learning category name is required" });
    }

    if (!Number.isFinite(weightPercent) || weightPercent <= 0) {
      return res.status(400).json({ error: "Learning category weight must be greater than 0" });
    }

    await client.query("BEGIN");

    const courseId = await resolveContentCourseId(requestedCourseId, client);
    if (!courseId) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Course not found" });
    }

    const courseResult = await client.query(
      `
      SELECT id
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Course not found" });
    }

    let sortOrder = null;

    if (insertAfterCategoryId) {
      const sourceCategoryResult = await client.query(
        `
        SELECT id, sort_order
        FROM course_categories
        WHERE id = $1
          AND course_id = $2
        LIMIT 1
        `,
        [insertAfterCategoryId, courseId]
      );

      if (sourceCategoryResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Source assessment pathway not found" });
      }

      const sourceSortOrder = Number(sourceCategoryResult.rows[0].sort_order || 0);
      sortOrder = sourceSortOrder + 1;

      await client.query(
        `
        UPDATE course_categories
        SET sort_order = sort_order + 1
        WHERE course_id = $1
          AND sort_order >= $2
        `,
        [courseId, sortOrder]
      );
    } else {
      const sortResult = await client.query(
        `
        SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
        FROM course_categories
        WHERE course_id = $1
        `,
        [courseId]
      );

      sortOrder = Number(sortResult.rows[0]?.next_sort_order || 1);
    }

    const result = await client.query(
      `
      INSERT INTO course_categories (course_id, name, weight_percent, sort_order)
      VALUES ($1, $2, $3, $4)
      RETURNING id, course_id, name, weight_percent, sort_order
      `,
      [courseId, name, weightPercent, sortOrder]
    );

    const createdCategory = result.rows[0];

    const defaultEvidenceTiers = [
      ["Tier 1 — Practice / Foundational Evidence", 30, 1, 1],
      ["Tier 2 — Application / Developing Evidence", 35, 2, 2],
      ["Tier 3 — Mastery / Major Evidence", 35, 3, 3],
    ];

    for (const [tierName, tierWeight, tierLevel, tierSortOrder] of defaultEvidenceTiers) {
      await client.query(
        `
        INSERT INTO category_subcategories (
          course_category_id,
          name,
          weight_percent_of_parent,
          level_number,
          sort_order
        )
        VALUES ($1, $2, $3, $4, $5)
        `,
        [
          createdCategory.id,
          tierName,
          tierWeight,
          tierLevel,
          tierSortOrder,
        ]
      );
    }

    await client.query("COMMIT");

    return res.json({
      ...createdCategory,
      auto_created_evidence_tiers: defaultEvidenceTiers.length,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/courses/:courseId/categories rollback failed:", rollbackErr);
    }

    console.error("POST /api/courses/:courseId/categories failed:", err);
    return res.status(500).json({ error: "Failed to create learning category" });
  } finally {
    client.release();
  }
});


app.delete("/api/categories/:categoryId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  let client = null;
  try {
    const categoryId = Number(req.params.categoryId);

    if (!categoryId) {
      return res.status(400).json({ error: "Valid categoryId is required" });
    }

    client = await pool.connect();
    await client.query("BEGIN");

    const subcategoryResult = await client.query(
      `
      SELECT COUNT(*)::int AS tier_count
      FROM category_subcategories
      WHERE course_category_id = $1
      `,
      [categoryId]
    );

    const tierCount = Number(subcategoryResult.rows[0]?.tier_count || 0);

    const detachedAssignmentsResult = await client.query(
      `
      UPDATE assignments
      SET subcategory_id = NULL
      WHERE subcategory_id IN (
        SELECT id
        FROM category_subcategories
        WHERE course_category_id = $1
      )
      `,
      [categoryId]
    );

    const result = await client.query(
      `
      DELETE FROM course_categories
      WHERE id = $1
      RETURNING id, course_id, name
      `,
      [categoryId]
    );

    if (result.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Learning category not found" });
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      deleted: result.rows[0],
      deleted_tier_count: tierCount,
      detached_assignment_count: detachedAssignmentsResult.rowCount || 0,
    });
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("DELETE /api/categories/:categoryId failed:", err);
    return res.status(500).json({ error: "Failed to delete learning category" });
  } finally {
    if (client) client.release();
  }
});


app.put("/api/subcategories/:subcategoryId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const subcategoryId = Number(req.params.subcategoryId);
    const name = String(req.body.name || "").trim();
    const weightPercentOfParent = Number(req.body.weight_percent_of_parent || 0);
    const levelNumber =
      req.body.level_number === undefined || req.body.level_number === null || req.body.level_number === ""
        ? null
        : Number(req.body.level_number);

    if (!subcategoryId) {
      return res.status(400).json({ error: "Valid subcategoryId is required" });
    }

    if (!name) {
      return res.status(400).json({ error: "Evidence tier name is required" });
    }

    if (!Number.isFinite(weightPercentOfParent) || weightPercentOfParent <= 0) {
      return res.status(400).json({ error: "Evidence tier weight must be greater than 0" });
    }

    const result = await pool.query(
      `
      UPDATE category_subcategories
      SET name = $1,
          weight_percent_of_parent = $2,
          level_number = $3
      WHERE id = $4
      RETURNING id, course_category_id AS category_id, name, weight_percent_of_parent, level_number, sort_order
      `,
      [
        name,
        weightPercentOfParent,
        Number.isFinite(levelNumber) ? levelNumber : null,
        subcategoryId,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Evidence tier not found" });
    }

    return res.json(result.rows[0]);
  } catch (err) {
    console.error("PUT /api/subcategories/:subcategoryId failed:", err);
    return res.status(500).json({ error: "Failed to update evidence tier" });
  }
});


app.delete("/api/subcategories/:subcategoryId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const subcategoryId = Number(req.params.subcategoryId);

    if (!subcategoryId) {
      return res.status(400).json({ error: "Valid subcategoryId is required" });
    }

    const assignmentResult = await pool.query(
      `
      SELECT COUNT(*)::int AS assignment_count
      FROM assignments
      WHERE subcategory_id = $1
      `,
      [subcategoryId]
    );

    const assignmentCount = Number(assignmentResult.rows[0]?.assignment_count || 0);

    if (assignmentCount > 0) {
      return res.status(409).json({
        error: "Cannot delete this evidence tier because assignments are linked to it.",
        assignment_count: assignmentCount,
      });
    }

    const result = await pool.query(
      `
      DELETE FROM category_subcategories
      WHERE id = $1
      RETURNING id, course_category_id AS category_id, name
      `,
      [subcategoryId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Evidence tier not found" });
    }

    return res.json({
      success: true,
      deleted: result.rows[0],
    });
  } catch (err) {
    console.error("DELETE /api/subcategories/:subcategoryId failed:", err);
    return res.status(500).json({ error: "Failed to delete evidence tier" });
  }
});


app.post("/api/categories/:categoryId/subcategories", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const categoryId = Number(req.params.categoryId);
    const name = String(req.body.name || "").trim();
    const weightPercentOfParent = Number(req.body.weight_percent_of_parent || 0);
    const levelNumber = req.body.level_number === undefined || req.body.level_number === null || req.body.level_number === ""
      ? null
      : Number(req.body.level_number);

    if (!categoryId) {
      return res.status(400).json({ error: "Valid categoryId is required" });
    }

    if (!name) {
      return res.status(400).json({ error: "Evidence tier name is required" });
    }

    if (!Number.isFinite(weightPercentOfParent) || weightPercentOfParent <= 0) {
      return res.status(400).json({ error: "Evidence tier weight must be greater than 0" });
    }

    const categoryResult = await pool.query(
      `
      SELECT id
      FROM course_categories
      WHERE id = $1
      LIMIT 1
      `,
      [categoryId]
    );

    if (categoryResult.rows.length === 0) {
      return res.status(404).json({ error: "Learning category not found" });
    }

    const sortResult = await pool.query(
      `
      SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
      FROM category_subcategories
      WHERE course_category_id = $1
      `,
      [categoryId]
    );

    const sortOrder = Number(sortResult.rows[0]?.next_sort_order || 1);

    const result = await pool.query(
      `
      INSERT INTO category_subcategories (
        course_category_id,
        name,
        weight_percent_of_parent,
        level_number,
        sort_order
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id, course_category_id AS category_id, name, weight_percent_of_parent, level_number, sort_order
      `,
      [categoryId, name, weightPercentOfParent, Number.isFinite(levelNumber) ? levelNumber : null, sortOrder]
    );

    return res.json(result.rows[0]);
  } catch (err) {
    console.error("POST /api/categories/:categoryId/subcategories failed:", err);
    return res.status(500).json({ error: "Failed to create evidence tier" });
  }
});



app.post("/api/subcategories/:subcategoryId/reorder", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    const subcategoryId = Number(req.params.subcategoryId);
    const direction = String(req.body.direction || "").trim().toLowerCase();

    if (!subcategoryId) {
      return res.status(400).json({ error: "Valid subcategoryId is required" });
    }

    if (!["up", "down"].includes(direction)) {
      return res.status(400).json({ error: "Direction must be up or down" });
    }

    await client.query("BEGIN");

    const currentResult = await client.query(
      `
      SELECT id, course_category_id, sort_order
      FROM category_subcategories
      WHERE id = $1
      LIMIT 1
      `,
      [subcategoryId]
    );

    if (currentResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Evidence tier not found" });
    }

    const current = currentResult.rows[0];

    await client.query(
      `
      WITH ordered AS (
        SELECT
          id,
          ROW_NUMBER() OVER (ORDER BY sort_order ASC, id ASC) AS new_sort_order
        FROM category_subcategories
        WHERE course_category_id = $1
      )
      UPDATE category_subcategories cs
      SET sort_order = ordered.new_sort_order
      FROM ordered
      WHERE cs.id = ordered.id
      `,
      [current.course_category_id]
    );

    const refreshedCurrentResult = await client.query(
      `
      SELECT id, course_category_id, sort_order
      FROM category_subcategories
      WHERE id = $1
      LIMIT 1
      `,
      [subcategoryId]
    );

    const refreshedCurrent = refreshedCurrentResult.rows[0];

    const neighborResult = await client.query(
      direction === "up"
        ? `
          SELECT id, sort_order
          FROM category_subcategories
          WHERE course_category_id = $1
            AND sort_order < $2
          ORDER BY sort_order DESC, id DESC
          LIMIT 1
          `
        : `
          SELECT id, sort_order
          FROM category_subcategories
          WHERE course_category_id = $1
            AND sort_order > $2
          ORDER BY sort_order ASC, id ASC
          LIMIT 1
          `,
      [refreshedCurrent.course_category_id, refreshedCurrent.sort_order]
    );

    if (neighborResult.rows.length === 0) {
      await client.query("COMMIT");
      return res.json({
        success: true,
        moved: false,
        reason: direction === "up" ? "Already first" : "Already last",
      });
    }

    const neighbor = neighborResult.rows[0];

    await client.query(
      `
      UPDATE category_subcategories
      SET sort_order = CASE
        WHEN id = $1 THEN $4
        WHEN id = $3 THEN $2
        ELSE sort_order
      END
      WHERE id IN ($1, $3)
      `,
      [
        refreshedCurrent.id,
        refreshedCurrent.sort_order,
        neighbor.id,
        neighbor.sort_order,
      ]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      moved: true,
      subcategory_id: refreshedCurrent.id,
      swapped_with_subcategory_id: neighbor.id,
      direction,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/subcategories/:subcategoryId/reorder rollback failed:", rollbackErr);
    }

    console.error("POST /api/subcategories/:subcategoryId/reorder failed:", err);
    return res.status(500).json({ error: "Failed to reorder evidence tier" });
  } finally {
    client.release();
  }
});


app.get("/api/categories/:categoryId/subcategories", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const categoryId = Number(req.params.categoryId);

    if (!categoryId) {
      return res.status(400).json({ error: "Valid categoryId required" });
    }

    const result = await pool.query(
      `
      SELECT
        id,
        course_category_id AS category_id,
        name,
        weight_percent_of_parent,
        level_number,
        sort_order
      FROM category_subcategories
      WHERE course_category_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [categoryId]
    );

    return res.json(result.rows);
  } catch (err) {
    console.error("GET subcategories failed:", err);
    return res.status(500).json({ error: "Failed to load subcategories" });
  }
});

/* GET ASSIGNMENTS */
app.get("/api/assignments", authenticateJWT, requireRole("admin", "teacher", "student", "observer"), async (req, res) => {
  try {
    const viewerRole = String(req.user?.role || "").toLowerCase();
    const learnerFilter = viewerRole === "student"
      ? `AND a.is_published = TRUE
         AND (a.available_from IS NULL OR a.available_from <= NOW())
         AND EXISTS (
           SELECT 1 FROM class_enrollments ce
           JOIN courses section_course ON section_course.id = ce.class_id
           WHERE ce.student_user_id = $1
             AND section_course.is_live = TRUE
             AND COALESCE(section_course.master_course_id, section_course.id) = a.class_id
             AND (a.cohort_id IS NULL OR ce.class_id = a.cohort_id)
         )`
      : viewerRole === "observer"
        ? `AND a.is_published = TRUE
           AND (a.available_from IS NULL OR a.available_from <= NOW())
           AND EXISTS (
             SELECT 1 FROM observer_student_links osl
             JOIN class_enrollments ce ON ce.student_user_id = osl.student_user_id
             JOIN courses section_course ON section_course.id = ce.class_id
             WHERE osl.observer_user_id = $1
               AND section_course.is_live = TRUE
               AND COALESCE(section_course.master_course_id, section_course.id) = a.class_id
             AND (a.cohort_id IS NULL OR ce.class_id = a.cohort_id)
           )`
        : "";
    const learnerParams = ["student", "observer"].includes(viewerRole) ? [Number(req.user.id)] : [];
    await ensureAssignmentRuntimeColumns();

    await pool.query(`
      WITH ordered AS (
        SELECT
          id,
          ROW_NUMBER() OVER (PARTITION BY class_id ORDER BY COALESCE(sort_order, id), id) AS new_sort_order
        FROM assignments
      )
      UPDATE assignments a
      SET sort_order = ordered.new_sort_order
      FROM ordered
      WHERE a.id = ordered.id
        AND a.sort_order IS NULL
    `);

    const result = await pool.query(`
      SELECT
        a.*,
        cs.name AS subcategory_name,
        cc.name AS category_name,
        cc.weight_percent AS category_weight_percent,
        cs.weight_percent_of_parent,
        COUNT(s.id)::INTEGER AS submission_count,
        COUNT(s.id) FILTER (
          WHERE s.score IS NOT NULL
             OR NULLIF(TRIM(COALESCE(s.grade, '')), '') IS NOT NULL
             OR s.rubric_selection IS NOT NULL
        )::INTEGER AS graded_count,
        (
          COUNT(s.id) -
          COUNT(s.id) FILTER (
            WHERE s.score IS NOT NULL
               OR NULLIF(TRIM(COALESCE(s.grade, '')), '') IS NOT NULL
               OR s.rubric_selection IS NOT NULL
          )
        )::INTEGER AS ungraded_count
      FROM assignments a
      LEFT JOIN LATERAL (
        SELECT
          cs_inner.*
        FROM category_subcategories cs_inner
        LEFT JOIN course_categories cc_inner
          ON cc_inner.id = cs_inner.course_category_id
        WHERE cs_inner.id = a.subcategory_id
        ORDER BY
          CASE WHEN cc_inner.course_id = a.class_id THEN 0 ELSE 1 END,
          cs_inner.course_category_id ASC,
          cs_inner.id ASC
        LIMIT 1
      ) cs ON true
      LEFT JOIN course_categories cc
        ON cc.id = cs.course_category_id
      LEFT JOIN submissions s
        ON s.assignment_id = a.id
      WHERE COALESCE(a.source_type, 'assignment') <> 'assessment'
      ${learnerFilter}
      GROUP BY
        a.id,
        cs.name,
        cc.name,
        cc.weight_percent,
        cs.weight_percent_of_parent
      ORDER BY a.class_id ASC, a.sort_order ASC, a.id ASC
    `, learnerParams);

    return res.json(
      result.rows.map((assignment) => ({
        ...assignment,
        calculated_weight:
          assignment.category_weight_percent !== null &&
          assignment.category_weight_percent !== undefined &&
          assignment.weight_percent_of_parent !== null &&
          assignment.weight_percent_of_parent !== undefined
            ? (Number(assignment.category_weight_percent) *
                Number(assignment.weight_percent_of_parent)) /
              100
            : null,
      }))
    );
  } catch (err) {
    console.error("GET assignments failed:", err);
    return res.status(500).json({ error: "Failed to load assignments" });
  }
});

async function getObserverStudents(observerEmail) {
  const directory = await loadHomeroomDirectory(pool, observerEmail);
  if (directory) return directory;
  const linkedStudentsResult = await pool.query(
    `
    SELECT
      u.id AS student_user_id,
      CONCAT(u.first_name, ' ', u.last_name) AS student_name,
      u.email AS student_email,
      u.student_id,
      u.parent_email,
      c.id AS class_id,
      c.title AS class_name,
      course_teacher.id AS teacher_user_id,
      COALESCE(
        NULLIF(TRIM(CONCAT(course_teacher.first_name, ' ', course_teacher.last_name)), ''),
        course_teacher.name,
        course_teacher.email,
        ''
      ) AS teacher_name,
      course_teacher.email AS teacher_email
    FROM observer_student_links osl
    JOIN users observer_user
      ON observer_user.id = osl.observer_user_id
    JOIN users u
      ON u.id = osl.student_user_id
    LEFT JOIN class_enrollments ce
      ON ce.student_user_id = u.id
    LEFT JOIN courses c
      ON c.id = ce.class_id
    LEFT JOIN users course_teacher
      ON course_teacher.id = c.teacher_id
    WHERE LOWER(observer_user.email) = $1
      AND LOWER(COALESCE(u.role, '')) = 'student'
      AND c.is_live = TRUE
    ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC, c.title ASC
    `,
    [observerEmail]
  );

  if (linkedStudentsResult.rows.length > 0) {
    return {
      source: "observer_student_links",
      rows: linkedStudentsResult.rows,
      studentUserIds: [...new Set(linkedStudentsResult.rows.map((row) => row.student_user_id).filter(Boolean))],
    };
  }

  const parentEmailStudentsResult = await pool.query(
    `
    SELECT
      u.id AS student_user_id,
      CONCAT(u.first_name, ' ', u.last_name) AS student_name,
      u.email AS student_email,
      u.student_id,
      u.parent_email,
      c.id AS class_id,
      c.title AS class_name,
      course_teacher.id AS teacher_user_id,
      COALESCE(
        NULLIF(TRIM(CONCAT(course_teacher.first_name, ' ', course_teacher.last_name)), ''),
        course_teacher.name,
        course_teacher.email,
        ''
      ) AS teacher_name,
      course_teacher.email AS teacher_email
    FROM users u
    LEFT JOIN class_enrollments ce
      ON ce.student_user_id = u.id
    LEFT JOIN courses c
      ON c.id = ce.class_id
    LEFT JOIN users course_teacher
      ON course_teacher.id = c.teacher_id
    WHERE LOWER(COALESCE(u.parent_email, '')) = $1
      AND LOWER(COALESCE(u.role, '')) = 'student'
      AND c.is_live = TRUE
    ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC, c.title ASC
    `,
    [observerEmail]
  );

  if (parentEmailStudentsResult.rows.length > 0) {
    return {
      source: "parent_email",
      rows: parentEmailStudentsResult.rows,
      studentUserIds: [...new Set(parentEmailStudentsResult.rows.map((row) => row.student_user_id).filter(Boolean))],
    };
  }

  return {
    source: "no_links",
    rows: [],
    studentUserIds: [],
  };
}


/* Homeroom viewing and selection share the complete school directory. */
const homeroomRosterHandlers = require('./homeroomRosterRoutes').createHomeroomRosterHandlers({pool,ensureStudentInfoColumns});
app.get('/api/observers/:email/grade-roster',authenticateJWT,requireRole('admin','observer'),homeroomRosterHandlers.list);
app.post('/api/observers/:email/grade-roster-links',authenticateJWT,requireRole('admin','observer'),homeroomRosterHandlers.save);

app.get("/api/observers/:email/dashboard", authenticateJWT, requireRole("admin", "observer", "parent"), async (req, res) => {
  try {
    await ensureStudentInfoColumns();

    const observerEmail = String(req.params.email || "").trim().toLowerCase();

    if (!observerEmail) {
      return res.status(400).json({ error: "Observer email is required" });
    }

    if (String(req.user.role).toLowerCase() !== "admin" &&
        String(req.user.email || "").trim().toLowerCase() !== observerEmail) {
      return res.status(403).json({ error: "You can only view your own linked students" });
    }

    const observerResult = await pool.query(
      `
      SELECT
        u.id,
        CONCAT(u.first_name, ' ', u.last_name) AS name,
        u.email,
        u.role,
        COALESCE(
          CASE WHEN LOWER(TRIM(u.observer_relationship)) = 'chinese_homeroom_teacher'
            THEN 'chinese_homeroom_teacher' END,
          MAX(CASE WHEN osl.relationship = 'chinese_homeroom_teacher' THEN 'chinese_homeroom_teacher' END),
          MAX(osl.relationship),
          NULLIF(LOWER(TRIM(u.observer_relationship)), ''),
          'observer'
        ) AS relationship
      FROM users u
      LEFT JOIN observer_student_links osl
        ON osl.observer_user_id = u.id
      WHERE LOWER(u.email) = $1
      GROUP BY u.id, u.first_name, u.last_name, u.email, u.role, u.observer_relationship
      LIMIT 1
      `,
      [observerEmail]
    );

    const observerStudents = await getObserverStudents(observerEmail);
    const studentsResult = { rows: observerStudents.rows };

    let submissionsResult = { rows: [] };

    if (observerStudents.studentUserIds.length > 0) {
      submissionsResult = await pool.query(
        `
        SELECT
          s.id,
          s.assignment_id,
          a.title AS assignment_title,
          c.id AS class_id,
          c.title AS class_name,
          CONCAT(u.first_name, ' ', u.last_name) AS student_name,
          u.email AS student_email,
          s.content,
          s.score,
          s.grade,
          s.feedback,
          COALESCE(
            json_agg(
              json_build_object(
                'id', sa.id,
                'file_name', sa.original_name,
                'file_path', sa.file_path
              )
            ) FILTER (WHERE sa.id IS NOT NULL),
            '[]'
          ) AS files
        FROM users u
        JOIN submissions s
          ON s.student_id = u.id
        JOIN assignments a
          ON a.id = s.assignment_id
        LEFT JOIN courses c
          ON c.id = a.class_id
        LEFT JOIN submission_attachments sa
          ON sa.submission_id = s.id
        WHERE u.id = ANY($1::int[])
          AND LOWER(COALESCE(u.role, '')) = 'student'
          AND (a.available_from IS NULL OR a.available_from <= NOW())
          AND EXISTS (
            SELECT 1
            FROM class_enrollments live_enrollment
            JOIN courses live_section ON live_section.id = live_enrollment.class_id
            WHERE live_enrollment.student_user_id = u.id
              AND live_section.is_live = TRUE
              AND COALESCE(live_section.master_course_id, live_section.id) = a.class_id
          )
        GROUP BY
          s.id,
          s.assignment_id,
          a.title,
          c.id,
          c.title,
          u.first_name,
          u.last_name,
          u.email,
          s.content
        ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC, c.title ASC, a.title ASC
        `,
        [observerStudents.studentUserIds]
      );
    }

    if (submissionsResult.rows.length === 0 && observerStudents.source === "grade_11_fallback") {
      submissionsResult = await pool.query(
        `
        SELECT
          s.id,
          s.assignment_id,
          a.title AS assignment_title,
          c.id AS class_id,
          c.title AS class_name,
          COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), ''), ms.display_name) AS student_name,
          COALESCE(u.email, ms.student_email) AS student_email,
          s.content,
          u.first_name,
          u.last_name,
          COALESCE(
            json_agg(
              json_build_object(
                'id', sa.id,
                'file_name', sa.original_name,
                'file_path', sa.file_path
              )
            ) FILTER (WHERE sa.id IS NOT NULL),
            '[]'
          ) AS files
        FROM master_students ms
        LEFT JOIN users u
          ON LOWER(u.email) = LOWER(ms.student_email)
         AND LOWER(COALESCE(u.role, '')) = 'student'
        JOIN submissions s
          ON s.student_id = u.id
        JOIN assignments a
          ON a.id = s.assignment_id
        LEFT JOIN courses c
          ON c.id = a.class_id
        LEFT JOIN submission_attachments sa
          ON sa.submission_id = s.id
        WHERE TRIM(ms.current_grade::TEXT) = '11'
          AND COALESCE(ms.student_email, '') <> ''
          AND (a.available_from IS NULL OR a.available_from <= NOW())
          AND EXISTS (
            SELECT 1
            FROM class_enrollments live_enrollment
            JOIN courses live_section ON live_section.id = live_enrollment.class_id
            WHERE live_enrollment.student_user_id = u.id
              AND live_section.is_live = TRUE
              AND COALESCE(live_section.master_course_id, live_section.id) = a.class_id
          )
        GROUP BY
          s.id,
          s.assignment_id,
          a.title,
          c.id,
          c.title,
          u.first_name,
          u.last_name,
          u.email,
          ms.display_name,
          ms.student_email,
          s.content,
          u.first_name,
          u.last_name
        ORDER BY COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), ''), ms.display_name) ASC, c.title ASC, a.title ASC
        `
      );
    }

    return res.json({
      observer: observerResult.rows[0] || {
        email: observerEmail,
        name: "Homeroom Observer",
        role: "observer",
        relationship: "Homeroom Observer",
      },
      students: studentsResult.rows,
      submissions: submissionsResult.rows,
    });
  } catch (err) {
    console.error("GET /api/observers/:email/dashboard failed:", err);
    return res.status(500).json({ error: "Failed to load observer dashboard" });
  }
});


// Change the audience without copying or deleting existing work.
app.patch('/api/assignments/:assignmentId/cohort', authenticateJWT, requireRole('admin','teacher'), async (req,res) => {
  try {
    const id=Number(req.params.assignmentId);
    const assignment=(await pool.query('SELECT id,class_id FROM assignments WHERE id=$1',[id])).rows[0];
    if(!assignment)return res.status(404).json({error:'Assignment not found.'});
    const access=await authorizeCourseModuleAccess(req,assignment.class_id);
    if(!access.allowed)return res.status(access.status).json({error:'Assignment unavailable.'});
    if(!Object.prototype.hasOwnProperty.call(req.body,'cohort_id'))return res.status(400).json({error:'Choose an assignment audience.'});
    const cohortId=await resolveAssignmentCohort(pool,assignment.class_id,assignment.class_id,req.body);
    const result=await pool.query('UPDATE assignments SET cohort_id=$1,updated_at=NOW() WHERE id=$2 RETURNING *',[cohortId,id]);
    return res.json(result.rows[0]);
  }catch(error){console.error('Assignment cohort:',error);return res.status(error.status||500).json({error:error.status?error.message:'Could not save assignment audience.'});}
});

app.get('/api/classes/:classId/assignment-counts', authenticateJWT, requireRole('admin','teacher'), async (req,res) => {
  try {
    const classId=Number(req.params.classId);
    const access=await authorizeCourseModuleAccess(req,classId);
    if(!access.allowed)return res.status(access.status).json({error:'Class unavailable.'});
    const roster=await loadGradingRoster(pool,access.courseId,req.query.scope==='all'?'all':classId);
    const ids=roster.students.map(s=>Number(s.student_user_id));
    const result=await pool.query(`SELECT a.id, a.submission_required,
      (SELECT COUNT(DISTINCT ce.student_user_id)::integer FROM class_enrollments ce
       WHERE ce.student_user_id=ANY($2::integer[]) AND (a.cohort_id IS NULL OR ce.class_id=a.cohort_id)) AS roster_count,
      COUNT(s.id)::integer AS submission_count,
      COUNT(s.id) FILTER (WHERE s.score IS NOT NULL OR NULLIF(TRIM(COALESCE(s.grade,'')),'') IS NOT NULL OR s.rubric_selection->>'excused'='true')::integer AS graded_count
      FROM assignments a
      LEFT JOIN LATERAL (
        SELECT DISTINCT ON (u.id) sub.* FROM users u JOIN submissions sub
        ON sub.student_id=u.id OR LOWER(sub.student_email)=LOWER(u.email)
        WHERE u.id=ANY($2::integer[]) AND sub.assignment_id=a.id
        AND (a.cohort_id IS NULL OR EXISTS(SELECT 1 FROM class_enrollments audience WHERE audience.student_user_id=u.id AND audience.class_id=a.cohort_id))
        AND (NULLIF(TRIM(COALESCE(sub.content,'')),'') IS NOT NULL OR sub.score IS NOT NULL
          OR NULLIF(TRIM(COALESCE(sub.grade,'')),'') IS NOT NULL
          OR EXISTS(SELECT 1 FROM submission_attachments sa WHERE sa.submission_id=sub.id))
        ORDER BY u.id,sub.id DESC
      ) s ON TRUE
      WHERE a.class_id=$1 AND ($3::INTEGER IS NULL OR a.cohort_id IS NULL OR a.cohort_id=$3) AND COALESCE(a.source_type,'assignment')<>'assessment'
      GROUP BY a.id`,[access.courseId,ids,req.query.scope==='all'?null:classId]);
    res.json({class_id:classId,roster_count:ids.length,assignments:result.rows.map(r=>({...r,ungraded_count:r.submission_count-r.graded_count,not_submitted_count:r.submission_required===false?0:Math.max(r.roster_count-r.submission_count,0)}))});
  }catch(error){console.error('Class assignment counts:',error);res.status(error.status||500).json({error:'Could not load class submission counts.'});}
});

/* CREATE ASSIGNMENT */
app.post("/api/assignments", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureAssignmentRuntimeColumns();
    await assignmentAttempts.ensure();
    const maxAttempts=parseAssignmentAttemptLimit(req.body.max_attempts);

    await ensureAssignmentTimeZones(pool);
    const { class_id, teacher_id, title, description, available_from, due_date, subcategory_id } = req.body;
    const isPublished = req.body.is_published === true;
    const submissionRequired = req.body.submission_required !== false;
    const pointsPossible = Number(req.body.points_possible ?? 100);

    if (!class_id || !title || !subcategory_id) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    if (!Number.isFinite(pointsPossible) || pointsPossible <= 0) {
      return res.status(400).json({ error: "Points Possible must be greater than 0" });
    }

    if ((available_from && Number.isNaN(Date.parse(available_from))) || (due_date && Number.isNaN(Date.parse(due_date)))) {
      return res.status(400).json({ error: "Available From and Due Date must be valid dates" });
    }

    if (available_from && due_date && new Date(available_from) > new Date(due_date)) {
      return res.status(400).json({ error: "Available From must be on or before the Due Date" });
    }

    const contentCourseId = await resolveContentCourseId(class_id);
    if (!contentCourseId) return res.status(404).json({ error: "Course not found" });
    const cohortId = await resolveAssignmentCohort(pool, contentCourseId, class_id, req.body);

    const sortResult = await pool.query(
      `
      SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
      FROM assignments
      WHERE class_id = $1
      `,
      [contentCourseId]
    );

    const sortOrder = Number(sortResult.rows[0]?.next_sort_order || 1);

    const result = await pool.query(
      `INSERT INTO assignments (class_id, teacher_id, title, description, points_possible, available_from, due_date, subcategory_id, is_published, sort_order, cohort_id, submission_required, scoring_method, max_attempts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING *`,
      [contentCourseId, teacher_id, title, description, pointsPossible, available_from || null, due_date || null, subcategory_id, isPublished, sortOrder, cohortId, submissionRequired, submissionRequired ? "rubric" : "single_score_kdu", maxAttempts]
    );

    return res.json(result.rows[0]);
  } catch (err) {
    console.error("POST assignment failed:", err);
    return res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to create assignment" });
  }
});


/* DUPLICATE ASSIGNMENT */
app.post("/api/assignments/:assignmentId/duplicate", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureAssignmentSectionTables();

    const assignmentId = Number(req.params.assignmentId);
    const requestedTitle = String(req.body.title || "").trim();

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    const sourceResult = await client.query(
      `
      SELECT
        id,
        title,
        class_id,
        cohort_id,
        teacher_id,
        title,
        description,
        points_possible,
        available_from,
        due_date,
        subcategory_id,
        is_published
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    if (sourceResult.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    const source = sourceResult.rows[0];
    const newTitle = requestedTitle || `${source.title} Copy`;

    await client.query("BEGIN");

    const newAssignmentResult = await client.query(
      `
      INSERT INTO assignments (
        class_id,
        cohort_id,
        teacher_id,
        title,
        description,
        points_possible,
        available_from,
        due_date,
        subcategory_id,
        is_published
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
      `,
      [
        source.class_id,
        source.cohort_id || null,
        source.teacher_id || null,
        newTitle,
        source.description || "",
        Number(source.points_possible || 100),
        source.available_from || null,
        source.due_date || null,
        source.subcategory_id || null,
        source.is_published === false ? false : true,
      ]
    );

    const newAssignment = newAssignmentResult.rows[0];
    const modeCopy = await client.query(`UPDATE assignments SET submission_required = original.submission_required, scoring_method = original.scoring_method, max_attempts = original.max_attempts FROM assignments original WHERE original.id=$1 AND assignments.id=$2 RETURNING assignments.*`, [assignmentId, newAssignment.id]);
    Object.assign(newAssignment, modeCopy.rows[0]);

    const sectionResult = await client.query(
      `
      SELECT
        section_name,
        competency_bucket,
        max_points,
        section_weight,
        sort_order
      FROM assignment_sections
      WHERE assignment_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [assignmentId]
    );

    let copiedSectionCount = 0;

    for (const section of sectionResult.rows) {
      await client.query(
        `
        INSERT INTO assignment_sections (
          assignment_id,
          section_name,
          competency_bucket,
          max_points,
          section_weight,
          sort_order
        )
        VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [
          newAssignment.id,
          section.section_name,
          section.competency_bucket,
          Number(section.max_points || 0),
          Number(section.section_weight || 1),
          Number(section.sort_order || 1),
        ]
      );

      copiedSectionCount += 1;
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      assignment: newAssignment,
      copied: {
        assignment_sections: copiedSectionCount,
      },
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/assignments/:assignmentId/duplicate rollback failed:", rollbackErr);
    }

    console.error("POST /api/assignments/:assignmentId/duplicate failed:", err);
    return res.status(500).json({ error: "Failed to duplicate assignment" });
  } finally {
    client.release();
  }
});





/* REORDER ASSIGNMENT */
app.post("/api/assignments/:assignmentId/reorder", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    const assignmentId = Number(req.params.assignmentId);
    const direction = String(req.body.direction || "").trim().toLowerCase();

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (!["up", "down"].includes(direction)) {
      return res.status(400).json({ error: "Direction must be up or down" });
    }

    await client.query("BEGIN");

    await ensureAssignmentRuntimeColumns();

    const currentResult = await client.query(
      `
      SELECT id, class_id, sort_order
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    if (currentResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Assignment not found" });
    }

    const current = currentResult.rows[0];

    await client.query(
      `
      WITH ordered AS (
        SELECT
          id,
          ROW_NUMBER() OVER (ORDER BY COALESCE(sort_order, id), id) AS new_sort_order
        FROM assignments
        WHERE class_id = $1
      )
      UPDATE assignments a
      SET sort_order = ordered.new_sort_order
      FROM ordered
      WHERE a.id = ordered.id
      `,
      [current.class_id]
    );

    const refreshedCurrentResult = await client.query(
      `
      SELECT id, class_id, sort_order
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    const refreshedCurrent = refreshedCurrentResult.rows[0];

    const neighborResult = await client.query(
      direction === "up"
        ? `
          SELECT id, sort_order
          FROM assignments
          WHERE class_id = $1
            AND sort_order < $2
          ORDER BY sort_order DESC, id DESC
          LIMIT 1
          `
        : `
          SELECT id, sort_order
          FROM assignments
          WHERE class_id = $1
            AND sort_order > $2
          ORDER BY sort_order ASC, id ASC
          LIMIT 1
          `,
      [refreshedCurrent.class_id, refreshedCurrent.sort_order]
    );

    if (neighborResult.rows.length === 0) {
      await client.query("COMMIT");
      return res.json({
        success: true,
        moved: false,
        reason: direction === "up" ? "Already first" : "Already last",
      });
    }

    const neighbor = neighborResult.rows[0];

    await client.query(
      `
      UPDATE assignments
      SET sort_order = CASE
        WHEN id = $1 THEN $4
        WHEN id = $3 THEN $2
        ELSE sort_order
      END
      WHERE id IN ($1, $3)
      `,
      [
        refreshedCurrent.id,
        refreshedCurrent.sort_order,
        neighbor.id,
        neighbor.sort_order,
      ]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      moved: true,
      assignment_id: refreshedCurrent.id,
      swapped_with_assignment_id: neighbor.id,
      direction,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/assignments/:assignmentId/reorder rollback failed:", rollbackErr);
    }

    console.error("POST /api/assignments/:assignmentId/reorder failed:", err);
    return res.status(500).json({ error: "Failed to reorder assignment" });
  } finally {
    client.release();
  }
});


/* UPDATE ASSIGNMENT */
app.put("/api/assignments/:assignmentId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureAssignmentTimeZones(pool);
    await assignmentAttempts.ensure();
    const hasAttemptLimit=Object.hasOwn(req.body,"max_attempts");
    const maxAttempts=parseAssignmentAttemptLimit(req.body.max_attempts);
    const assignmentId = Number(req.params.assignmentId);
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const availableFrom = req.body.available_from || null;
    const dueDate = req.body.due_date || null;
    const isPublished = typeof req.body.is_published === "boolean" ? req.body.is_published : null;
    const pointsPossible = req.body.points_possible === undefined
      ? null
      : Number(req.body.points_possible);
    const subcategoryId = req.body.subcategory_id ? Number(req.body.subcategory_id) : null;

    const allowedScoringMethods = ["rubric", "raw_sections", "single_score_kdu", "teacher_designed_rubric_ho", "teacher_rubric_single_score"];
    const scoringMethod = allowedScoringMethods.includes(String(req.body.scoring_method || "").trim())
      ? String(req.body.scoring_method || "").trim()
      : "rubric";

    const singleScoreKnowPercent = Number(req.body.single_score_know_percent ?? 25);
    const singleScoreDoPercent = Number(req.body.single_score_do_percent ?? 50);
    const singleScoreUnderstandPercent = Number(req.body.single_score_understand_percent ?? 25);

    const singleScoreTotal =
      singleScoreKnowPercent + singleScoreDoPercent + singleScoreUnderstandPercent;

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (!title) {
      return res.status(400).json({ error: "Assignment title is required" });
    }

    if (pointsPossible !== null && (!Number.isFinite(pointsPossible) || pointsPossible <= 0)) {
      return res.status(400).json({ error: "Points Possible must be greater than 0" });
    }

    if ((availableFrom && Number.isNaN(Date.parse(availableFrom))) || (dueDate && Number.isNaN(Date.parse(dueDate)))) {
      return res.status(400).json({ error: "Available From and Due Date must be valid dates" });
    }

    if (availableFrom && dueDate && new Date(availableFrom) > new Date(dueDate)) {
      return res.status(400).json({ error: "Available From must be on or before the Due Date" });
    }

    if (
      Number.isNaN(singleScoreKnowPercent) ||
      Number.isNaN(singleScoreDoPercent) ||
      Number.isNaN(singleScoreUnderstandPercent) ||
      singleScoreKnowPercent < 0 ||
      singleScoreDoPercent < 0 ||
      singleScoreUnderstandPercent < 0
    ) {
      return res.status(400).json({ error: "Single Score KDU percentages must be valid positive numbers" });
    }

    if (Math.round(singleScoreTotal * 100) / 100 !== 100) {
      return res.status(400).json({ error: "Single Score KDU percentages must total 100%" });
    }

    const existingAssignmentResult = await pool.query(
      `
      SELECT subcategory_id
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    if (existingAssignmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    const finalSubcategoryId =
      subcategoryId || existingAssignmentResult.rows[0].subcategory_id;

    if (!finalSubcategoryId) {
      return res.status(400).json({ error: "Subcategory is required" });
    }

    const result = await pool.query(
      `
      UPDATE assignments
      SET title = $1,
          description = $2,
          available_from = $3,
          due_date = $4,
          subcategory_id = $5,
          scoring_method = $6,
          single_score_know_percent = $7,
          single_score_do_percent = $8,
          single_score_understand_percent = $9,
          is_published = COALESCE($10, is_published),
          points_possible = COALESCE($11, points_possible),
          submission_required = COALESCE($13, submission_required),
          max_attempts = CASE WHEN $14::boolean THEN $15::integer ELSE max_attempts END,
          updated_at = NOW()
      WHERE id = $12
      RETURNING *
      `,
      [
        title,
        description,
        availableFrom,
        dueDate,
        finalSubcategoryId,
        scoringMethod,
        singleScoreKnowPercent,
        singleScoreDoPercent,
        singleScoreUnderstandPercent,
        isPublished,
        pointsPossible,
        assignmentId,
        typeof req.body.submission_required === "boolean" ? req.body.submission_required : null,
        hasAttemptLimit,maxAttempts,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    const weightResult = await pool.query(
      `
      SELECT
        cc.weight_percent AS category_weight_percent,
        cs.weight_percent_of_parent
      FROM category_subcategories cs
      JOIN course_categories cc
        ON cc.id = cs.course_category_id
      WHERE cs.id = $1
      LIMIT 1
      `,
      [finalSubcategoryId]
    );

    let calculatedWeight = null;

    if (weightResult.rows.length > 0) {
      calculatedWeight =
        (Number(weightResult.rows[0].category_weight_percent) *
          Number(weightResult.rows[0].weight_percent_of_parent)) /
        100;
    }

    return res.json({
      ...result.rows[0],
      calculated_weight: calculatedWeight,
    });
  } catch (err) {
    console.error("PUT /api/assignments/:assignmentId failed:", err);
    return res.status(err.status||500).json({ error:err.status?err.message:"Failed to update assignment" });
  }
});

app.get("/api/assignments/:assignmentId/resources", authenticateJWT, async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    if (!assignmentId) return res.status(400).json({ error: "Valid assignmentId is required" });

    await ensureAssignmentResourceTables();
    await ensureCourseResourcesTable();
    const assignmentResult = await pool.query(
      `SELECT class_id FROM assignments WHERE id = $1 LIMIT 1`,
      [assignmentId]
    );
    if (!assignmentResult.rows.length) return res.status(404).json({ error: "Assignment not found" });
    const courseId = await resolveContentCourseId(assignmentResult.rows[0].class_id);
    const result = await pool.query(
      `SELECT * FROM assignment_resources WHERE assignment_id = $1 ORDER BY created_at ASC, id ASC`,
      [assignmentId]
    );
    const resources = await Promise.all(result.rows.map(async (resource) => {
      if (resource.resource_type !== "file" || String(resource.resource_url || "").startsWith("/course-resources/")) {
        return resource;
      }
      const repositoryResult = await pool.query(
        `SELECT stored_name
         FROM course_resources
         WHERE course_id = $1
           AND (stored_name = $2 OR LOWER(original_name) = LOWER($3))
         ORDER BY (stored_name = $2) DESC, created_at DESC, id DESC
         LIMIT 1`,
        [courseId, resource.stored_name || "", resource.original_name || resource.title || ""]
      );
      return repositoryResult.rows[0]
        ? { ...resource, resource_url: `/course-resources/${repositoryResult.rows[0].stored_name}` }
        : resource;
    }));
    return res.json({ resources });
  } catch (err) {
    console.error("GET assignment resources failed:", err);
    return res.status(500).json({ error: "Failed to load assignment resources" });
  }
});

app.post("/api/assignments/:assignmentId/resources", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    const resourceType = String(req.body.resource_type || "link").trim().toLowerCase();
    const title = String(req.body.title || "").trim();
    const resourceUrl = String(req.body.resource_url || "").trim();
    if (!assignmentId) return res.status(400).json({ error: "Valid assignmentId is required" });
    if (!["link", "video"].includes(resourceType)) return res.status(400).json({ error: "Resource type must be link or video" });
    if (!title || !resourceUrl) return res.status(400).json({ error: "A title and URL are required" });
    try {
      const parsedUrl = new URL(resourceUrl);
      if (!["http:", "https:"].includes(parsedUrl.protocol)) throw new Error("invalid");
    } catch {
      return res.status(400).json({ error: "Enter a valid http or https URL" });
    }

    await ensureAssignmentResourceTables();
    const result = await pool.query(
      `INSERT INTO assignment_resources (assignment_id, resource_type, title, resource_url)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [assignmentId, resourceType, title, resourceUrl]
    );
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("POST assignment resource failed:", err);
    return res.status(500).json({ error: "Failed to add assignment resource" });
  }
});

app.post("/api/assignments/:assignmentId/resources/file", authenticateJWT, requireRole("admin", "teacher"), handleSingleResourceUpload, async (req, res) => {
  let client;
  try {
    const assignmentId = Number(req.params.assignmentId);
    if (!assignmentId || !req.file) return res.status(400).json({ error: "Choose a file to upload" });
    const title = String(req.body.title || req.file.originalname || "Assignment file").trim();
    await ensureAssignmentResourceTables();
    const assignmentResult = await pool.query(`SELECT class_id FROM assignments WHERE id = $1`, [assignmentId]);
    if (!assignmentResult.rows.length) return res.status(404).json({ error: "Assignment not found" });
    const courseId = await resolveContentCourseId(assignmentResult.rows[0].class_id);
    client = await pool.connect();
    await client.query("BEGIN");
    const repositoryFile = await saveCourseResource(client, {
      courseId, originalName: req.file.originalname, mimeType: req.file.mimetype,
      fileData: await fs.promises.readFile(req.file.path), createdBy: req.user?.id,
    });
    const result = await client.query(
      `INSERT INTO assignment_resources
       (assignment_id, resource_type, title, resource_url, original_name, stored_name, file_path, mime_type, size_bytes)
       VALUES ($1, 'file', $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [assignmentId, title, repositoryFile.file_path, req.file.originalname, repositoryFile.stored_name, "", req.file.mimetype, req.file.size]
    );
    await client.query("COMMIT");
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("POST assignment resource file failed:", err);
    return res.status(500).json({ error: "Failed to upload assignment file" });
  } finally {
    if (client) client.release();
  }
});

app.post("/api/assignments/:assignmentId/resources/from-repository", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId || 0);
    const resourceId = Number(req.body?.resource_id || 0);
    const assignmentResult = await pool.query(`SELECT class_id FROM assignments WHERE id = $1`, [assignmentId]);
    if (!assignmentResult.rows.length) return res.status(404).json({ error: "Assignment not found" });
    const courseId = await resolveContentCourseId(assignmentResult.rows[0].class_id);
    const result = await pool.query(
      `INSERT INTO assignment_resources
         (assignment_id, resource_type, title, resource_url, original_name, stored_name, mime_type, size_bytes)
       SELECT $1, 'file', original_name, '/course-resources/' || stored_name,
              original_name, stored_name, mime_type, file_size
       FROM course_resources WHERE id = $2 AND course_id = $3 RETURNING *`,
      [assignmentId, resourceId, courseId]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Repository file not found" });
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Attach assignment repository file failed:", err);
    return res.status(500).json({ error: "Failed to attach repository file" });
  }
});

app.delete("/api/assignments/:assignmentId/resources/:resourceId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureAssignmentResourceTables();
    const result = await pool.query(
      `DELETE FROM assignment_resources WHERE id = $1 AND assignment_id = $2 RETURNING *`,
      [Number(req.params.resourceId), Number(req.params.assignmentId)]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Resource not found" });
    const resource = result.rows[0];
    if (resource.resource_type === "file" && resource.file_path) fs.unlink(resource.file_path, () => {});
    return res.json({ success: true, deleted: resource });
  } catch (err) {
    console.error("DELETE assignment resource failed:", err);
    return res.status(500).json({ error: "Failed to delete assignment resource" });
  }
});

/* DELETE ASSIGNMENT */
app.delete("/api/assignments/:assignmentId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    const result = await pool.query(
      `
      DELETE FROM assignments
      WHERE id = $1
      RETURNING *
      `,
      [assignmentId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    return res.json({
      success: true,
      deleted: result.rows[0],
    });
  } catch (err) {
    console.error("DELETE /api/assignments/:assignmentId failed:", err);
    return res.status(500).json({ error: "Failed to delete assignment" });
  }
});


/* Read-only attendance for an authenticated observer's linked student. */
app.get("/api/observers/:observerEmail/students/:studentEmail/courses/:courseId/attendance",
  authenticateJWT, requireRole("admin", "observer", "parent"),
  require("./observerAttendance").createObserverAttendanceHandler({ pool, getObserverStudents }));

/* GET STUDENT COURSE DASHBOARD V1 */
app.get(
  "/api/observers/:observerEmail/students/:studentEmail/courses/:courseId/dashboard",
  authenticateJWT,
  requireRole("admin", "observer", "parent"),
  async (req, res) => {
    try {
      const observerEmail = String(req.params.observerEmail || "").trim().toLowerCase();
      const studentEmail = String(req.params.studentEmail || "").trim().toLowerCase();
      const courseId = Number(req.params.courseId);

      if (!observerEmail || !studentEmail || !courseId) {
        return res.status(400).json({ error: "Valid observer, student, and course are required" });
      }

      if (String(req.user.role).toLowerCase() !== "admin" &&
          String(req.user.email || "").trim().toLowerCase() !== observerEmail) {
        return res.status(403).json({ error: "You can only view your own linked students" });
      }

      const linkedStudents = await getObserverStudents(observerEmail);
      const linkedCourse = linkedStudents.rows.some(
        (row) =>
          String(row.student_email || "").trim().toLowerCase() === studentEmail &&
          Number(row.class_id) === courseId
      );

      if (!linkedCourse) {
        return res.status(403).json({ error: "This student course is not linked to this observer" });
      }

      const contentCourseId = await resolveContentCourseId(courseId);
      if (!contentCourseId) {
        return res.status(404).json({ error: "Course not found" });
      }

      const [courseResult, assignmentsResult, submissionsResult, lessonsResult, groupsResult] = await Promise.all([
        pool.query(
          `SELECT c.*, COALESCE(shared.description, c.description) AS description,
                  COALESCE(c.master_course_id, c.id) AS content_course_id
           FROM courses c
           LEFT JOIN courses shared ON shared.id = COALESCE(c.master_course_id, c.id)
           WHERE c.id = $1 LIMIT 1`,
          [courseId]
        ),
        pool.query(
          `
          SELECT
            a.*,
            cc.id AS category_id,
            cs.name AS subcategory_name,
            cc.name AS category_name,
            cc.weight_percent AS category_weight_percent,
            cs.weight_percent_of_parent,
            ((cc.weight_percent * cs.weight_percent_of_parent) / 100.0) AS course_weight_percent
          FROM assignments a
          LEFT JOIN LATERAL (
            SELECT cs_inner.*
            FROM category_subcategories cs_inner
            LEFT JOIN course_categories cc_inner ON cc_inner.id = cs_inner.course_category_id
            WHERE cs_inner.id = a.subcategory_id
            ORDER BY CASE WHEN cc_inner.course_id = a.class_id THEN 0 ELSE 1 END,
              cs_inner.course_category_id ASC, cs_inner.id ASC
            LIMIT 1
          ) cs ON true
          LEFT JOIN course_categories cc ON cc.id = cs.course_category_id
          WHERE a.class_id = $1
            AND (a.cohort_id IS NULL OR a.cohort_id = $3)
            AND ($2::boolean OR (a.is_published = TRUE AND (a.available_from IS NULL OR a.available_from <= NOW())))
          ORDER BY COALESCE(a.sort_order, a.id), a.id
          `,
          [contentCourseId, String(req.user?.role || "").toLowerCase() === "admin", courseId]
        ),
        pool.query(
          `
          SELECT s.id, s.assignment_id, s.student_name, s.student_email, s.content,
            s.score, s.feedback, s.grade, s.rubric_selection,
            COALESCE(
              json_agg(
                json_build_object('id', sa.id, 'file_name', sa.original_name, 'file_path', sa.file_path)
              ) FILTER (WHERE sa.id IS NOT NULL), '[]'
            ) AS files
          FROM submissions s
          INNER JOIN assignments a ON a.id = s.assignment_id
          LEFT JOIN submission_attachments sa ON sa.submission_id = s.id
          WHERE a.class_id = $1 AND LOWER(s.student_email) = $2 AND (a.cohort_id IS NULL OR a.cohort_id=$3)
          GROUP BY s.id
          `,
          [contentCourseId, studentEmail, courseId]
        ),
        pool.query(
          `SELECT l.id, l.course_id, l.title, l.content, l.order_index, l.created_at, l.updated_at,
            COALESCE(
              (SELECT JSON_AGG(JSON_BUILD_OBJECT(
                'id', lf.id,
                'original_name', lf.original_name,
                'mime_type', lf.mime_type,
                'file_size', lf.file_size,
                'file_path', '/lesson-resources/' || lf.stored_name,
                'created_at', lf.created_at
              ) ORDER BY lf.id ASC)
               FROM lesson_files lf WHERE lf.lesson_id = l.id AND ((to_jsonb(lf)->>'cohort_id')::integer IS NULL OR (to_jsonb(lf)->>'cohort_id')::integer=$2)),
              '[]'::json
            ) AS files
           FROM lessons l WHERE l.course_id = $1 ORDER BY l.order_index ASC, l.id ASC`,
          [contentCourseId, courseId]
        ),
        pool.query(
          `
          SELECT
            cc.id AS category_id,
            cc.name AS category_name,
            cc.weight_percent AS category_weight_percent,
            cs.id AS subcategory_id,
            cs.name AS subcategory_name,
            cs.weight_percent_of_parent,
            ((cc.weight_percent * cs.weight_percent_of_parent) / 100.0) AS course_weight_percent
          FROM course_categories cc
          INNER JOIN category_subcategories cs ON cs.course_category_id = cc.id
          WHERE cc.course_id = $1
          ORDER BY cc.sort_order, cc.id, cs.sort_order, cs.id
          `,
          [contentCourseId]
        ),
      ]);

      if (courseResult.rows.length === 0) {
        return res.status(404).json({ error: "Course not found" });
      }

      const submissionsByAssignmentId = latestSubmissionByAssignment(submissionsResult.rows);
      const heldWork = await heldSubmissions.forCourse(contentCourseId, studentEmail);
    const declinedWork = await submissionDeadlines.declinesForCourse(contentCourseId, studentEmail);
      const submissionStatesByAssignmentId = {};
      assignmentsResult.rows.forEach((assignment) => {
        const submission = submissionsByAssignmentId[String(assignment.id)] || null;
        const hasSubmittedContent = Boolean(
          submission &&
            (String(submission.content || "").trim() ||
              (Array.isArray(submission.files) && submission.files.length > 0))
        );
        submissionStatesByAssignmentId[String(assignment.id)] = {
          assignment,
          submission,
          held_work: heldWork.filter(item => Number(item.assignment_id) === Number(assignment.id)),
          decline: declinedWork.find(item => Number(item.assignment_id) === Number(assignment.id)) || null,
        submission_status: assignment.submission_required === false ? "no_submission_required" : declinedWork.some(item => Number(item.assignment_id) === Number(assignment.id)) ? "declined" : heldWork.some(item => Number(item.assignment_id) === Number(assignment.id)) ? "awaiting_approval" : hasSubmittedContent ? "submitted" : "not_submitted",
        };
      });

      const parseRubricSelection = (value) => {
        if (!value) return {};
        if (typeof value === "object") return value;
        try {
          return JSON.parse(value);
        } catch {
          return {};
        }
      };

      const assignmentScores = assignmentsResult.rows.map((assignment) => {
        const submission = submissionsByAssignmentId[String(assignment.id)] || null;
        const scoreValue = submission?.score;
        const score = scoreValue === null || scoreValue === undefined || scoreValue === ""
          ? null
          : Number(scoreValue);
        return {
          assignment_id: assignment.id,
          assignment_title: assignment.title,
          due_date: assignment.due_date,
          category_id: assignment.category_id,
          category_name: assignment.category_name,
          subcategory_id: assignment.subcategory_id,
          subcategory_name: assignment.subcategory_name,
          course_weight_percent: Number(assignment.course_weight_percent || 0),
          score: Number.isFinite(score) ? score : null,
          grade: submission?.grade || null,
          feedback: submission?.feedback || "",
          rubric_selection: parseRubricSelection(submission?.rubric_selection),
          submission_status: submissionStatesByAssignmentId[String(assignment.id)]?.submission_status || "not_submitted",
        };
      });

      const scoresByGroup = new Map();
      assignmentScores.forEach((item) => {
        if (!item.subcategory_id || item.score === null) return;
        const key = String(item.subcategory_id);
        if (!scoresByGroup.has(key)) scoresByGroup.set(key, []);
        scoresByGroup.get(key).push(item.score);
      });

      let earnedCoursePoints = 0;
      let gradedWeightPercent = 0;
      const groupBreakdown = groupsResult.rows.map((group) => {
        const scores = scoresByGroup.get(String(group.subcategory_id)) || [];
        const averageScore = scores.length
          ? scores.reduce((sum, score) => sum + Number(score || 0), 0) / scores.length
          : null;
        const courseWeightPercent = Number(group.course_weight_percent || 0);
        const contribution = averageScore === null ? 0 : (averageScore * courseWeightPercent) / 100;
        if (averageScore !== null) {
          earnedCoursePoints += contribution;
          gradedWeightPercent += courseWeightPercent;
        }
        return {
          ...group,
          category_weight_percent: Number(group.category_weight_percent || 0),
          weight_percent_of_parent: Number(group.weight_percent_of_parent || 0),
          course_weight_percent: courseWeightPercent,
          assignment_count: assignmentScores.filter(
            (item) => String(item.subcategory_id || "") === String(group.subcategory_id)
          ).length,
          graded_assignment_count: scores.length,
          average_score: averageScore === null ? null : Number(averageScore.toFixed(2)),
          earned_course_points: Number(contribution.toFixed(2)),
        };
      });

      const kduBuckets = { KNOW: [], DO: [], UNDERSTAND: [] };
      assignmentScores.forEach((item) => {
        const rubric = item.rubric_selection || {};
        const values = {
          KNOW: rubric.KNOW ?? rubric.knowScore,
          DO: rubric.DO ?? rubric.doScore,
          UNDERSTAND: rubric.UNDERSTAND ?? rubric.understandScore,
        };
        Object.entries(values).forEach(([bucket, value]) => {
          const numericValue = Number(value);
          if (Number.isFinite(numericValue) && numericValue > 0) kduBuckets[bucket].push(numericValue);
        });
      });
      const kduSummary = Object.fromEntries(
        Object.entries(kduBuckets).map(([bucket, values]) => [
          bucket,
          values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
        ])
      );
      const currentPercent = gradedWeightPercent > 0
        ? (earnedCoursePoints / gradedWeightPercent) * 100
        : null;
      const proficiency = currentPercent === null
        ? null
        : currentPercent >= 86
          ? "Extending"
          : currentPercent >= 73
            ? "Proficient"
            : currentPercent >= 60
              ? "Developing"
              : "Emerging";

      let testSummary;
      try {
        testSummary = await loadObserverTestSummary(pool, {
          studentEmail, courseId, contentCourseId,
          assignmentIds: assignmentsResult.rows.map(assignment => assignment.id),
        });
      } catch (error) {
        console.error("Observer completed-test counts unavailable:", error.message);
        testSummary = {completed_tests: null, unavailable: true};
      }

      return res.json({
        course: courseResult.rows[0],
        test_summary: testSummary,
        assignments: assignmentsResult.rows,
        lessons: lessonsResult.rows,
        content_course_id: contentCourseId,
        submissionStatesByAssignmentId,
        gradebook: {
          assignment_scores: assignmentScores,
          group_breakdown: groupBreakdown,
          earned_course_points: Number(earnedCoursePoints.toFixed(2)),
          graded_weight_percent: Number(gradedWeightPercent.toFixed(2)),
          current_percent: currentPercent === null ? null : Number(currentPercent.toFixed(2)),
          proficiency,
          kdu_summary: kduSummary,
        },
      });
    } catch (err) {
      console.error("GET observer student course dashboard failed:", err);
      return res.status(500).json({ error: "Failed to load observer course view" });
    }
  }
);

app.get("/api/students/:studentEmail/courses/:courseId/dashboard", authenticateJWT, requireRole("admin", "teacher", "student"), async (req, res) => {
  try {
    await ensureTeacherAudioFeedbackTable();
    const studentEmail = String(req.params.studentEmail || "").trim().toLowerCase();
    const courseId = Number(req.params.courseId);

    if (!studentEmail) {
      return res.status(400).json({ error: "studentEmail is required" });
    }

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    const viewerRole = String(req.user?.role || "").trim().toLowerCase();
    const viewerEmail = String(req.user?.email || "").trim().toLowerCase();

    if (viewerRole === "student" && viewerEmail !== studentEmail) {
      return res.status(403).json({ error: "Students may only open their own dashboard" });
    }

    const courseResult = await pool.query(
      `
      SELECT c.*, COALESCE(shared.description, c.description) AS description,
             COALESCE(c.master_course_id, c.id) AS content_course_id
      FROM courses c
      LEFT JOIN courses shared ON shared.id = COALESCE(c.master_course_id, c.id)
      WHERE c.id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    if (viewerRole === "student") {
      const enrolled = await pool.query('SELECT 1 FROM class_enrollments WHERE student_user_id=$1 AND class_id=$2 LIMIT 1',[Number(req.user.id),courseId]);
      if (!enrolled.rows.length) return res.status(403).json({error:"You are not enrolled in this course section"});
    }

    if (viewerRole === "student" && courseResult.rows[0].is_live !== true) {
      return res.status(403).json({ error: "This course section is not live yet" });
    }

    if (viewerRole === "teacher") {
      const teacherCanViewCourse = shouldShowCourseForTeacher({
        email: viewerEmail,
        teacherId: Number(req.user?.id),
        course: courseResult.rows[0],
      });

      if (!teacherCanViewCourse) {
        return res.status(403).json({ error: "Teachers may only preview their assigned courses" });
      }

      const enrollmentResult = await pool.query(
        `
        SELECT 1
        FROM users u
        JOIN class_enrollments ce ON ce.student_user_id = u.id
        JOIN courses enrolled_course ON enrolled_course.id = ce.class_id
        WHERE LOWER(u.email) = $1
          AND (
            enrolled_course.id = $2
            OR enrolled_course.master_course_id = $2
            OR enrolled_course.id = COALESCE($3, $2)
          )
        LIMIT 1
        `,
        [studentEmail, courseId, courseResult.rows[0].master_course_id]
      );

      if (enrollmentResult.rows.length === 0) {
        return res.status(403).json({ error: "This student is not enrolled in the selected course" });
      }
    }

    const contentCourseId = Number(
      courseResult.rows[0].master_course_id || courseResult.rows[0].id
    );

    const assignmentsResult = await pool.query(
      `
      SELECT
        a.*,
        cs.name AS subcategory_name,
        cc.name AS category_name,
        cc.weight_percent AS category_weight_percent,
        cs.weight_percent_of_parent,
        ((cc.weight_percent * cs.weight_percent_of_parent) / 100.0) AS course_weight_percent
      FROM assignments a
      LEFT JOIN LATERAL (
        SELECT
          cs_inner.*
        FROM category_subcategories cs_inner
        LEFT JOIN course_categories cc_inner
          ON cc_inner.id = cs_inner.course_category_id
        WHERE cs_inner.id = a.subcategory_id
        ORDER BY
          CASE WHEN cc_inner.course_id = a.class_id THEN 0 ELSE 1 END,
          cs_inner.course_category_id ASC,
          cs_inner.id ASC
        LIMIT 1
      ) cs ON true
      LEFT JOIN course_categories cc
        ON cc.id = cs.course_category_id
      WHERE a.class_id = $1
        AND (a.cohort_id IS NULL OR a.cohort_id = $3)
        AND ($2::boolean OR (a.is_published = TRUE AND (a.available_from IS NULL OR a.available_from <= NOW())))
      ORDER BY COALESCE(a.sort_order, a.id), a.id
      `,
      [contentCourseId, viewerRole !== "student", courseId]
    );

    const submissionsResult = await pool.query(
      `
      SELECT
        s.id,
        s.assignment_id,
        s.student_name,
        s.student_email,
        s.content,
        s.score,
        s.feedback,
        s.grade,
        s.rubric_selection,
        (
          SELECT '/teacher-audio-feedback/' || taf.stored_name
          FROM teacher_audio_feedback taf
          WHERE taf.submission_id = s.id
          LIMIT 1
        ) AS audio_feedback_url,
        EXISTS (
          SELECT 1
          FROM submission_attachments sa
          WHERE sa.submission_id = s.id
        ) AS has_attachment
      FROM submissions s
      INNER JOIN assignments a
        ON a.id = s.assignment_id
      WHERE a.class_id = $1
        AND LOWER(s.student_email) = $2
        AND (a.cohort_id IS NULL OR a.cohort_id=$3)
      `,
      [contentCourseId, studentEmail, courseId]
    );

    // Students can only open published assignments, but a returned mark must
    // still count in the standing shown by the teacher gradebook and report.
    // Load the complete grading set separately so hiding a future assignment
    // never changes an already-calculated course mark.
    const standingAssignmentsResult = await pool.query(
      `
      SELECT a.id, a.subcategory_id, cs.name AS subcategory_name, cc.name AS category_name,
        ((cc.weight_percent * cs.weight_percent_of_parent) / 100.0) AS course_weight_percent
      FROM assignments a
      LEFT JOIN category_subcategories cs ON cs.id = a.subcategory_id
      LEFT JOIN course_categories cc ON cc.id = cs.course_category_id
      WHERE a.class_id = $1 AND (a.cohort_id IS NULL OR a.cohort_id = $2)
      ORDER BY a.id ASC
      `,
      [contentCourseId, courseId]
    );

    const standingGroupsResult = await pool.query(`
      SELECT cs.id AS subcategory_id, cs.name AS subcategory_name, cc.name AS category_name,
        ((cc.weight_percent * cs.weight_percent_of_parent) / 100.0) AS course_weight_percent
      FROM course_categories cc JOIN category_subcategories cs ON cs.course_category_id = cc.id
      WHERE cc.course_id = $1 ORDER BY cc.id, cs.id`, [contentCourseId]);

    const lessonsResult = await pool.query(
      `
      SELECT l.id, l.course_id, l.title, l.content, l.order_index, l.created_at, l.updated_at,
        COALESCE(
          (SELECT JSON_AGG(JSON_BUILD_OBJECT(
            'id', lf.id,
            'original_name', lf.original_name,
            'mime_type', lf.mime_type,
            'file_size', lf.file_size,
            'file_path', '/lesson-resources/' || lf.stored_name,
            'created_at', lf.created_at
          ) ORDER BY lf.id ASC)
           FROM lesson_files lf WHERE lf.lesson_id = l.id AND ((to_jsonb(lf)->>'cohort_id')::integer IS NULL OR (to_jsonb(lf)->>'cohort_id')::integer=$2)),
          '[]'::json
        ) AS files
      FROM lessons l
      WHERE l.course_id = $1
      ORDER BY l.order_index ASC, l.id ASC
      `,
      [contentCourseId, courseId]
    );

    const classResourcesResult = await pool.query(
      `
      SELECT id, course_id, original_name, mime_type, file_size, created_at,
             '/course-resources/' || stored_name AS file_path
      FROM course_resources
      WHERE course_id = $1
      ORDER BY created_at DESC, id DESC
      `,
      [contentCourseId]
    );

    const submissionsByAssignmentId = latestSubmissionByAssignment(submissionsResult.rows);

    const heldWork = await heldSubmissions.forCourse(contentCourseId, studentEmail);
    const declinedWork = await submissionDeadlines.declinesForCourse(contentCourseId, studentEmail);
    const submissionStatesByAssignmentId = {};
    assignmentsResult.rows.forEach((assignment) => {
      const assignmentId = String(assignment.id);
      const submission = submissionsByAssignmentId[assignmentId] || null;
      const hasSubmittedContent = Boolean(
        submission &&
          (String(submission.content || "").trim() || submission.has_attachment)
      );

      submissionStatesByAssignmentId[assignmentId] = {
        assignment,
        submission,
        held_work: heldWork.filter(item => Number(item.assignment_id) === Number(assignment.id)),
        decline: declinedWork.find(item => Number(item.assignment_id) === Number(assignment.id)) || null,
        submission_status: assignment.submission_required === false ? "no_submission_required" : declinedWork.some(item => Number(item.assignment_id) === Number(assignment.id)) ? "declined" : heldWork.some(item => Number(item.assignment_id) === Number(assignment.id)) ? "awaiting_approval" : hasSubmittedContent ? "submitted" : "not_submitted",
      };
    });

    // Keep the student-facing standing on exactly the same evidence-tier
    // calculation used by the teacher gradebook. A tier is weighted once,
    // then uses the average of its returned marks.
    const scoresByGroup = new Map();
    standingAssignmentsResult.rows.forEach((assignment) => {
      const score = submissionsByAssignmentId[String(assignment.id)]?.score;
      if (!assignment.subcategory_id || score === null || score === undefined || score === "" || !Number.isFinite(Number(score))) return;
      const key = String(assignment.subcategory_id);
      if (!scoresByGroup.has(key)) scoresByGroup.set(key, []);
      scoresByGroup.get(key).push(Number(score));
    });
    let earnedCoursePoints = 0;
    let gradedWeightPercent = 0;
    const groupBreakdown = new Map();
    standingAssignmentsResult.rows.forEach((assignment) => {
      const key = String(assignment.subcategory_id || "");
      if (groupBreakdown.has(key) || !scoresByGroup.has(key)) return;
      const scores = scoresByGroup.get(key);
      const weight = Number(assignment.course_weight_percent || 0);
      if (!Number.isFinite(weight) || weight <= 0) return;
      const average = scores.reduce((sum, value) => sum + value, 0) / scores.length;
      earnedCoursePoints += average * weight / 100;
      gradedWeightPercent += weight;
      groupBreakdown.set(key, { category_name: assignment.category_name, subcategory_name: assignment.subcategory_name, earned_course_points: Number((average * weight / 100).toFixed(2)), subcategory_id: assignment.subcategory_id, score_total: scores.reduce((sum, value) => sum + value, 0), graded_count: scores.length, average_score: Number(average.toFixed(2)), course_weight_percent: weight });
    });
    const currentPercent = gradedWeightPercent > 0
      ? Number((earnedCoursePoints / gradedWeightPercent * 100).toFixed(2))
      : null;

    return res.json({
      course: courseResult.rows[0],
      assignments: assignmentsResult.rows,
      lessons: lessonsResult.rows,
      class_resources: classResourcesResult.rows,
      content_course_id: contentCourseId,
      submissionStatesByAssignmentId,
      gradebook: {
        assessment_groups: standingGroupsResult.rows,
        group_breakdown: Array.from(groupBreakdown.values()),
        earned_course_points: Number(earnedCoursePoints.toFixed(2)),
        graded_weight_percent: Number(gradedWeightPercent.toFixed(2)),
        current_percent: currentPercent,
      },
    });
  } catch (err) {
    console.error("GET /api/students/:studentEmail/courses/:courseId/dashboard failed:", err);
    return res.status(500).json({ error: "Failed to load student course dashboard" });
  }
});

/* GET SINGLE STUDENT SUBMISSION FOR ASSIGNMENT */
app.get(
  "/api/assignments/:assignmentId/student-submission",
  authenticateJWT,
  requireRole("admin", "student"),
  async (req, res) => {
    try {
      await ensureTeacherAudioFeedbackTable();
      const assignmentId = Number(req.params.assignmentId);
      const studentEmail = String(req.user?.role === "student" ? req.user.email : req.query.student_email || "")
        .trim()
        .toLowerCase();

      if (!assignmentId) {
        return res.status(400).json({ error: "Valid assignmentId is required" });
      }

      if (!studentEmail) {
        return res.status(400).json({ error: "student_email is required" });
      }

      const assignmentResult = await pool.query(
        `
        SELECT id, submission_required, points_possible, cohort_id, class_id, title, description, available_from, due_date, subcategory_id, is_published
        FROM assignments
        WHERE id = $1
        LIMIT 1
        `,
        [assignmentId]
      );

      if (assignmentResult.rows.length === 0) {
        return res.status(404).json({ error: "Assignment not found" });
      }

      if (
        String(req.user?.role || "").toLowerCase() === "student" &&
        !assignmentIsAvailableToStudents(assignmentResult.rows[0])
      ) {
        return res.status(403).json({ error: "This assignment is not available yet" });
      }

      const studentResult = await pool.query(
        `SELECT id FROM users WHERE LOWER(email) = $1 AND role = 'student' LIMIT 1`,
        [studentEmail]
      );
      const studentUserId = Number(studentResult.rows[0]?.id || 0);

      if (
        String(req.user?.role || "").toLowerCase() === "student" &&
        !(await studentHasLiveCourseAccess(studentUserId, Number(assignmentResult.rows[0].class_id), assignmentResult.rows[0].cohort_id))
      ) {
        return res.status(403).json({ error: "This course section is not live yet" });
      }

      const submissionResult = await pool.query(
        `
        SELECT
          id,
          assignment_id,
          student_name,
          student_email,
          original_file_name,
          stored_file_name,
          file_path,
          content,
          score,
          feedback,
          grade,
          rubric_selection,
          (
            SELECT '/teacher-audio-feedback/' || taf.stored_name
            FROM teacher_audio_feedback taf
            WHERE taf.submission_id = submissions.id
            LIMIT 1
          ) AS audio_feedback_url,
          EXISTS (
            SELECT 1
            FROM submission_attachments sa
            WHERE sa.submission_id = submissions.id
          ) AS has_attachment
        FROM submissions
        WHERE assignment_id = $1
          AND (student_id = $2 OR LOWER(student_email) = $3)
        LIMIT 1
        `,
        [assignmentId, studentUserId, studentEmail]
      );

      const submission = submissionResult.rows[0] || null;
      const hasSubmittedContent = Boolean(
        submission &&
          (String(submission.content || "").trim() || submission.has_attachment)
      );

      const held = await heldSubmissions.pending(assignmentId, studentUserId);
      const decline = await submissionDeadlines.activeDecline(assignmentId, studentUserId);
      return res.json({
        decline,
        attempt_settings: await assignmentAttempts.publicState(assignmentId,studentUserId),
        held_work: held,
        assignment: assignmentResult.rows[0],
        submission,
        submission_status: assignmentResult.rows[0].submission_required === false ? "no_submission_required" : decline ? "declined" : held.length ? "awaiting_approval" : hasSubmittedContent ? "submitted" : "not_submitted",
      });
    } catch (err) {
      console.error("GET /api/assignments/:assignmentId/student-submission failed:", err);
      return res.status(500).json({ error: "Failed to fetch student submission" });
    }
  }
);

/* SAVE STUDENT SUBMISSION */
app.post("/api/assignments/:assignmentId/student-submit", authenticateJWT, requireRole("admin", "student"), submissionDeadlines.holdMiddleware, async (req, res) => {
  let submissionClient;
    let submissionCommitted=false;
  try {
    await assignmentAttempts.ensure();
    const assignmentId = Number(req.params.assignmentId);
    let studentName = String(req.body.student_name || "").trim();
    const studentEmail = String(req.user?.role === "student" ? req.user.email : req.body.student_email || "")
      .trim()
      .toLowerCase();
    const content = String(req.body.content || "").trim();

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (!studentName) {
      return res.status(400).json({ error: "student_name is required" });
    }

    if (!studentEmail) {
      return res.status(400).json({ error: "student_email is required" });
    }

    const studentResult = await pool.query(
      `SELECT id, name FROM users WHERE LOWER(email) = $1 AND role = 'student' LIMIT 1`,
      [studentEmail]
    );
    if (studentResult.rows.length === 0) {
      return res.status(404).json({ error: "Student user account not found" });
    }
    const studentUserId = Number(studentResult.rows[0].id);
    studentName = studentName || studentResult.rows[0].name || studentEmail;

    const existingAttachmentSubmissionResult = await pool.query(
      `
      SELECT id
      FROM submissions
      WHERE assignment_id = $1
        AND (student_id = $2 OR LOWER(student_email) = $3)
      LIMIT 1
      `,
      [assignmentId, studentUserId, studentEmail]
    );

    if (!content && existingAttachmentSubmissionResult.rows.length === 0 && !(await heldSubmissions.pending(assignmentId, studentUserId)).length) {
      return res.status(400).json({ error: "Submission content or attachment is required" });
    }

    const assignmentResult = await pool.query(
      `
      SELECT id, teacher_id, cohort_id, class_id, title, description, available_from, due_date, subcategory_id, is_published
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    if (
      String(req.user?.role || "").toLowerCase() === "student" &&
      !assignmentIsAvailableToStudents(assignmentResult.rows[0])
    ) {
      return res.status(403).json({ error: "This assignment is not available yet" });
    }

    if (
      String(req.user?.role || "").toLowerCase() === "student" &&
      !(await studentHasLiveCourseAccess(studentUserId, Number(assignmentResult.rows[0].class_id), assignmentResult.rows[0].cohort_id))
    ) {
      return res.status(403).json({ error: "This course section is not live yet" });
    }

    if(req.user.role==='student') {
      try { req.deadlineAcceptance=await submissionDeadlines.check(assignmentId,studentUserId,{hold:true}); }
      catch(error){return res.status(error.status||500).json({error:error.status?error.message:'Unable to check the deadline.',code:error.code});}
    }
    if (req.deadlineAcceptance?.pending) {
      return res.json(await heldSubmissions.hold({assignmentId, studentId:studentUserId,
        studentEmail, studentName, content, state:req.deadlineAcceptance}));
    }
    submissionClient=await pool.connect();await submissionClient.query('BEGIN');
    if(req.user.role==='student')await submissionDeadlines.checkClosure?.(assignmentId,studentUserId,submissionClient);
    const unchanged=await assignmentAttempts.unchanged(submissionClient,assignmentId,studentUserId,content);
    if(!unchanged)await assignmentAttempts.begin(submissionClient,assignmentId,studentUserId);
    const existingResult = await submissionClient.query(`SELECT id FROM submissions WHERE assignment_id=$1 AND (student_id=$2 OR LOWER(student_email)=$3) ORDER BY id LIMIT 1 FOR UPDATE`,[assignmentId,studentUserId,studentEmail]);

    if (existingResult.rows.length > 0) {
      const updatedResult = await submissionClient.query(
        `
        UPDATE submissions
        SET
          student_id = $1,
          student_name = $2,
          student_email = $3,
          content = $4
        WHERE id = $5
        RETURNING
          id,
          assignment_id,
          student_name,
          student_email,
          original_file_name,
          stored_file_name,
          file_path,
          content,
          score,
          feedback,
          grade,
          rubric_selection
        `,
        [studentUserId, studentName, studentEmail, content, existingResult.rows[0].id]
      );

      await submissionDeadlines.record(req.deadlineAcceptance,assignmentId,studentUserId,updatedResult.rows[0].id,'text',submissionClient);
      await assignmentAttempts.complete(submissionClient,assignmentId,studentUserId);
      await submissionClient.query('COMMIT');submissionCommitted=true;
      return res.json({
        accepted_past_due:!!req.deadlineAcceptance?.late,
        attempt_settings:await assignmentAttempts.publicState(assignmentId,studentUserId),
        success: true,
        submission_status: "submitted",
        assignment: assignmentResult.rows[0],
        submission: updatedResult.rows[0],
      });
    }

    const teacherId = Number(assignmentResult.rows[0].teacher_id || 0);
    const courseId = Number(assignmentResult.rows[0].class_id || 0);
    const assignmentTitle =
      String(assignmentResult.rows[0].title || "").trim() || "Untitled Assignment";

    if (!teacherId) {
      return res.status(400).json({ error: "Assignment teacher_id is required" });
    }

    if (!courseId) {
      return res.status(400).json({ error: "Assignment class_id is required" });
    }

    const insertedResult = await submissionClient.query(
      `
      INSERT INTO submissions (
        assignment_id,
        student_id,
        teacher_id,
        course_id,
        assignment_title,
        original_file_name,
        stored_file_name,
        file_path,
        student_name,
        student_email,
        content,
        score,
        feedback,
        grade,
        rubric_selection
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      RETURNING
        id,
        assignment_id,
        student_name,
        student_email,
        original_file_name,
        stored_file_name,
        file_path,
        content,
        score,
        feedback,
        grade,
        rubric_selection
      `,
      [
        assignmentId,
        studentUserId,
        teacherId,
        courseId,
        assignmentTitle,
        "student-text-submission.txt",
        "student-text-submission.txt",
        "student-text-submission.txt",
        studentName,
        studentEmail,
        content,
        null,
        "",
        null,
        null,
      ]
    );

    await submissionDeadlines.record(req.deadlineAcceptance,assignmentId,studentUserId,insertedResult.rows[0].id,'text',submissionClient);
      await assignmentAttempts.complete(submissionClient,assignmentId,studentUserId);
      await submissionClient.query('COMMIT');submissionCommitted=true;
    return res.json({
      accepted_past_due:!!req.deadlineAcceptance?.late,
      attempt_settings:await assignmentAttempts.publicState(assignmentId,studentUserId),
      success: true,
      submission_status: "submitted",
      assignment: assignmentResult.rows[0],
      submission: insertedResult.rows[0],
    });
  } catch (err) {
    if(submissionClient)await submissionClient.query('ROLLBACK').catch(()=>{});
    console.error("POST /api/assignments/:assignmentId/student-submit failed:", err);
    return res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to save student submission", code: err.code });
  } finally {if(submissionClient&&!submissionCommitted)await submissionClient.query('ROLLBACK').catch(()=>{});submissionClient?.release();}
});



/* LIST STUDENT ATTACHMENTS FOR ASSIGNMENT */
app.get("/api/assignments/:assignmentId/student-attachments", authenticateJWT, requireRole("admin", "teacher", "student"), async (req, res) => {
  try {
    await ensureSubmissionAttachmentsTable();

    const assignmentId = Number(req.params.assignmentId);
    const studentEmail = String(req.user?.role === "student" ? req.user.email : req.query.student_email || "").trim().toLowerCase();

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (!studentEmail) {
      return res.status(400).json({ error: "student_email is required" });
    }

    const studentResult = await pool.query(
      `SELECT id FROM users WHERE LOWER(email) = $1 AND role = 'student' LIMIT 1`,
      [studentEmail]
    );
    const studentUserId = Number(studentResult.rows[0]?.id || 0);

    if (String(req.user?.role || "").toLowerCase() === "student") {
      const assignmentResult = await pool.query(
        `SELECT class_id, cohort_id, available_from, is_published FROM assignments WHERE id = $1 LIMIT 1`,
        [assignmentId]
      );
      if (
        !assignmentIsAvailableToStudents(assignmentResult.rows[0]) ||
        !(await studentHasLiveCourseAccess(studentUserId, Number(assignmentResult.rows[0].class_id), assignmentResult.rows[0].cohort_id))
      ) {
        return res.status(403).json({ error: "This course section is not live yet" });
      }
    }

    const result = await pool.query(
      `
      SELECT
        sa.id,
        sa.submission_id,
        sa.assignment_id,
        sa.student_email,
        sa.original_name,
        sa.stored_name,
        sa.file_path,
        sa.mime_type,
        sa.size_bytes,
        sa.created_at
      FROM submission_attachments sa
      LEFT JOIN submissions s ON s.id = sa.submission_id
      WHERE sa.assignment_id = $1
        AND (s.student_id = $2 OR LOWER(sa.student_email) = $3 OR LOWER(s.student_email) = $3)
      ORDER BY sa.created_at DESC, sa.id DESC
      `,
      [assignmentId, studentUserId, studentEmail]
    );

    return res.json({
      success: true,
      attachments: result.rows,
    });
  } catch (err) {
    console.error("GET /api/assignments/:assignmentId/student-attachments failed:", err);
    return res.status(500).json({ error: "Failed to load student attachments" });
  }
});


/* UPLOAD STUDENT ATTACHMENT FOR ASSIGNMENT */
app.post(
  "/api/assignments/:assignmentId/student-attachments",
  authenticateJWT,
  requireRole("admin", "student"),
  submissionDeadlines.holdMiddleware,
  handleStudentAttachmentUpload,
  async (req, res) => {
    let submissionClient;
    let submissionCommitted=false;
    try {
      await ensureSubmissionAttachmentsTable();
      await assignmentAttempts.ensure();

      const assignmentId = Number(req.params.assignmentId);
      const studentEmail = String(req.user?.role === "student" ? req.user.email : req.body.student_email || "").trim().toLowerCase();

      if (!assignmentId) {
        return res.status(400).json({ error: "Valid assignmentId is required" });
      }

      if (!studentEmail) {
        return res.status(400).json({ error: "student_email is required" });
      }

      if (!req.file) {
        return res.status(400).json({ error: "Attachment file is required" });
      }

      if (!Number(req.file.size || 0)) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: "The selected file is empty. Choose the original file and upload it again." });
      }

      const assignmentResult = await pool.query(
        `
        SELECT id, teacher_id, cohort_id, class_id, title, available_from, is_published
        FROM assignments
        WHERE id = $1
        LIMIT 1
        `,
        [assignmentId]
      );

      if (assignmentResult.rows.length === 0) {
        return res.status(404).json({ error: "Assignment not found" });
      }

      const userResult = await pool.query(
        `SELECT id, name FROM users WHERE LOWER(email) = $1 AND role = 'student' LIMIT 1`,
        [studentEmail]
      );
      const studentUserId = Number(userResult.rows[0]?.id || 0);
      if (!studentUserId) {
        return res.status(404).json({ error: "Student user account not found" });
      }

      if (
        String(req.user?.role || "").toLowerCase() === "student" &&
        (!assignmentIsAvailableToStudents(assignmentResult.rows[0]) ||
          !(await studentHasLiveCourseAccess(studentUserId, Number(assignmentResult.rows[0].class_id), assignmentResult.rows[0].cohort_id)))
      ) {
        fs.unlink(req.file.path, () => {});
        return res.status(403).json({ error: "This course section is not live yet" });
      }

      // Recheck after receiving the file so uploads crossing the deadline are held for approval.
      if(req.user.role==='student') {
        try { req.deadlineAcceptance=await submissionDeadlines.check(assignmentId,studentUserId,{hold:true}); }
        catch(error) { fs.unlink(req.file.path,()=>{});return res.status(error.status||500).json({error:error.status?error.message:'Unable to check the deadline.',code:error.code}); }
      }
      if (req.deadlineAcceptance?.pending) {
        const result = await heldSubmissions.hold({assignmentId, studentId:studentUserId,
          studentEmail, studentName:userResult.rows[0]?.name || studentEmail,
          state:req.deadlineAcceptance, file:{...req.file, data:fs.readFileSync(req.file.path)}});
        fs.unlink(req.file.path,()=>{});
        return res.json(result);
      }
      submissionClient=await pool.connect();await submissionClient.query('BEGIN');
    if(req.user.role==='student')await submissionDeadlines.checkClosure?.(assignmentId,studentUserId,submissionClient);
      await assignmentAttempts.begin(submissionClient,assignmentId,studentUserId);
      const submissionResult = await submissionClient.query(
        `
        SELECT id
        FROM submissions
        WHERE assignment_id = $1
          AND (student_id = $2 OR LOWER(student_email) = $3)
        LIMIT 1
        `,
        [assignmentId, studentUserId, studentEmail]
      );

      let submissionId = submissionResult.rows[0]?.id || null;

      if (!submissionId) {
        const studentName = userResult.rows[0]?.name || studentEmail;

        const insertedSubmissionResult = await submissionClient.query(
          `
          INSERT INTO submissions (
            assignment_id,
            student_id,
            teacher_id,
            course_id,
            assignment_title,
            original_file_name,
            stored_file_name,
            file_path,
            student_name,
            student_email,
            content,
            score,
            feedback,
            grade,
            rubric_selection
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
          RETURNING id
          `,
          [
            assignmentId,
            studentUserId,
            assignmentResult.rows[0].teacher_id,
            assignmentResult.rows[0].class_id,
            assignmentResult.rows[0].title || "Untitled Assignment",
            req.file.originalname || req.file.filename,
            req.file.filename,
            `/uploads/${req.file.filename}`,
            studentName,
            studentEmail,
            "",
            null,
            "",
            null,
            null,
          ]
        );

        submissionId = insertedSubmissionResult.rows[0].id;
      } else {
        await submissionClient.query(
          `UPDATE submissions SET student_id = $1, student_email = $2 WHERE id = $3`,
          [studentUserId, studentEmail, submissionId]
        );
      }

      const storedName = req.file.filename;
      const originalName = req.file.originalname || storedName;
      const filePath = `/uploads/${storedName}`;
      const mimeType = req.file.mimetype || "";
      const sizeBytes = Number(req.file.size || 0);
      const fileData = fs.readFileSync(req.file.path);

      const attachmentResult = await submissionClient.query(
        `
        INSERT INTO submission_attachments (
          submission_id,
          assignment_id,
          student_email,
          original_name,
          stored_name,
          file_path,
          mime_type,
          size_bytes,
          file_data
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING
          id,
          submission_id,
          assignment_id,
          student_email,
          original_name,
          stored_name,
          file_path,
          mime_type,
          size_bytes,
          created_at
        `,
        [
          submissionId,
          assignmentId,
          studentEmail,
          originalName,
          storedName,
          filePath,
          mimeType,
          sizeBytes,
          fileData,
        ]
      );

      await submissionDeadlines.record(req.deadlineAcceptance,assignmentId,studentUserId,submissionId,'attachment',submissionClient);
      await submissionClient.query('COMMIT');submissionCommitted=true;
      return res.json({
        accepted_past_due:!!req.deadlineAcceptance?.late,
        success: true,
        attachment: attachmentResult.rows[0],
      });
    } catch (err) {
      if(submissionClient)await submissionClient.query('ROLLBACK').catch(()=>{});
      if(req.file?.path)fs.unlink(req.file.path,()=>{});
      console.error("POST /api/assignments/:assignmentId/student-attachments failed:", err);
      return res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to upload student attachment", code: err.code });
    } finally {if(submissionClient&&!submissionCommitted)await submissionClient.query('ROLLBACK').catch(()=>{});submissionClient?.release();}
  }
);

/* TEACHER IMPORT OF ASSIGNMENT FILES DOWNLOADED FROM DINGTALK */
app.post(
  "/api/assignments/:assignmentId/teacher-dingtalk-import",
  authenticateJWT,
  requireRole("admin", "teacher"),
  upload.array("attachments", 100),
  async (req, res) => {
    const uploadedFiles = Array.isArray(req.files) ? req.files : [];

    try {
      await ensureSubmissionAttachmentsTable();
      const assignmentId = Number(req.params.assignmentId);
      let mappings = [];

      try {
        mappings = JSON.parse(String(req.body.mappings || "[]"));
      } catch (_err) {
        throw new Error("Valid file-to-student mappings are required");
      }

      if (!assignmentId) throw new Error("Valid assignmentId is required");
      if (uploadedFiles.length === 0) throw new Error("At least one DingTalk file is required");
      if (!Array.isArray(mappings) || mappings.length !== uploadedFiles.length) {
        throw new Error("Every DingTalk file must be matched to one student");
      }

      const assignmentResult = await pool.query(
        `SELECT id, teacher_id, class_id, title FROM assignments WHERE id = $1 LIMIT 1`,
        [assignmentId]
      );
      if (assignmentResult.rows.length === 0) throw new Error("Assignment not found");

      const assignment = assignmentResult.rows[0];
      const rosterCourseId = Number(req.body.sectionId || assignment.class_id);
      const rosterCourseResult = await pool.query(
        `SELECT id FROM courses WHERE id = $1 AND COALESCE(master_course_id, id) = $2 LIMIT 1`,
        [rosterCourseId, assignment.class_id]
      );
      if (rosterCourseResult.rows.length === 0) {
        throw new Error("Selected section does not belong to this assignment's course");
      }
      const requesterId = Number(req.user?.id || 0);
      const requesterRole = String(req.user?.role || "").toLowerCase();
      const sharedTeacherResult = await pool.query(
        `SELECT 1 FROM course_teachers WHERE course_id = $1 AND teacher_id = $2 LIMIT 1`,
        [assignment.class_id, requesterId]
      );
      if (
        requesterRole !== "admin" &&
        Number(assignment.teacher_id || 0) !== requesterId &&
        sharedTeacherResult.rows.length === 0
      ) {
        return res.status(403).json({ error: "This assignment is not assigned to the signed-in teacher" });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const imported = [];

        for (let fileIndex = 0; fileIndex < uploadedFiles.length; fileIndex += 1) {
          const file = uploadedFiles[fileIndex];
          if (!Number(file.size || 0)) {
            throw new Error(`${file.originalname || `File ${fileIndex + 1}`} is empty and must be uploaded again`);
          }
          const mapping = mappings.find((item) => Number(item.fileIndex) === fileIndex) || {};
          const studentEmail = String(mapping.studentEmail || "").trim().toLowerCase();
          if (!studentEmail) throw new Error(`Student match is missing for ${file.originalname || `file ${fileIndex + 1}`}`);

          const studentResult = await client.query(
            `
            SELECT u.id, COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), ''), u.name, u.email) AS student_name
            FROM users u
            JOIN class_enrollments ce ON ce.student_user_id = u.id
            WHERE LOWER(u.email) = $1 AND u.role = 'student' AND ce.class_id = $2
            LIMIT 1
            `,
            [studentEmail, rosterCourseId]
          );
          if (studentResult.rows.length === 0) throw new Error(`${studentEmail} is not enrolled in this assignment's class`);

          const student = studentResult.rows[0];
          const submissionResult = await client.query(
            `SELECT id FROM submissions WHERE assignment_id = $1 AND LOWER(student_email) = $2 LIMIT 1`,
            [assignmentId, studentEmail]
          );
          let submissionId = submissionResult.rows[0]?.id || null;
          const storedName = file.filename;
          const originalName = file.originalname || storedName;
          const filePath = `/uploads/${storedName}`;
          const fileData = fs.readFileSync(file.path);

          if (!submissionId) {
            const insertedSubmission = await client.query(
              `
              INSERT INTO submissions (
                assignment_id, student_id, teacher_id, course_id, assignment_title,
                original_file_name, stored_file_name, file_path, student_name,
                student_email, content, score, feedback, grade, rubric_selection
              )
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '', NULL, '', NULL, NULL)
              RETURNING id
              `,
              [assignmentId, student.id, assignment.teacher_id, assignment.class_id,
                assignment.title || "Untitled Assignment", originalName, storedName,
                filePath, student.student_name || studentEmail, studentEmail]
            );
            submissionId = insertedSubmission.rows[0].id;
          }

          const attachmentResult = await client.query(
            `
            INSERT INTO submission_attachments (
              submission_id, assignment_id, student_email, original_name,
              stored_name, file_path, mime_type, size_bytes, file_data
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            RETURNING id, submission_id, assignment_id, student_email, original_name,
              stored_name, file_path, mime_type, size_bytes, created_at
            `,
            [submissionId, assignmentId, studentEmail, originalName, storedName,
              filePath, file.mimetype || "", Number(file.size || 0), fileData]
          );
          imported.push(attachmentResult.rows[0]);
        }

        await client.query("COMMIT");
        return res.json({ success: true, importedCount: imported.length, attachments: imported });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      uploadedFiles.forEach((file) => {
        if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
      });
      console.error("POST /api/assignments/:assignmentId/teacher-dingtalk-import failed:", err);
      return res.status(400).json({ error: err.message || "Failed to import DingTalk submissions" });
    }
  }
);

/* DELETE STUDENT ATTACHMENT */
app.delete("/api/student-attachments/:attachmentId", authenticateJWT, requireRole("admin", "student"), async (req, res) => {
  let attachmentClient;
  try {
    await assignmentAttempts.ensure();
    await ensureSubmissionAttachmentsTable();

    const attachmentId = Number(req.params.attachmentId);

    if (!attachmentId) {
      return res.status(400).json({ error: "Valid attachmentId is required" });
    }

    const attachmentResult = await pool.query(
      `
      SELECT
        id,
        stored_name,
        file_path,
        assignment_id, student_email
      FROM submission_attachments
      WHERE id = $1
      LIMIT 1
      `,
      [attachmentId]
    );

    if (attachmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Attachment not found" });
    }

    const attachment = attachmentResult.rows[0];
    if(req.user.role==='student') {
      if(String(attachment.student_email||'').toLowerCase()!==String(req.user.email||'').toLowerCase())return res.status(403).json({error:'Attachment unavailable.'});
      try { await submissionDeadlines.check(attachment.assignment_id,req.user.id); }
      catch(error){return res.status(error.status||500).json({error:error.status?error.message:'Unable to check the deadline.',code:error.code});}
    }

    attachmentClient=await pool.connect();await attachmentClient.query('BEGIN');
    if(req.user.role==='student')await assignmentAttempts.begin(attachmentClient,attachment.assignment_id,Number(req.user.id));
    await attachmentClient.query(
      `
      DELETE FROM submission_attachments
      WHERE id = $1
      `,
      [attachmentId]
    );

    await attachmentClient.query('COMMIT');
    const storedName = String(attachment.stored_name || "").trim();

    if (storedName) {
      const safeFilePath = path.join(uploadDir, path.basename(storedName));

      try {
        if (fs.existsSync(safeFilePath)) {
          fs.unlinkSync(safeFilePath);
        }
      } catch (fileError) {
        console.error("Attachment file delete warning:", fileError);
      }
    }

    return res.json({
      success: true,
      deleted_attachment_id: attachmentId,
    });
  } catch (err) {
    if(attachmentClient)await attachmentClient.query('ROLLBACK').catch(()=>{});
    console.error("DELETE /api/student-attachments/:attachmentId failed:", err);
    return res.status(err.status||500).json({ error:err.status?err.message:"Failed to delete student attachment" });
  }finally{attachmentClient?.release();}
});


/* GET ASSIGNMENT GRADEBOOK */
app.get("/api/assignments/:assignmentId/gradebook", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureTeacherAudioFeedbackTable();
    await submissionDeadlines.ensure();
    const assignmentId = Number(req.params.assignmentId);

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    const assignmentResult = await pool.query(
      `
      SELECT
        id,
        class_id,
        cohort_id,
        title,
        description,
        due_date,
        points_possible,
        submission_required,
        scoring_method,
        single_score_know_percent,
        single_score_do_percent,
        single_score_understand_percent
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    const assignmentCourseId = Number(assignmentResult.rows[0].class_id);
    const roster = await loadGradingRoster(pool, assignmentCourseId, req.query.sectionId, assignmentResult.rows[0].cohort_id);
    const sectionTitles = new Map(roster.students.map(student => [student.student_user_id, student.section_title]));

    const result = await pool.query(
      `
      SELECT
        u.id AS student_user_id,
        CONCAT(u.first_name, ' ', u.last_name) AS student_name,
        u.email AS student_email,
        s.content,
        s.score,
        s.feedback,
        s.rubric_selection,
        (
          SELECT '/teacher-audio-feedback/' || taf.stored_name
          FROM teacher_audio_feedback taf
          WHERE taf.submission_id = s.id
          LIMIT 1
        ) AS audio_feedback_url,
        CASE
          WHEN EXISTS (
            SELECT 1 FROM assignment_submission_declines d
            WHERE d.assignment_id = a.id AND d.student_id = u.id AND d.resolved_at IS NULL
          ) THEN 'Declined'
          WHEN EXISTS (
            SELECT 1 FROM assignment_held_work h
            WHERE h.assignment_id = a.id AND h.student_id = u.id
              AND h.approved_at IS NULL AND h.declined_at IS NULL
          ) THEN 'Awaiting approval'
          WHEN s.id IS NULL THEN 'None'
          WHEN NULLIF(TRIM(s.content), '') IS NOT NULL
            OR EXISTS (
              SELECT 1
              FROM submission_attachments sa
              WHERE sa.submission_id = s.id
            )
          THEN 'Submitted'
          ELSE 'None'
        END AS submission_status
      FROM assignments a
      JOIN users u
        ON u.id = ANY($2::INTEGER[])
      LEFT JOIN LATERAL (
        SELECT submission.*
        FROM submissions submission
        WHERE submission.assignment_id = a.id
          AND (
            submission.student_id = u.id
            OR LOWER(submission.student_email) = LOWER(u.email)
          )
        ORDER BY
          CASE WHEN submission.student_id = u.id THEN 0 ELSE 1 END,
          submission.id DESC
        LIMIT 1
      ) s ON TRUE
      WHERE a.id = $1
      ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
      `,
      [assignmentId, roster.students.map(student => student.student_user_id)]
    );

    return res.json({
      assignment: assignmentResult.rows[0] || null,
      section_id: roster.sectionId,
      rows: result.rows.map(row => ({ ...row, section_title: sectionTitles.get(row.student_user_id) || "" })),
    });
  } catch (err) {
    console.error("GET /api/assignments/:assignmentId/gradebook failed:", err);
    return res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to load assignment gradebook" });
  }
});

/* IMPORT CHECKLIST MARKS FROM AN EXCEL ROSTER */
app.post(
  "/api/assignments/:assignmentId/import-checklist-marks",
  authenticateJWT,
  requireRole("admin", "teacher"),
  upload.single("file"),
  async (req, res) => {
    const assignmentId = Number(req.params.assignmentId);
    const requestedSectionId = Number(req.body.section_id || 0);

    if (!Number.isFinite(assignmentId)) {
      return res.status(400).json({ error: "Valid assignment id is required" });
    }

    if (!req.file) {
      return res.status(400).json({ error: "Choose an Excel checklist before importing." });
    }

    try {
      const assignmentResult = await pool.query(
        `
        SELECT id, title, class_id, cohort_id, teacher_id, points_possible
        FROM assignments
        WHERE id = $1
        LIMIT 1
        `,
        [assignmentId]
      );
      const assignment = assignmentResult.rows[0];

      if (!assignment) {
        return res.status(404).json({ error: "Assignment not found" });
      }

      const sectionId = requestedSectionId || Number(assignment.cohort_id || assignment.class_id);
      if(assignment.cohort_id && sectionId !== Number(assignment.cohort_id))return res.status(400).json({error:'This assignment belongs to a different cohort.'});
      const sectionResult = await pool.query(
        `
        SELECT id, title
        FROM courses
        WHERE id = $1
          AND COALESCE(master_course_id, id) = $2
        LIMIT 1
        `,
        [sectionId, assignment.class_id]
      );
      const section = sectionResult.rows[0];

      if (!section) {
        return res.status(400).json({ error: "Choose a valid course section before importing." });
      }

      const workbook = xlsx.readFile(req.file.path);
      const normalize = (value) => String(value || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
      const sectionKey = normalize(section.title);
      const sheetName = workbook.SheetNames.find((name) => normalize(name) === sectionKey) ||
        (workbook.SheetNames.length === 1 ? workbook.SheetNames[0] : null);

      if (!sheetName) {
        return res.status(400).json({
          error: `No worksheet named \"${section.title}\" was found. Choose that section, then upload its matching checklist.`,
        });
      }

      const rows = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "" });
      let headerIndex = -1;
      let studentColumn = -1;
      let markColumn = -1;
      let maxMark = 0;

      rows.forEach((row, rowIndex) => {
        if (headerIndex !== -1) return;
        row.forEach((cell, columnIndex) => {
          const text = String(cell || "").trim();
          if (/student\s*name/i.test(text)) studentColumn = columnIndex;
          const markMatch = text.match(/mark\s*out\s*of\s*(\d+(?:\.\d+)?)/i);
          if (markMatch) {
            markColumn = columnIndex;
            maxMark = Number(markMatch[1]);
          }
        });
        if (studentColumn >= 0 && markColumn >= 0 && maxMark > 0) headerIndex = rowIndex;
      });

      if (headerIndex === -1) {
        return res.status(400).json({ error: "The checklist needs Student Name and Mark out of columns." });
      }

      const rosterResult = await pool.query(
        `
        SELECT u.id AS student_user_id,
          COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), ''), u.name, u.email) AS student_name,
          u.email AS student_email
        FROM class_enrollments ce
        JOIN users u ON u.id = ce.student_user_id
        WHERE ce.class_id = $1
        `,
        [sectionId]
      );
      const rosterByName = new Map();
      rosterResult.rows.forEach((student) => {
        const key = normalize(student.student_name);
        if (!key) return;
        rosterByName.set(key, rosterByName.has(key) ? null : student);
      });

      const imported = [];
      const skipped = [];
      for (const row of rows.slice(headerIndex + 1)) {
        const studentName = String(row[studentColumn] || "").trim();
        const markValue = row[markColumn];
        if (!studentName || markValue === "" || markValue === null || markValue === undefined) continue;

        const mark = Number(markValue);
        const student = rosterByName.get(normalize(studentName));
        if (!student || !Number.isFinite(mark) || mark < 0 || mark > maxMark) {
          skipped.push(studentName);
          continue;
        }

        const percentScore = Number(((mark / maxMark) * 100).toFixed(2));
        const kduLevel = Number(((percentScore / 100) * 6).toFixed(4));
        const rubricSelection = {
          DO: kduLevel,
          KNOW: kduLevel,
          UNDERSTAND: kduLevel,
          overallScore: percentScore,
          directPercentage: true,
          importedChecklistMark: mark,
          importedChecklistMaxMark: maxMark,
        };
        const existingResult = await pool.query(
          `
          SELECT id, feedback
          FROM submissions
          WHERE assignment_id = $1
            AND (student_id = $2 OR LOWER(student_email) = LOWER($3))
          ORDER BY CASE WHEN student_id = $2 THEN 0 ELSE 1 END, id DESC
          LIMIT 1
          `,
          [assignmentId, student.student_user_id, student.student_email]
        );

        if (existingResult.rows[0]) {
          await pool.query(
            `UPDATE submissions SET score = $1, grade = $2, rubric_selection = $3 WHERE id = $4`,
            [percentScore, `${percentScore}%`, rubricSelection, existingResult.rows[0].id]
          );
        } else {
          await pool.query(
            `
            INSERT INTO submissions (
              assignment_id, assignment_title, course_id, teacher_id, student_id, student_name,
              student_email, original_file_name, stored_file_name, file_path, content, score, grade,
              feedback, rubric_selection
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
            `,
            [
              assignmentId, assignment.title, assignment.class_id, assignment.teacher_id,
              student.student_user_id, student.student_name, student.student_email,
              "Imported checklist mark", "Imported checklist mark", "imported-checklist-mark",
              `Imported from ${sheetName}: ${mark}/${maxMark}.`, percentScore, `${percentScore}%`,
              "Checklist mark imported.", rubricSelection,
            ]
          );
        }
        imported.push({ student_name: student.student_name, mark, percent: percentScore });
      }

      return res.json({ success: true, sheet_name: sheetName, imported, skipped });
    } catch (err) {
      console.error("POST /api/assignments/:assignmentId/import-checklist-marks failed:", err);
      return res.status(500).json({ error: "Failed to import checklist marks" });
    } finally {
      fs.unlink(req.file?.path || "", () => {});
    }
  }
);

/* SAVE TEACHER FEEDBACK */
app.post("/api/assignments/:assignmentId/teacher-feedback", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    const studentEmail = String(req.body.student_email || "").trim().toLowerCase();
    const feedback = String(req.body.feedback || "").trim();

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (!studentEmail) {
      return res.status(400).json({ error: "student_email is required" });
    }

    if (feedback.length > 5000) {
      return res.status(400).json({ error: "Feedback must be 5000 characters or fewer" });
    }

    const assignmentResult = await pool.query(
      `SELECT id, title, class_id, teacher_id FROM assignments WHERE id = $1 LIMIT 1`,
      [assignmentId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    const studentResult = await pool.query(
      `SELECT id, name FROM users WHERE LOWER(email) = $1 AND role = 'student' LIMIT 1`,
      [studentEmail]
    );

    if (studentResult.rows.length === 0) {
      return res.status(400).json({ error: "Student user account not found for this email" });
    }

    const assignment = assignmentResult.rows[0];
    const existingResult = await pool.query(
      `SELECT id
       FROM submissions
       WHERE assignment_id = $1
         AND (student_id = $2 OR LOWER(student_email) = $3)
       ORDER BY CASE WHEN student_id = $2 THEN 0 ELSE 1 END, id DESC
       LIMIT 1`,
      [assignmentId, studentResult.rows[0].id, studentEmail]
    );

    let result;

    if (existingResult.rows.length > 0) {
      result = await pool.query(
        `UPDATE submissions SET feedback = $1 WHERE id = $2 RETURNING *`,
        [feedback, existingResult.rows[0].id]
      );
    } else {
      result = await pool.query(
        `
        INSERT INTO submissions (
          assignment_id, assignment_title, course_id, teacher_id, student_id,
          student_name, student_email, original_file_name, stored_file_name,
          file_path, content, feedback
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '', $11)
        RETURNING *
        `,
        [
          assignmentId,
          String(assignment.title || "Untitled Assignment"),
          Number(assignment.class_id),
          Number(assignment.teacher_id),
          studentResult.rows[0].id,
          studentResult.rows[0].name || studentEmail,
          studentEmail,
          "Teacher feedback",
          "Teacher feedback",
          "teacher-feedback",
          feedback,
        ]
      );
    }

    return res.json({ success: true, submission: result.rows[0] });
  } catch (err) {
    console.error("POST /api/assignments/:assignmentId/teacher-feedback failed:", err);
    return res.status(500).json({ error: "Failed to save teacher feedback" });
  }
});

/* RECORD AND SAVE TEACHER AUDIO FEEDBACK */
app.post(
  "/api/assignments/:assignmentId/teacher-audio-feedback",
  authenticateJWT,
  requireRole("admin", "teacher"),
  upload.single("audio"),
  async (req, res) => {
    try {
      await ensureTeacherAudioFeedbackTable();
      const assignmentId = Number(req.params.assignmentId);
      const studentEmail = String(req.body.student_email || "").trim().toLowerCase();
      if (!assignmentId || !studentEmail || !req.file) {
        return res.status(400).json({ error: "Assignment, student, and audio recording are required" });
      }
      if (!String(req.file.mimetype || "").startsWith("audio/")) {
        return res.status(400).json({ error: "Audio feedback must be an audio recording" });
      }

      const assignmentResult = await pool.query(
        `SELECT id, title, class_id, teacher_id FROM assignments WHERE id = $1 LIMIT 1`,
        [assignmentId]
      );
      const studentResult = await pool.query(
        `SELECT id, name FROM users WHERE LOWER(email) = $1 AND role = 'student' LIMIT 1`,
        [studentEmail]
      );
      const assignment = assignmentResult.rows[0];
      const student = studentResult.rows[0];
      if (!assignment || !student) return res.status(404).json({ error: "Assignment or student not found" });

      const existingSubmission = await pool.query(
        `SELECT id FROM submissions WHERE assignment_id = $1 AND (student_id = $2 OR LOWER(student_email) = $3) LIMIT 1`,
        [assignmentId, student.id, studentEmail]
      );
      let submissionId = existingSubmission.rows[0]?.id;
      if (!submissionId) {
        const created = await pool.query(
          `INSERT INTO submissions (assignment_id, assignment_title, course_id, teacher_id, student_id, student_name, student_email, original_file_name, stored_file_name, file_path, content, feedback)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'Teacher audio feedback','Teacher audio feedback','teacher-audio-feedback','','') RETURNING id`,
          [assignmentId, assignment.title || "Untitled Assignment", assignment.class_id, assignment.teacher_id, student.id, student.name || studentEmail, studentEmail]
        );
        submissionId = created.rows[0].id;
      }

      const mimeType = String(req.file.mimetype || "audio/webm").split(";")[0];
      const extension = mimeType.includes("mp4") ? ".m4a" : ".webm";
      const storedName = `${Date.now()}-${crypto.randomUUID()}${extension}`;
      const fileData = fs.readFileSync(req.file.path);
      await pool.query(
        `INSERT INTO teacher_audio_feedback (submission_id, assignment_id, student_email, stored_name, mime_type, size_bytes, file_data, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
         ON CONFLICT (submission_id) DO UPDATE SET stored_name = EXCLUDED.stored_name, mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes, file_data = EXCLUDED.file_data, updated_at = NOW()`,
        [submissionId, assignmentId, studentEmail, storedName, mimeType, Number(req.file.size || 0), fileData]
      );
      return res.json({ success: true, audio_feedback_url: `/teacher-audio-feedback/${storedName}` });
    } catch (error) {
      console.error("POST teacher audio feedback failed:", error);
      return res.status(500).json({ error: "Failed to save audio feedback" });
    } finally {
      if (req.file?.path) fs.unlink(req.file.path, () => {});
    }
  }
);


/* SAVE KDU SCORES */
app.post("/api/assignments/:assignmentId/kdu-scores", authenticateJWT, requireRole("admin", "teacher"), cohortGradingMiddleware(pool), heldSubmissions.gradeMiddleware, async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    const studentEmail = String(req.body.student_email || "").trim().toLowerCase();
    const doScore = Number(req.body.doScore);
    const knowScore = Number(req.body.knowScore);
    const understandScore = Number(req.body.understandScore);
    let overallScore = req.body.overallScore === null || req.body.overallScore === undefined
      ? null
      : Number(req.body.overallScore);
    const excused = req.body.excused === true;
    const hasPointsEarned = Object.prototype.hasOwnProperty.call(req.body, "pointsEarned");
    const directPercentage = req.body.directPercentage === true || hasPointsEarned;
    const hasTeacherFeedback = Object.prototype.hasOwnProperty.call(req.body, "feedback");
    const teacherFeedback = hasTeacherFeedback ? String(req.body.feedback || "").trim() : null;

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (!studentEmail) {
      return res.status(400).json({ error: "student_email is required" });
    }

    if (teacherFeedback !== null && teacherFeedback.length > 5000) {
      return res.status(400).json({ error: "Feedback must be 5000 characters or fewer" });
    }

    const assignmentResult = await pool.query(
      `
      SELECT
        id,
        title,
        class_id,
        teacher_id,
        scoring_method,
        points_possible,
        single_score_know_percent,
        single_score_do_percent,
        single_score_understand_percent
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    const assignment = assignmentResult.rows[0];
    let rawMark = null;
    if (hasPointsEarned && !excused) {
      try {
        rawMark = require("./rawMark").calculateRawMark(req.body.pointsEarned, assignment.points_possible);
        overallScore = rawMark.percentage;
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
    }
    const assignmentTitle = String(assignment.title || "Untitled Assignment");
    const courseId = assignment.class_id ? Number(assignment.class_id) : null;
    const teacherId = assignment.teacher_id ? Number(assignment.teacher_id) : null;

    if (!courseId) {
      return res.status(400).json({ error: "Assignment class_id is required before saving KDU scores" });
    }

    if (!teacherId) {
      return res.status(400).json({ error: "Assignment teacher_id is required before saving KDU scores" });
    }

    const convertPercentToKduLevel = (percent) => {
      const value = Number(percent);

      if (!Number.isFinite(value)) return null;
      return Number(((Math.min(100, Math.max(0, value)) / 100) * 6).toFixed(4));
    };

    const isSingleScoreKdu =
      assignment.scoring_method === "single_score_kdu" &&
      Number.isFinite(overallScore);

    let rubricSelection;
    let weightedScore;
    let percentScore;
    let saveFeedback;
    let saveContent;

    if (excused) {
      rubricSelection = { excused: true };
      weightedScore = null;
      percentScore = null;
      saveFeedback = "Excused assessment — excluded from grade calculations.";
      saveContent = "Teacher-entered excused assessment.";
    } else if (directPercentage && !(rawMark && isSingleScoreKdu && req.body.directPercentage !== true)) {
      if (!Number.isFinite(overallScore) || overallScore < 0 || overallScore > 100) {
        return res.status(400).json({ error: "Percentage mark must be between 0 and 100" });
      }

      const convertedKduLevel = convertPercentToKduLevel(overallScore);
      rubricSelection = {
        DO: convertedKduLevel,
        KNOW: convertedKduLevel,
        UNDERSTAND: convertedKduLevel,
        overallScore: Number(overallScore),
        directPercentage: true,
        ...(rawMark ? { pointsEarned: rawMark.pointsEarned, pointsPossible: rawMark.pointsPossible } : {}),
      };
      weightedScore = convertedKduLevel;
      percentScore = Number(Number(overallScore).toFixed(2));
      saveFeedback = `Direct spreadsheet mark: ${percentScore}%.`;
      saveContent = `Teacher-entered percentage mark: ${percentScore}%.`;
    } else if (["teacher_designed_rubric_ho", "teacher_rubric_single_score"].includes(assignment.scoring_method)) {
      const saved = await pool.query(
        "SELECT id, title, level_count, criteria_json, updated_at FROM teacher_designed_rubrics WHERE assignment_id = $1",
        [assignmentId]
      );
      const teacherRubric = saved.rows[0];
      if (!teacherRubric) return res.status(400).json({ error: "No teacher rubric is saved for this assignment. Save it in Edit Assignment." });
      if (String(req.body.teacherRubricRevision || "") !== new Date(teacherRubric.updated_at).toISOString()) {
        return res.status(409).json({ error: "The teacher rubric has changed. Reload SpeedGrader before grading." });
      }
      const selections = req.body.teacherRubricSelections;
      if (!selections || typeof selections !== "object" || Array.isArray(selections)) {
        return res.status(400).json({ error: "Teacher rubric selections are required." });
      }
      let calculated;
      try {
        calculated = calculateTeacherRubric(teacherRubric, selections);
        if (!calculated.complete) throw new Error("Select a performance level for every criterion before saving.");
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      percentScore = calculated.percent;
      weightedScore = percentScore / 100 * 6;
      rubricSelection = {
        DO: assignment.scoring_method === "teacher_rubric_single_score" ? null : calculated.buckets.DO.level,
        KNOW: assignment.scoring_method === "teacher_rubric_single_score" ? null : calculated.buckets.KNOW.level,
        UNDERSTAND: assignment.scoring_method === "teacher_rubric_single_score" ? null : calculated.buckets.UNDERSTAND.level,
        overallScore: percentScore,
        source: assignment.scoring_method,
        ...(assignment.scoring_method === "teacher_rubric_single_score" && Number(assignment.points_possible) > 0
          ? { pointsEarned: percentScore / 100 * Number(assignment.points_possible), pointsPossible: Number(assignment.points_possible) } : {}),
        teacherRubric: {
          id: teacherRubric.id,
          revision: new Date(teacherRubric.updated_at).toISOString(),
          title: teacherRubric.title,
          level_count: teacherRubric.level_count,
          criteria_json: teacherRubric.criteria_json,
          selections,
          buckets: calculated.buckets,
          mappingComplete: calculated.mappingComplete,
          scoringVersion: 'numbered_level_labels',
          unmappedWeight: calculated.unmappedWeight,
        },
      };
      saveFeedback = "Teacher designed rubric scores saved.";
      saveContent = "Teacher-entered teacher designed rubric score.";
    } else if (isSingleScoreKdu) {
      const convertedKduLevel = convertPercentToKduLevel(overallScore);

      const knowSplit = Number(assignment.single_score_know_percent || 0);
      const doSplit = Number(assignment.single_score_do_percent || 0);
      const understandSplit = Number(assignment.single_score_understand_percent || 0);

      const distributedKnow = knowSplit > 0 ? convertedKduLevel : null;
      const distributedDo = doSplit > 0 ? convertedKduLevel : null;
      const distributedUnderstand = understandSplit > 0 ? convertedKduLevel : null;

      rubricSelection = {
        KNOW: distributedKnow,
        DO: distributedDo,
        UNDERSTAND: distributedUnderstand,
        overallScore: Number(overallScore),
        ...(rawMark ? { pointsEarned: rawMark.pointsEarned, pointsPossible: rawMark.pointsPossible } : {}),
        automaticDistribution: {
          source: "single_score_kdu",
          convertedKduLevel,
          KNOW: distributedKnow,
          DO: distributedDo,
          UNDERSTAND: distributedUnderstand,
        },
      };

      weightedScore = convertedKduLevel;
      percentScore = Number(Number(overallScore).toFixed(2));
      saveFeedback = "One Score → KDU Split saved.";
      saveContent = "Teacher-entered one score KDU split.";
    } else {
      rubricSelection = {
        DO: Number.isFinite(doScore) ? doScore : null,
        KNOW: Number.isFinite(knowScore) ? knowScore : null,
        UNDERSTAND: Number.isFinite(understandScore) ? understandScore : null,
        overallScore: Number.isFinite(overallScore) ? overallScore : null,
      };

      weightedScore =
        (Number(rubricSelection.DO || 0) * 0.5) +
        (Number(rubricSelection.KNOW || 0) * 0.25) +
        (Number(rubricSelection.UNDERSTAND || 0) * 0.25);

      percentScore = Number(((weightedScore / 6) * 100).toFixed(2));
      saveFeedback = "KDU rubric scores saved.";
      saveContent = "Teacher-entered KDU rubric score.";
    }

    if (!excused && req.body.notSubmitted === true) rubricSelection.notSubmitted = true;

    const userResult = await pool.query(
      `
      SELECT id, name
      FROM users
      WHERE LOWER(email) = $1
      LIMIT 1
      `,
      [studentEmail]
    );

    const studentUserId =
      userResult.rows.length > 0 ? userResult.rows[0].id : null;

    const studentName =
      userResult.rows.length > 0 ? userResult.rows[0].name : studentEmail;

    if (!studentUserId) {
      return res.status(400).json({ error: "Student user account not found for this email" });
    }

    const existingResult = await pool.query(
      `
      SELECT id, feedback
      FROM submissions
      WHERE assignment_id = $1
        AND (student_id = $2 OR LOWER(student_email) = $3)
      ORDER BY CASE WHEN student_id = $2 THEN 0 ELSE 1 END, id DESC
      LIMIT 1
      `,
      [assignmentId, studentUserId, studentEmail]
    );

    let result;
    const feedbackToSave = hasTeacherFeedback
      ? teacherFeedback
      : existingResult.rows[0]?.feedback || saveFeedback;

    if (existingResult.rows.length > 0) {
      result = await pool.query(
        `
        UPDATE submissions
        SET score = $1,
            grade = $2,
            feedback = $3,
            rubric_selection = $4
        WHERE id = $5
        RETURNING *
        `,
        [
          percentScore,
          excused ? "EX" : `${percentScore}%`,
          feedbackToSave,
          rubricSelection,
          existingResult.rows[0].id,
        ]
      );
    } else {
      result = await pool.query(
        `
        INSERT INTO submissions (
          assignment_id,
          assignment_title,
          course_id,
          teacher_id,
          student_id,
          student_name,
          student_email,
          original_file_name,
          stored_file_name,
          file_path,
          content,
          score,
          grade,
          feedback,
          rubric_selection
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
        RETURNING *
        `,
        [
          assignmentId,
          assignmentTitle,
          courseId,
          teacherId,
          studentUserId,
          studentName,
          studentEmail,
          "Teacher-entered KDU score",
          "Teacher-entered KDU score",
          "teacher-entered-kdu-score",
          saveContent,
          percentScore,
          excused ? "EX" : `${percentScore}%`,
          feedbackToSave,
          rubricSelection,
        ]
      );
    }

    return res.json({
      success: true,
      submission: result.rows[0],
      rubric_selection: rubricSelection,
      weighted_score: Number(Number(weightedScore || 0).toFixed(2)),
      percent_score: result.rows[0]?.score ?? percentScore,
      original_percent_score: percentScore,
    });
  } catch (err) {
    console.error("POST /api/assignments/:assignmentId/kdu-scores failed:", err);
    return res.status(500).json({ error: "Failed to save KDU scores" });
  }
});

app.get("/api/assignments/:assignmentId/student-rubric", authenticateJWT, requireRole("student"),
  require("./routes/studentRubricRoutes").createStudentRubricHandler({ pool, studentHasLiveCourseAccess, assignmentIsAvailableToStudents }));

/* GET KDU RUBRIC FOR ASSIGNMENT */
app.get("/api/assignments/:assignmentId/teacher-designed-rubric", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const assignmentId = Number(req.params.assignmentId);

  if (!Number.isFinite(assignmentId)) {
    return res.status(400).json({ error: "Valid assignment id is required" });
  }

  try {
    const result = await pool.query(
      `
        SELECT id, assignment_id, title, level_count, criteria_json, created_at, updated_at
        FROM teacher_designed_rubrics
        WHERE assignment_id = $1
      `,
      [assignmentId]
    );

    return res.json({
      rubric: result.rows[0] || null,
    });
  } catch (err) {
    console.error("GET /api/assignments/:assignmentId/teacher-designed-rubric failed:", err);
    return res.status(500).json({ error: "Failed to load teacher designed rubric" });
  }
});

app.put("/api/assignments/:assignmentId/teacher-designed-rubric", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const assignmentId = Number(req.params.assignmentId);
  const title = String(req.body.title || "").trim();
  const levelCount = Number(req.body.level_count || req.body.levelCount || 4);
  const criteria = Array.isArray(req.body.criteria) ? req.body.criteria : [];

  if (!Number.isFinite(assignmentId)) {
    return res.status(400).json({ error: "Valid assignment id is required" });
  }

  if (!title) {
    return res.status(400).json({ error: "Rubric title is required" });
  }

  if (![4, 5, 6].includes(levelCount)) {
    return res.status(400).json({ error: "Performance levels must be 4, 5, or 6" });
  }

  try {
    calculateTeacherRubric({ level_count: levelCount, criteria_json: criteria });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  try {
    const result = await pool.query(
      `
        WITH saved AS (INSERT INTO teacher_designed_rubrics (
          assignment_id,
          title,
          level_count,
          criteria_json,
          updated_at
        )
        VALUES ($1, $2, $3, $4::jsonb, NOW())
        ON CONFLICT (assignment_id)
        DO UPDATE SET
          title = EXCLUDED.title,
          level_count = EXCLUDED.level_count,
          criteria_json = EXCLUDED.criteria_json,
          updated_at = NOW()
        RETURNING id, assignment_id, title, level_count, criteria_json, created_at, updated_at
        ), linked AS (
          UPDATE assignments SET scoring_method = $5
          WHERE id = $1 RETURNING id
        )
        SELECT saved.* FROM saved JOIN linked ON linked.id = saved.assignment_id
      `,
      [assignmentId, title, levelCount, JSON.stringify(criteria), req.body.scoring_method === "teacher_rubric_single_score" ? "teacher_rubric_single_score" : "teacher_designed_rubric_ho"]
    );

    return res.json({
      success: true,
      rubric: result.rows[0],
    });
  } catch (err) {
    console.error("PUT /api/assignments/:assignmentId/teacher-designed-rubric failed:", err);
    return res.status(500).json({ error: "Failed to save teacher designed rubric" });
  }
});

app.get("/api/assignments/:assignmentId/kdu-rubric", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    const rubricResult = await pool.query(
      `
      SELECT id, title
      FROM assignment_rubrics
      WHERE assignment_id = $1
        AND title = 'KDU Competency Rubric'
      LIMIT 1
      `,
      [assignmentId]
    );

    if (rubricResult.rows.length === 0) {
      return res.json({
        rubric: null,
        criteria: [],
      });
    }

    const rubric = rubricResult.rows[0];

    const criteriaResult = await pool.query(
      `
      SELECT
        id,
        criterion_text,
        sort_order,
        competency_bucket,
        bucket_weight_percent
      FROM rubric_criteria
      WHERE rubric_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [rubric.id]
    );

    return res.json({
      rubric,
      criteria: criteriaResult.rows,
    });
  } catch (err) {
    console.error("GET /api/assignments/:assignmentId/kdu-rubric failed:", err);
    return res.status(500).json({ error: "Failed to load KDU rubric" });
  }
});

/* SAVE KDU RUBRIC CRITERIA */
app.put("/api/assignments/:assignmentId/kdu-rubric", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    const criteria = Array.isArray(req.body.criteria) ? req.body.criteria : [];

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (criteria.length === 0) {
      return res.status(400).json({ error: "At least one criterion is required" });
    }

    const rubricResult = await pool.query(
      `
      SELECT id
      FROM assignment_rubrics
      WHERE assignment_id = $1
        AND title = 'KDU Competency Rubric'
      LIMIT 1
      `,
      [assignmentId]
    );

    if (rubricResult.rows.length === 0) {
      return res.status(404).json({ error: "Build the KDU rubric before editing it" });
    }

    const rubricId = rubricResult.rows[0].id;

    for (const item of criteria) {
      const criterionId = Number(item.id);
      const criterionText = String(item.criterion_text || "").trim();

      if (!criterionId || !criterionText) {
        continue;
      }

      await pool.query(
        `
        UPDATE rubric_criteria
        SET criterion_text = $1
        WHERE id = $2
          AND rubric_id = $3
        `,
        [criterionText, criterionId, rubricId]
      );
    }

    const updatedCriteriaResult = await pool.query(
      `
      SELECT
        id,
        criterion_text,
        sort_order,
        competency_bucket,
        bucket_weight_percent
      FROM rubric_criteria
      WHERE rubric_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [rubricId]
    );

    return res.json({
      success: true,
      rubric: {
        id: rubricId,
        title: "KDU Competency Rubric",
      },
      criteria: updatedCriteriaResult.rows,
    });
  } catch (err) {
    console.error("PUT /api/assignments/:assignmentId/kdu-rubric failed:", err);
    return res.status(500).json({ error: "Failed to save KDU rubric" });
  }
});


/* SAVE FULL GENERATED 6-LEVEL KDU RUBRIC JSON */
app.put("/api/assignments/:assignmentId/full-kdu-rubric", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureRubricFrameworkTables();

    const assignmentId = Number(req.params.assignmentId);
    const title = String(req.body.title || "Generated KDU Rubric").trim();
    const activityType = String(req.body.activityType || "").trim();
    const rubric = Array.isArray(req.body.rubric) ? req.body.rubric : [];

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (rubric.length === 0) {
      return res.status(400).json({ error: "Full rubric rows are required" });
    }

    const assignmentResult = await pool.query(
      `
      SELECT id
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    let rubricResult = await pool.query(
      `
      SELECT id
      FROM assignment_rubrics
      WHERE assignment_id = $1
        AND title = 'KDU Competency Rubric'
      LIMIT 1
      `,
      [assignmentId]
    );

    let rubricId;

    if (rubricResult.rows.length > 0) {
      rubricId = rubricResult.rows[0].id;
    } else {
      const insertedRubricResult = await pool.query(
        `
        INSERT INTO assignment_rubrics (assignment_id, title)
        VALUES ($1, 'KDU Competency Rubric')
        RETURNING id
        `,
        [assignmentId]
      );

      rubricId = insertedRubricResult.rows[0].id;
    }

    await pool.query(
      `
      UPDATE assignment_rubrics
      SET full_rubric_json = $1,
          full_rubric_activity_type = $2
      WHERE id = $3
      `,
      [
        JSON.stringify({
          title,
          rows: rubric,
          saved_at: new Date().toISOString(),
        }),
        activityType,
        rubricId,
      ]
    );

    return res.json({
      success: true,
      assignmentId,
      rubricId,
      title,
      activityType,
      rubric,
    });
  } catch (err) {
    console.error("PUT /api/assignments/:assignmentId/full-kdu-rubric failed:", err);
    return res.status(500).json({ error: "Failed to save full KDU rubric" });
  }
});

/* LOAD FULL GENERATED 6-LEVEL KDU RUBRIC JSON */
app.get("/api/assignments/:assignmentId/full-kdu-rubric", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureRubricFrameworkTables();

    const assignmentId = Number(req.params.assignmentId);

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    const result = await pool.query(
      `
      SELECT
        id,
        full_rubric_json,
        full_rubric_activity_type
      FROM assignment_rubrics
      WHERE assignment_id = $1
        AND title = 'KDU Competency Rubric'
      LIMIT 1
      `,
      [assignmentId]
    );

    if (result.rows.length === 0 || !result.rows[0].full_rubric_json) {
      return res.json({
        success: true,
        rubric: null,
      });
    }

    const savedRubric = result.rows[0].full_rubric_json;

    return res.json({
      success: true,
      rubricId: result.rows[0].id,
      title: savedRubric.title || "Generated KDU Rubric",
      activityType: result.rows[0].full_rubric_activity_type || "",
      rows: Array.isArray(savedRubric.rows) ? savedRubric.rows : [],
      savedAt: savedRubric.saved_at || null,
    });
  } catch (err) {
    console.error("GET /api/assignments/:assignmentId/full-kdu-rubric failed:", err);
    return res.status(500).json({ error: "Failed to load full KDU rubric" });
  }
});


/* BUILD KDU RUBRIC FOR ASSIGNMENT */
app.post("/api/assignments/:assignmentId/build-kdu-rubric", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureRubricFrameworkTables();

    const assignmentId = Number(req.params.assignmentId);

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    const assignmentResult = await pool.query(
      `
      SELECT id, title
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    let rubricResult = await pool.query(
      `
      SELECT id
      FROM assignment_rubrics
      WHERE assignment_id = $1
        AND title = 'KDU Competency Rubric'
      LIMIT 1
      `,
      [assignmentId]
    );

    let rubricId;

    if (rubricResult.rows.length > 0) {
      rubricId = rubricResult.rows[0].id;
    } else {
      const insertedRubricResult = await pool.query(
        `
        INSERT INTO assignment_rubrics (assignment_id, title)
        VALUES ($1, 'KDU Competency Rubric')
        RETURNING id
        `,
        [assignmentId]
      );

      rubricId = insertedRubricResult.rows[0].id;
    }

    const templateCriteria = [
      {
        bucket: "DO",
        weight: 50,
        text: "Teacher-entered Content Learning Standards criteria: What skill, process, product, or performance will the student demonstrate?",
        sortOrder: 1,
      },
      {
        bucket: "KNOW",
        weight: 25,
        text: "Teacher-entered Curricular Competencies criteria: What content, vocabulary, concepts, rules, or genre features must the student know?",
        sortOrder: 2,
      },
      {
        bucket: "UNDERSTAND",
        weight: 25,
        text: "Teacher-entered Core Competencies criteria: How will the student explain the why, how, purpose, audience, or meaning behind their work?",
        sortOrder: 3,
      },
    ];

    for (const criterion of templateCriteria) {
      await pool.query(
        `
        INSERT INTO rubric_criteria (
          rubric_id,
          facet_id,
          criterion_text,
          sort_order,
          competency_bucket,
          bucket_weight_percent
        )
        SELECT $1, NULL, $2, $3, $4, $5
        WHERE NOT EXISTS (
          SELECT 1
          FROM rubric_criteria
          WHERE rubric_id = $1
            AND competency_bucket = $4
        )
        `,
        [
          rubricId,
          criterion.text,
          criterion.sortOrder,
          criterion.bucket,
          criterion.weight,
        ]
      );
    }

    const criteriaResult = await pool.query(
      `
      SELECT
        id,
        criterion_text,
        sort_order,
        competency_bucket,
        bucket_weight_percent
      FROM rubric_criteria
      WHERE rubric_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [rubricId]
    );

    return res.json({
      success: true,
      assignment: assignmentResult.rows[0],
      rubric: {
        id: rubricId,
        title: "KDU Competency Rubric",
      },
      criteria: criteriaResult.rows,
    });
  } catch (err) {
    console.error("POST /api/assignments/:assignmentId/build-kdu-rubric failed:", err);
    return res.status(500).json({ error: "Failed to build KDU rubric" });
  }
});



/* GENERATE FULL 6-LEVEL KDU RUBRIC - BUILDER LAYER ONLY */
app.post("/api/assignments/:assignmentId/generate-kdu-rubric", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    const {
      activityText = "",
      knowCriteria = "",
      doCriteria = "",
      understandCriteria = "",
    } = req.body || {};

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (!String(activityText || "").trim()) {
      return res.status(400).json({ error: "Activity text is required" });
    }

    const normalizedText = String(activityText || "").toLowerCase();
    const isLiterary =
      normalizedText.includes("poem") ||
      normalizedText.includes("poetry") ||
      normalizedText.includes("literary") ||
      normalizedText.includes("theme") ||
      normalizedText.includes("tone") ||
      normalizedText.includes("speaker") ||
      normalizedText.includes("audience") ||
      normalizedText.includes("symbol") ||
      normalizedText.includes("metaphor") ||
      normalizedText.includes("imagery");

    const title =
      normalizedText.includes("song of the sky loom")
        ? "Song of the Sky Loom"
        : "the activity text";

    const knowFocus =
      String(knowCriteria || "").trim() ||
      (isLiterary
        ? "key literary details, structure, imagery, symbolism, speaker, audience, and important words or phrases"
        : "key facts, vocabulary, details, concepts, and examples from the activity");

    const doFocus =
      String(doCriteria || "").trim() ||
      (isLiterary
        ? "identify, describe, analyze, explain, connect, interpret, and support ideas with evidence"
        : "complete the task, explain ideas clearly, use evidence, and connect details to meaning");

    const understandFocus =
      String(understandCriteria || "").trim() ||
      (isLiterary
        ? "theme, purpose, worldview, relationship, responsibility, culture, and deeper meaning"
        : "why the learning matters and how facts, skills, and bigger ideas connect");

    const rubric = [
      {
        level: 6,
        know: `I can explain the complex details in ${title}, including ${knowFocus}. I do not just name details — I explain how they work together.`,
        do: `My work is insightful. I can ${doFocus}, and I use strong evidence to explain why each detail matters. I move beyond summary into interpretation.`,
        understand: `I deeply understand ${understandFocus}. I can explain meaning, purpose, and connections beyond the assignment.`,
      },
      {
        level: 5,
        know: `I can clearly explain the important details in ${title}, including ${knowFocus}. I can show how several details connect to the meaning of the task.`,
        do: `My work is thoughtful. I can ${doFocus} with clear evidence and explanation. I usually explain the “so what?” instead of only listing answers.`,
        understand: `I understand ${understandFocus}. I can explain the deeper message and why it is important.`,
      },
      {
        level: 4,
        know: `I can identify and explain the key details in ${title}, including most of ${knowFocus}. My answers are accurate and complete.`,
        do: `My work is clear. I complete the task, use relevant evidence, and explain my thinking in a way that makes sense.`,
        understand: `I understand the main message connected to ${understandFocus}. I can explain the basic importance of the task.`,
      },
      {
        level: 3,
        know: `I can identify some details in ${title}, but I may miss, confuse, or only briefly explain parts of ${knowFocus}.`,
        do: `My work is developing. I answer parts of the task, but I often summarize, repeat, or give thin explanations instead of explaining why details matter.`,
        understand: `I have a basic understanding of ${understandFocus}, but I need support to explain the deeper meaning clearly.`,
      },
      {
        level: 2,
        know: `I can identify a few simple details in ${title}, but I need help understanding and explaining ${knowFocus}.`,
        do: `My work is beginning. I may start the task, but some responses are incomplete, unclear, missing evidence, or missing explanation.`,
        understand: `I am beginning to understand ${understandFocus}, but I am not yet clear about why these ideas matter.`,
      },
      {
        level: 1,
        know: `I need help identifying the important details in ${title}.`,
        do: `I need support to begin analyzing, explaining, connecting, and using evidence.`,
        understand: `I am still working toward understanding the meaning, purpose, and significance of the task.`,
      },
    ];

    return res.json({
      success: true,
      assignmentId,
      activityType: isLiterary ? "literary_analysis" : "general",
      rubric,
    });
  } catch (err) {
    console.error("POST /api/assignments/:assignmentId/generate-kdu-rubric failed:", err);
    return res.status(500).json({ error: "Failed to generate KDU rubric" });
  }
});



/* EXPORT FULL 6-LEVEL KDU RUBRIC TO WORD DOC */
app.post("/api/assignments/:assignmentId/export-kdu-rubric-docx", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    const title = String(req.body.title || "Generated KDU Rubric").trim();
    const activityType = String(req.body.activityType || "").trim();
    const rubric = Array.isArray(req.body.rubric) ? req.body.rubric : [];

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (rubric.length === 0) {
      return res.status(400).json({ error: "Rubric rows are required" });
    }

    const tableRows = [
      new TableRow({
        children: ["Level", "KNOW", "DO", "UNDERSTAND"].map(
          (heading) =>
            new TableCell({
              children: [
                new Paragraph({
                  children: [new TextRun({ text: heading, bold: true })],
                }),
              ],
            })
        ),
      }),
      ...rubric.map(
        (row) =>
          new TableRow({
            children: [
              new TableCell({ children: [new Paragraph(String(row.level || ""))] }),
              new TableCell({ children: [new Paragraph(String(row.know || ""))] }),
              new TableCell({ children: [new Paragraph(String(row.do || ""))] }),
              new TableCell({ children: [new Paragraph(String(row.understand || ""))] }),
            ],
          })
      ),
    ];

    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({
              children: [new TextRun({ text: title, bold: true, size: 32 })],
            }),
            new Paragraph(""),
            new Paragraph(`Assignment ID: ${assignmentId}`),
            activityType ? new Paragraph(`Detected activity type: ${activityType}`) : new Paragraph(""),
            new Paragraph(""),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: tableRows,
            }),
          ],
        },
      ],
    });

    const buffer = await Packer.toBuffer(doc);
    const safeFileName = `${title.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "") || "kdu-rubric"}.docx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.setHeader("Content-Disposition", `attachment; filename="${safeFileName}"`);
    return res.send(buffer);
  } catch (err) {
    console.error("POST /api/assignments/:assignmentId/export-kdu-rubric-docx failed:", err);
    return res.status(500).json({ error: "Failed to export KDU rubric Word document" });
  }
});


/* SET UP BLANK COURSE STRUCTURE */
app.post("/api/courses/:courseId/setup-kdu-assessment-structure", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  let client;
  try {
    const courseId = Number(req.params.courseId);
    const replaceExisting = Boolean(req.body?.replaceExisting);

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    const courseResult = await pool.query(
      `
      SELECT id, title
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const existingResult = await pool.query(
      `
      SELECT COUNT(*)::int AS count
      FROM course_categories
      WHERE course_id = $1
      `,
      [courseId]
    );

    const existingCount = Number(existingResult.rows[0]?.count || 0);

    if (existingCount > 0 && !replaceExisting) {
      return res.status(409).json({
        error: "This course already has a course structure. Use Force Reset only if you want to clear and rebuild it.",
        existing_count: existingCount,
      });
    }

    client = await pool.connect();
    await client.query("BEGIN");

    if (replaceExisting) {
      await client.query(
        `
        UPDATE assignments
        SET subcategory_id = NULL
        WHERE class_id = $1
        `,
        [courseId]
      );

      await client.query(
        `
        DELETE FROM course_categories
        WHERE course_id = $1
        `,
        [courseId]
      );
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      course: courseResult.rows[0],
      replaced_existing: replaceExisting,
      blank_structure: true,
      assessment_group_count: 0,
      total_weight: 0,
      message:
        "Blank course structure is ready. Create a Learning Pathway, and SUPER LMS will automatically add Tier 1, Tier 2, and Tier 3.",
      assessment_groups: [],
    });
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("POST /api/courses/:courseId/setup-kdu-assessment-structure failed:", err);
    return res.status(500).json({ error: "Failed to set up blank course structure" });
  } finally {
    client?.release();
  }
});


/* COURSE STRUCTURE TEMPLATE API */
app.get("/api/course-structure-templates", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureCourseStructureTemplateTables();

    const templatesResult = await pool.query(
      `
      SELECT
        id,
        template_name,
        template_description,
        source_course_id,
        created_by_teacher_email,
        created_at,
        updated_at
      FROM course_structure_templates
      ORDER BY created_at DESC, id DESC
      `
    );

    const templates = [];

    for (const template of templatesResult.rows) {
      const categoriesResult = await pool.query(
        `
        SELECT
          id,
          template_id,
          name,
          weight_percent,
          sort_order
        FROM course_structure_template_categories
        WHERE template_id = $1
        ORDER BY sort_order ASC, id ASC
        `,
        [template.id]
      );

      const categories = [];

      for (const category of categoriesResult.rows) {
        const subcategoriesResult = await pool.query(
          `
          SELECT
            id,
            template_category_id,
            name,
            weight_percent_of_parent,
            level_number,
            sort_order
          FROM course_structure_template_subcategories
          WHERE template_category_id = $1
          ORDER BY sort_order ASC, id ASC
          `,
          [category.id]
        );

        categories.push({
          ...category,
          subcategories: subcategoriesResult.rows,
        });
      }

      templates.push({
        ...template,
        category_count: categories.length,
        subcategory_count: categories.reduce(
          (sum, category) => sum + Number(category.subcategories?.length || 0),
          0
        ),
        categories,
      });
    }

    return res.json({
      success: true,
      templates,
    });
  } catch (err) {
    console.error("GET /api/course-structure-templates failed:", err);
    return res.status(500).json({ error: "Failed to load course structure templates" });
  }
});


app.delete("/api/course-structure-templates/:templateId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureCourseStructureTemplateTables();

    const templateId = Number(req.params.templateId);

    if (!templateId) {
      return res.status(400).json({ error: "Valid templateId is required" });
    }

    const result = await pool.query(
      `
      DELETE FROM course_structure_templates
      WHERE id = $1
      RETURNING id, template_name
      `,
      [templateId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Template not found" });
    }

    return res.json({
      success: true,
      deleted: result.rows[0],
    });
  } catch (err) {
    console.error("DELETE /api/course-structure-templates/:templateId failed:", err);
    return res.status(500).json({ error: "Failed to delete course structure template" });
  }
});


app.post("/api/courses/:courseId/apply-structure-template/:templateId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureCourseStructureTemplateTables();

    const courseId = Number(req.params.courseId);
    const templateId = Number(req.params.templateId);
    const replaceExisting = Boolean(req.body.replace_existing || req.body.replaceExisting || false);

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!templateId) {
      return res.status(400).json({ error: "Valid templateId is required" });
    }

    const courseResult = await client.query(
      `
      SELECT
        c.id,
        c.title,
        u.email AS teacher_email
      FROM courses c
      LEFT JOIN users u
        ON u.id = c.teacher_id
      WHERE c.id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const templateResult = await client.query(
      `
      SELECT id, template_name, template_description
      FROM course_structure_templates
      WHERE id = $1
      LIMIT 1
      `,
      [templateId]
    );

    if (templateResult.rows.length === 0) {
      return res.status(404).json({ error: "Template not found" });
    }

    const existingResult = await client.query(
      `
      SELECT COUNT(*)::int AS count
      FROM course_categories
      WHERE course_id = $1
      `,
      [courseId]
    );

    const existingCount = Number(existingResult.rows[0]?.count || 0);

    if (existingCount > 0 && !replaceExisting) {
      return res.status(409).json({
        error: "This course already has Assessment Pathways. Send replace_existing: true to replace them.",
        existing_count: existingCount,
      });
    }

    const templateCategoriesResult = await client.query(
      `
      SELECT id, name, weight_percent, sort_order
      FROM course_structure_template_categories
      WHERE template_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [templateId]
    );

    const templateCategories = templateCategoriesResult.rows;

    if (templateCategories.length === 0) {
      return res.status(400).json({ error: "This template does not contain Assessment Pathways." });
    }

    await client.query("BEGIN");

    if (replaceExisting) {
      await client.query(
        `
        UPDATE assignments
        SET subcategory_id = NULL
        WHERE class_id = $1
        `,
        [courseId]
      );

      await client.query(
        `
        DELETE FROM course_categories
        WHERE course_id = $1
        `,
        [courseId]
      );
    }

    const createdCategories = [];

    for (const templateCategory of templateCategories) {
      const createdCategoryResult = await client.query(
        `
        INSERT INTO course_categories (
          course_id,
          name,
          weight_percent,
          sort_order
        )
        VALUES ($1, $2, $3, $4)
        RETURNING id, course_id, name, weight_percent, sort_order
        `,
        [
          courseId,
          templateCategory.name,
          templateCategory.weight_percent,
          templateCategory.sort_order || 1,
        ]
      );

      const createdCategory = createdCategoryResult.rows[0];

      const templateSubcategoriesResult = await client.query(
        `
        SELECT id, name, weight_percent_of_parent, level_number, sort_order
        FROM course_structure_template_subcategories
        WHERE template_category_id = $1
        ORDER BY sort_order ASC, id ASC
        `,
        [templateCategory.id]
      );

      const createdSubcategories = [];

      for (const templateSubcategory of templateSubcategoriesResult.rows) {
        const createdSubcategoryResult = await client.query(
          `
          INSERT INTO category_subcategories (
            course_category_id,
            name,
            weight_percent_of_parent,
            level_number,
            sort_order
          )
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id, course_category_id AS category_id, name, weight_percent_of_parent, level_number, sort_order
          `,
          [
            createdCategory.id,
            templateSubcategory.name,
            templateSubcategory.weight_percent_of_parent,
            templateSubcategory.level_number,
            templateSubcategory.sort_order || 1,
          ]
        );

        createdSubcategories.push(createdSubcategoryResult.rows[0]);
      }

      createdCategories.push({
        ...createdCategory,
        subcategories: createdSubcategories,
      });
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      course: courseResult.rows[0],
      template: templateResult.rows[0],
      replaced_existing: replaceExisting,
      category_count: createdCategories.length,
      subcategory_count: createdCategories.reduce(
        (sum, category) => sum + Number(category.subcategories?.length || 0),
        0
      ),
      categories: createdCategories,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("Apply structure template rollback failed:", rollbackErr);
    }

    console.error("POST /api/courses/:courseId/apply-structure-template/:templateId failed:", err);
    return res.status(500).json({ error: "Failed to apply course structure template" });
  } finally {
    client.release();
  }
});


app.post("/api/courses/:courseId/save-structure-template", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureCourseStructureTemplateTables();

    const courseId = Number(req.params.courseId);
    const templateName = String(req.body.template_name || "").trim();
    const templateDescription = String(req.body.template_description || "").trim();
    const teacherEmail = String(req.body.teacher_email || "").trim().toLowerCase();

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!templateName) {
      return res.status(400).json({ error: "Template name is required" });
    }

    const courseResult = await client.query(
      `
      SELECT
        c.id,
        c.title,
        u.email AS teacher_email
      FROM courses c
      LEFT JOIN users u
        ON u.id = c.teacher_id
      WHERE c.id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const categoriesResult = await client.query(
      `
      SELECT id, name, weight_percent, sort_order
      FROM course_categories
      WHERE course_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [courseId]
    );

    const categories = categoriesResult.rows;

    if (categories.length === 0) {
      return res.status(400).json({
        error: "This course does not have Assessment Pathways yet. Create pathways before saving a template.",
      });
    }

    await client.query("BEGIN");

    const templateResult = await client.query(
      `
      INSERT INTO course_structure_templates (
        template_name,
        template_description,
        source_course_id,
        created_by_teacher_email,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, NOW(), NOW())
      RETURNING id, template_name, template_description, source_course_id, created_by_teacher_email, created_at, updated_at
      `,
      [
        templateName,
        templateDescription,
        courseId,
        teacherEmail || courseResult.rows[0]?.teacher_email || "",
      ]
    );

    const template = templateResult.rows[0];
    const savedCategories = [];

    for (const category of categories) {
      const templateCategoryResult = await client.query(
        `
        INSERT INTO course_structure_template_categories (
          template_id,
          name,
          weight_percent,
          sort_order
        )
        VALUES ($1, $2, $3, $4)
        RETURNING id, template_id, name, weight_percent, sort_order
        `,
        [
          template.id,
          category.name,
          category.weight_percent,
          category.sort_order || 1,
        ]
      );

      const templateCategory = templateCategoryResult.rows[0];

      const subcategoriesResult = await client.query(
        `
        SELECT id, name, weight_percent_of_parent, level_number, sort_order
        FROM category_subcategories
        WHERE course_category_id = $1
        ORDER BY sort_order ASC, id ASC
        `,
        [category.id]
      );

      const savedSubcategories = [];

      for (const subcategory of subcategoriesResult.rows) {
        const templateSubcategoryResult = await client.query(
          `
          INSERT INTO course_structure_template_subcategories (
            template_category_id,
            name,
            weight_percent_of_parent,
            level_number,
            sort_order
          )
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id, template_category_id, name, weight_percent_of_parent, level_number, sort_order
          `,
          [
            templateCategory.id,
            subcategory.name,
            subcategory.weight_percent_of_parent,
            subcategory.level_number,
            subcategory.sort_order || 1,
          ]
        );

        savedSubcategories.push(templateSubcategoryResult.rows[0]);
      }

      savedCategories.push({
        ...templateCategory,
        subcategories: savedSubcategories,
      });
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      template,
      category_count: savedCategories.length,
      subcategory_count: savedCategories.reduce(
        (sum, category) => sum + Number(category.subcategories?.length || 0),
        0
      ),
      categories: savedCategories,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("Save structure template rollback failed:", rollbackErr);
    }

    console.error("POST /api/courses/:courseId/save-structure-template failed:", err);
    return res.status(500).json({ error: "Failed to save course structure template" });
  } finally {
    client.release();
  }
});


/* LEARNING PATHS API */
app.get("/api/courses/:courseId/learning-paths", authenticateJWT, requireRole("admin", "teacher", "student", "observer"), async (req, res) => {
  try {
    await ensureLearningPathItemTables();
    const requestedCourseId = Number(req.params.courseId);

    if (!requestedCourseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }
    const courseId = await resolveContentCourseId(requestedCourseId);
    if (!courseId) return res.status(404).json({ error: "Course not found" });

    const courseResult = await pool.query(
      `
      SELECT id, title
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const pathsResult = await pool.query(
      `
      SELECT
        id,
        course_id,
        grading_category_id,
        title,
        description,
        sort_order,
        is_published,
        created_at,
        updated_at
      FROM learning_paths
      WHERE course_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [courseId]
    );

    return res.json({
      success: true,
      course: courseResult.rows[0],
      learning_paths: pathsResult.rows,
    });
  } catch (err) {
    console.error("GET /api/courses/:courseId/learning-paths failed:", err);
    console.error(err);
return res.status(500).json({ error: err.message });
  }
});

app.post(
  "/api/courses/:courseId/categories/:categoryId/learning-path",
  authenticateJWT,
  requireRole("admin", "teacher"),
  async (req, res) => {
    try {
      await ensureLearningPathItemTables();
      const requestedCourseId = Number(req.params.courseId);
      const categoryId = Number(req.params.categoryId);

      if (!requestedCourseId || !categoryId) {
        return res.status(400).json({ error: "Valid courseId and categoryId are required" });
      }
      const courseId = await resolveContentCourseId(requestedCourseId);
      if (!courseId) return res.status(404).json({ error: "Course not found" });

      const categoryResult = await pool.query(
        `
        SELECT id, course_id, name, sort_order
        FROM course_categories
        WHERE id = $1 AND course_id = $2
        LIMIT 1
        `,
        [categoryId, courseId]
      );

      if (categoryResult.rows.length === 0) {
        return res.status(404).json({ error: "Grading Pathway not found" });
      }

      const category = categoryResult.rows[0];
      const result = await pool.query(
        `
        INSERT INTO learning_paths (
          course_id,
          grading_category_id,
          title,
          description,
          sort_order,
          is_published,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, false, NOW(), NOW())
        ON CONFLICT (grading_category_id)
        DO UPDATE SET
          title = EXCLUDED.title,
          updated_at = NOW()
        RETURNING *
        `,
        [
          courseId,
          categoryId,
          category.name,
          "Learning resources and activities for this Grading Pathway.",
          Number(category.sort_order || 1),
        ]
      );

      return res.json({ success: true, learning_path: result.rows[0] });
    } catch (err) {
      console.error("POST category Learning Path failed:", err);
      return res.status(500).json({ error: "Failed to prepare Grading Pathway resources" });
    }
  }
);

app.post("/api/courses/:courseId/learning-paths", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const requestedCourseId = Number(req.params.courseId);
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();

    if (!requestedCourseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!title) {
      return res.status(400).json({ error: "Learning path title is required" });
    }
    const courseId = await resolveContentCourseId(requestedCourseId);
    if (!courseId) return res.status(404).json({ error: "Course not found" });

    const courseResult = await pool.query(
      `
      SELECT id, title
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const sortResult = await pool.query(
      `
      SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
      FROM learning_paths
      WHERE course_id = $1
      `,
      [courseId]
    );

    const nextSortOrder = Number(sortResult.rows[0]?.next_sort_order || 1);

    const result = await pool.query(
      `
      INSERT INTO learning_paths (
        course_id,
        title,
        description,
        sort_order,
        is_published,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, false, NOW(), NOW())
      RETURNING
        id,
        course_id,
        title,
        description,
        sort_order,
        is_published,
        created_at,
        updated_at
      `,
      [courseId, title, description, nextSortOrder]
    );

    return res.json({
      success: true,
      learning_path: result.rows[0],
    });
  } catch (err) {
    console.error("POST /api/courses/:courseId/learning-paths failed:", err);
    return res.status(500).json({ error: "Failed to create learning path" });
  }
});


app.post("/api/learning-paths/:learningPathId/reorder", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureLearningPathItemTables();

    const learningPathId = Number(req.params.learningPathId);
    const direction = String(req.body.direction || "").trim().toLowerCase();

    if (!learningPathId) {
      return res.status(400).json({ error: "Valid learningPathId is required" });
    }

    if (!["up", "down"].includes(direction)) {
      return res.status(400).json({ error: "Direction must be up or down" });
    }

    await client.query("BEGIN");

    const currentResult = await client.query(
      `
      SELECT id, course_id, sort_order
      FROM learning_paths
      WHERE id = $1
      LIMIT 1
      `,
      [learningPathId]
    );

    if (currentResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Learning Path not found" });
    }

    const current = currentResult.rows[0];

    await client.query(
      `
      WITH ordered AS (
        SELECT
          id,
          ROW_NUMBER() OVER (ORDER BY sort_order ASC, id ASC) AS new_sort_order
        FROM learning_paths
        WHERE course_id = $1
      )
      UPDATE learning_paths lp
      SET sort_order = ordered.new_sort_order
      FROM ordered
      WHERE lp.id = ordered.id
      `,
      [current.course_id]
    );

    const refreshedCurrentResult = await client.query(
      `
      SELECT id, course_id, sort_order
      FROM learning_paths
      WHERE id = $1
      LIMIT 1
      `,
      [learningPathId]
    );

    const refreshedCurrent = refreshedCurrentResult.rows[0];

    const neighborResult = await client.query(
      direction === "up"
        ? `
          SELECT id, sort_order
          FROM learning_paths
          WHERE course_id = $1
            AND sort_order < $2
          ORDER BY sort_order DESC, id DESC
          LIMIT 1
          `
        : `
          SELECT id, sort_order
          FROM learning_paths
          WHERE course_id = $1
            AND sort_order > $2
          ORDER BY sort_order ASC, id ASC
          LIMIT 1
          `,
      [refreshedCurrent.course_id, refreshedCurrent.sort_order]
    );

    if (neighborResult.rows.length === 0) {
      await client.query("COMMIT");
      return res.json({
        success: true,
        moved: false,
        reason: direction === "up" ? "Already first" : "Already last",
      });
    }

    const neighbor = neighborResult.rows[0];

    await client.query(
      `
      UPDATE learning_paths
      SET sort_order = CASE
        WHEN id = $1 THEN $4
        WHEN id = $3 THEN $2
        ELSE sort_order
      END,
      updated_at = NOW()
      WHERE id IN ($1, $3)
      `,
      [
        refreshedCurrent.id,
        refreshedCurrent.sort_order,
        neighbor.id,
        neighbor.sort_order,
      ]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      moved: true,
      learning_path_id: refreshedCurrent.id,
      swapped_with_learning_path_id: neighbor.id,
      direction,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/learning-paths/:learningPathId/reorder rollback failed:", rollbackErr);
    }

    console.error("POST /api/learning-paths/:learningPathId/reorder failed:", err);
    return res.status(500).json({ error: "Failed to reorder Learning Path" });
  } finally {
    client.release();
  }
});


app.post("/api/learning-paths/:learningPathId/duplicate", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureLearningPathItemTables();

    const learningPathId = Number(req.params.learningPathId);
    const requestedTitle = String(req.body.title || "").trim();

    if (!learningPathId) {
      return res.status(400).json({ error: "Valid learningPathId is required" });
    }

    await client.query("BEGIN");

    const sourceResult = await client.query(
      `
      SELECT id, course_id, title, description, is_published
      FROM learning_paths
      WHERE id = $1
      LIMIT 1
      `,
      [learningPathId]
    );

    if (sourceResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Learning Path not found" });
    }

    const source = sourceResult.rows[0];
    const newTitle = requestedTitle || `${source.title} Copy`;

    const sortResult = await client.query(
      `
      SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
      FROM learning_paths
      WHERE course_id = $1
      `,
      [source.course_id]
    );

    const nextSortOrder = Number(sortResult.rows[0]?.next_sort_order || 1);

    const duplicatedPathResult = await client.query(
      `
      INSERT INTO learning_paths (
        course_id,
        title,
        description,
        sort_order,
        is_published,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, false, NOW(), NOW())
      RETURNING
        id,
        course_id,
        title,
        description,
        sort_order,
        is_published,
        created_at,
        updated_at
      `,
      [
        source.course_id,
        newTitle,
        source.description || "",
        nextSortOrder,
      ]
    );

    const duplicatedPath = duplicatedPathResult.rows[0];

    const sourceItemsResult = await client.query(
      `
      SELECT
        item_type,
        title,
        description,
        resource_url,
        assignment_id,
        sort_order,
        is_required
      FROM learning_path_items
      WHERE learning_path_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [learningPathId]
    );

    let copiedItemCount = 0;

    for (const item of sourceItemsResult.rows) {
      await client.query(
        `
        INSERT INTO learning_path_items (
          learning_path_id,
          item_type,
          title,
          description,
          resource_url,
          assignment_id,
          sort_order,
          is_required,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
        `,
        [
          duplicatedPath.id,
          item.item_type || "lesson",
          item.title || "Learning Path Item",
          item.description || "",
          item.resource_url || "",
          item.assignment_id || null,
          item.sort_order || copiedItemCount + 1,
          item.is_required === false ? false : true,
        ]
      );

      copiedItemCount += 1;
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      learning_path: duplicatedPath,
      copied: {
        items: copiedItemCount,
      },
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/learning-paths/:learningPathId/duplicate rollback failed:", rollbackErr);
    }

    console.error("POST /api/learning-paths/:learningPathId/duplicate failed:", err);
    return res.status(500).json({ error: "Failed to duplicate Learning Path" });
  } finally {
    client.release();
  }
});

app.delete("/api/learning-paths/:learningPathId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const learningPathId = Number(req.params.learningPathId);

    if (!learningPathId) {
      return res.status(400).json({ error: "Valid learningPathId is required" });
    }

    const result = await pool.query(
      `
      DELETE FROM learning_paths
      WHERE id = $1
      RETURNING id, course_id, title
      `,
      [learningPathId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Learning path not found" });
    }

    return res.json({
      success: true,
      deleted: result.rows[0],
    });
  } catch (err) {
    console.error("DELETE /api/learning-paths/:learningPathId failed:", err);
    return res.status(500).json({ error: "Failed to delete learning path" });
  }
});


/* LEARNING PATH ITEMS API */
app.get("/api/learning-paths/:learningPathId/items", authenticateJWT, requireRole("admin", "teacher", "student", "observer"), async (req, res) => {
  try {
    await ensureLearningPathItemTables();

    const learningPathId = Number(req.params.learningPathId);

    if (!learningPathId) {
      return res.status(400).json({ error: "Valid learningPathId is required" });
    }

    const result = await pool.query(
      `
      SELECT
  lpi.id,
  lpi.learning_path_id,
  lpi.item_type,
  lpi.title,
  lpi.description,
  lpi.resource_url,
  a.title AS assignment_title,
  lpi.sort_order,
  lpi.is_required,
  lpi.created_at,
  lpi.updated_at
FROM learning_path_items lpi
LEFT JOIN assignments a ON a.id = lpi.assignment_id
WHERE lpi.learning_path_id = $1
  AND (a.cohort_id IS NULL OR $2 IN ('admin','teacher') OR EXISTS (
    SELECT 1 FROM class_enrollments audience WHERE audience.class_id=a.cohort_id
    AND (($2='student' AND audience.student_user_id=$3) OR ($2='observer' AND EXISTS (
      SELECT 1 FROM observer_student_links osl WHERE osl.observer_user_id=$3 AND osl.student_user_id=audience.student_user_id)))
  ))
ORDER BY lpi.sort_order ASC, lpi.id ASC
      `,
      [learningPathId, req.user.role, Number(req.user.id)]
    );

    return res.json({
      success: true,
      learning_path_id: learningPathId,
      items: result.rows,
    });
  } catch (err) {
    console.error("GET /api/learning-paths/:learningPathId/items failed:", err);
    return res.status(500).json({ error: err.message });
  }
});

app.post("/api/learning-paths/:learningPathId/items", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureLearningPathItemTables();

    const learningPathId = Number(req.params.learningPathId);
    const itemType = String(req.body.item_type || "lesson").trim().toLowerCase();
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const resourceUrl = String(req.body.resource_url || "").trim();
    const assignmentId = req.body.assignment_id ? Number(req.body.assignment_id) : null;
    const isRequired = req.body.is_required === undefined ? true : Boolean(req.body.is_required);

    if (!learningPathId) {
      return res.status(400).json({ error: "Valid learningPathId is required" });
    }

    if (!title) {
      return res.status(400).json({ error: "Learning path item title is required" });
    }

    const pathResult = await pool.query(
      `
      SELECT id
      FROM learning_paths
      WHERE id = $1
      LIMIT 1
      `,
      [learningPathId]
    );

    if (pathResult.rows.length === 0) {
      return res.status(404).json({ error: "Learning path not found" });
    }

    const sortResult = await pool.query(
      `
      SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
      FROM learning_path_items
      WHERE learning_path_id = $1
      `,
      [learningPathId]
    );

    const nextSortOrder = Number(sortResult.rows[0]?.next_sort_order || 1);

    const result = await pool.query(
      `
      INSERT INTO learning_path_items (
        learning_path_id,
        item_type,
        title,
        description,
        resource_url,
        assignment_id,
        sort_order,
        is_required,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
      RETURNING
        id,
        learning_path_id,
        item_type,
        title,
        description,
        resource_url,
        assignment_id,
        sort_order,
        is_required,
        created_at,
        updated_at
      `,
      [
        learningPathId,
        itemType,
        title,
        description,
        resourceUrl,
        assignmentId,
        nextSortOrder,
        isRequired,
      ]
    );

    return res.json({
      success: true,
      item: result.rows[0],
    });
  } catch (err) {
    console.error("POST /api/learning-paths/:learningPathId/items failed:", err);
    return res.status(500).json({ error: "Failed to create learning path item" });
  }
});



app.post(
  "/api/learning-path-items/:itemId/attachment",
  authenticateJWT,
  requireRole("admin", "teacher"),
  handleTeacherDiskUpload,
  async (req, res) => {
    try {
      await ensureLearningPathItemTables();
      const itemId = Number(req.params.itemId);

      if (!itemId) {
        if (req.file?.path) fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: "Valid itemId is required" });
      }

      if (!req.file) {
        return res.status(400).json({ error: "Resource file is required" });
      }

      const resourceUrl = `/uploads/${req.file.filename}`;
      const result = await pool.query(
        `
        UPDATE learning_path_items
        SET resource_url = $1,
            updated_at = NOW()
        WHERE id = $2
        RETURNING *
        `,
        [resourceUrl, itemId]
      );

      if (result.rows.length === 0) {
        fs.unlink(req.file.path, () => {});
        return res.status(404).json({ error: "Learning path item not found" });
      }

      return res.json({
        success: true,
        item: result.rows[0],
        attachment: {
          original_name: req.file.originalname || req.file.filename,
          resource_url: resourceUrl,
          mime_type: req.file.mimetype || "",
          size_bytes: Number(req.file.size || 0),
        },
      });
    } catch (err) {
      if (req.file?.path) fs.unlink(req.file.path, () => {});
      console.error("POST /api/learning-path-items/:itemId/attachment failed:", err);
      return res.status(500).json({ error: "Failed to upload Learning Path resource" });
    }
  }
);

app.post("/api/learning-paths/:learningPathId/create-lesson", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureLearningPathItemTables();
    await ensureLessonsTables();

      const learningPathId = Number(req.params.learningPathId);
    const title = String(req.body.title || "").trim();
    const content = String(req.body.content || "").trim();

    if (!learningPathId) {
      return res.status(400).json({ error: "Valid learningPathId is required" });
    }

    if (!title) {
      return res.status(400).json({ error: "Lesson title is required" });
    }

    await client.query("BEGIN");

    const pathResult = await client.query(
      `
      SELECT id, course_id, title
      FROM learning_paths
      WHERE id = $1
      LIMIT 1
      `,
      [learningPathId]
    );

    if (pathResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Learning Path not found" });
    }

    const learningPath = pathResult.rows[0];

    const lessonOrderResult = await client.query(
      `
      SELECT COALESCE(MAX(order_index), 0) + 1 AS next_order_index
      FROM lessons
      WHERE course_id = $1
      `,
      [learningPath.course_id]
    );

    const lessonOrderIndex = Number(lessonOrderResult.rows[0]?.next_order_index || 1);

    const lessonResult = await client.query(
      `
      INSERT INTO lessons (
        course_id,
        title,
        content,
        order_index,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, NOW(), NOW())
      RETURNING *
      `,
      [
        learningPath.course_id,
        title,
        content,
        lessonOrderIndex,
      ]
    );

    const lesson = lessonResult.rows[0];

    const itemSortResult = await client.query(
      `
      SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
      FROM learning_path_items
      WHERE learning_path_id = $1
      `,
      [learningPathId]
    );

    const itemSortOrder = Number(itemSortResult.rows[0]?.next_sort_order || 1);

    const itemResult = await client.query(
      `
      INSERT INTO learning_path_items (
        learning_path_id,
        item_type,
        title,
        description,
        resource_url,
        sort_order,
        is_required,
        created_at,
        updated_at
      )
      VALUES ($1, 'lesson', $2, $3, '', $4, $5, true, NOW(), NOW())
      RETURNING *
      `,
      [
        learningPathId,
        lesson.title,
        lesson.content || "",
        lesson.id,
        itemSortOrder,
      ]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      lesson,
      learning_path_item: itemResult.rows[0],
      learning_path: learningPath,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/learning-paths/:learningPathId/create-lesson rollback failed:", rollbackErr);
    }

    console.error("POST /api/learning-paths/:learningPathId/create-lesson failed:", err);
    return res.status(500).json({ error: "Failed to create lesson from Learning Path" });
  } finally {
    client.release();
  }
});

app.post("/api/learning-paths/:learningPathId/create-assignment", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureLearningPathItemTables();

    const learningPathId = Number(req.params.learningPathId);
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const dueDate = req.body.due_date || null;
    const subcategoryId = req.body.subcategory_id ? Number(req.body.subcategory_id) : null;
    const teacherId = req.body.teacher_id ? Number(req.body.teacher_id) : null;

    if (!learningPathId) {
      return res.status(400).json({ error: "Valid learningPathId is required" });
    }

    if (!title) {
      return res.status(400).json({ error: "Assignment title is required" });
    }

    if (!subcategoryId) {
      return res.status(400).json({ error: "Evidence tier is required" });
    }

    await client.query("BEGIN");

    const pathResult = await client.query(
      `
      SELECT id, course_id, title
      FROM learning_paths
      WHERE id = $1
      LIMIT 1
      `,
      [learningPathId]
    );

    if (pathResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Learning path not found" });
    }

    const learningPath = pathResult.rows[0];

    const assignmentSortResult = await client.query(
      `
      SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
      FROM assignments
      WHERE class_id = $1
      `,
      [learningPath.course_id]
    );

    const assignmentSortOrder = Number(assignmentSortResult.rows[0]?.next_sort_order || 1);

    const assignmentResult = await client.query(
      `
      INSERT INTO assignments (
        class_id,
        teacher_id,
        title,
        description,
        due_date,
        subcategory_id,
        is_published,
        sort_order
      )
      VALUES ($1, $2, $3, $4, $5, $6, true, $7)
      RETURNING *
      `,
      [
        learningPath.course_id,
        teacherId,
        title,
        description,
        dueDate,
        subcategoryId,
        assignmentSortOrder,
      ]
    );

    const assignment = assignmentResult.rows[0];

    const itemSortResult = await client.query(
      `
      SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
      FROM learning_path_items
      WHERE learning_path_id = $1
      `,
      [learningPathId]
    );

    const itemSortOrder = Number(itemSortResult.rows[0]?.next_sort_order || 1);

    const itemResult = await client.query(
      `
      INSERT INTO learning_path_items (
        learning_path_id,
        item_type,
        title,
        description,
        resource_url,
        assignment_id,
        sort_order,
        is_required,
        created_at,
        updated_at
      )
      VALUES ($1, 'assignment', $2, $3, '', $4, $5, true, NOW(), NOW())
      RETURNING *
      `,
      [
        learningPathId,
        assignment.title,
        assignment.description || "",
        assignment.id,
        itemSortOrder,
      ]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      assignment,
      learning_path_item: itemResult.rows[0],
      learning_path: learningPath,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/learning-paths/:learningPathId/create-assignment rollback failed:", rollbackErr);
    }

    console.error("POST /api/learning-paths/:learningPathId/create-assignment failed:", err);
    return res.status(500).json({ error: "Failed to create assignment from learning path" });
  } finally {
    client.release();
  }
});


app.post("/api/learning-path-items/:itemId/reorder", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureLearningPathItemTables();

    const itemId = Number(req.params.itemId);
    const direction = String(req.body.direction || "").trim().toLowerCase();

    if (!itemId) {
      return res.status(400).json({ error: "Valid itemId is required" });
    }

    if (!["up", "down"].includes(direction)) {
      return res.status(400).json({ error: "Direction must be up or down" });
    }

    await client.query("BEGIN");

    const currentResult = await client.query(
      `
      SELECT id, learning_path_id, sort_order
      FROM learning_path_items
      WHERE id = $1
      LIMIT 1
      `,
      [itemId]
    );

    if (currentResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Learning Path item not found" });
    }

    const current = currentResult.rows[0];

    await client.query(
      `
      WITH ordered AS (
        SELECT
          id,
          ROW_NUMBER() OVER (ORDER BY sort_order ASC, id ASC) AS new_sort_order
        FROM learning_path_items
        WHERE learning_path_id = $1
      )
      UPDATE learning_path_items lpi
      SET sort_order = ordered.new_sort_order
      FROM ordered
      WHERE lpi.id = ordered.id
      `,
      [current.learning_path_id]
    );

    const refreshedCurrentResult = await client.query(
      `
      SELECT id, learning_path_id, sort_order
      FROM learning_path_items
      WHERE id = $1
      LIMIT 1
      `,
      [itemId]
    );

    const refreshedCurrent = refreshedCurrentResult.rows[0];

    const neighborResult = await client.query(
      direction === "up"
        ? `
          SELECT id, sort_order
          FROM learning_path_items
          WHERE learning_path_id = $1
            AND sort_order < $2
          ORDER BY sort_order DESC, id DESC
          LIMIT 1
          `
        : `
          SELECT id, sort_order
          FROM learning_path_items
          WHERE learning_path_id = $1
            AND sort_order > $2
          ORDER BY sort_order ASC, id ASC
          LIMIT 1
          `,
      [refreshedCurrent.learning_path_id, refreshedCurrent.sort_order]
    );

    if (neighborResult.rows.length === 0) {
      await client.query("COMMIT");
      return res.json({
        success: true,
        moved: false,
        reason: direction === "up" ? "Already first" : "Already last",
      });
    }

    const neighbor = neighborResult.rows[0];

    await client.query(
      `
      UPDATE learning_path_items
      SET sort_order = CASE
        WHEN id = $1 THEN $4
        WHEN id = $3 THEN $2
        ELSE sort_order
      END,
      updated_at = NOW()
      WHERE id IN ($1, $3)
      `,
      [
        refreshedCurrent.id,
        refreshedCurrent.sort_order,
        neighbor.id,
        neighbor.sort_order,
      ]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      moved: true,
      item_id: refreshedCurrent.id,
      swapped_with_item_id: neighbor.id,
      direction,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/learning-path-items/:itemId/reorder rollback failed:", rollbackErr);
    }

    console.error("POST /api/learning-path-items/:itemId/reorder failed:", err);
    return res.status(500).json({ error: "Failed to reorder Learning Path item" });
  } finally {
    client.release();
  }
});

app.put("/api/learning-path-items/:itemId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureLearningPathItemTables();

    const itemId = Number(req.params.itemId);
    const itemType = String(req.body.item_type || "lesson").trim().toLowerCase();
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const resourceUrl = String(req.body.resource_url || "").trim();
    const assignmentId = req.body.assignment_id ? Number(req.body.assignment_id) : null;
    const sortOrder = req.body.sort_order ? Number(req.body.sort_order) : 1;
    const isRequired = req.body.is_required === undefined ? true : Boolean(req.body.is_required);

    if (!itemId) {
      return res.status(400).json({ error: "Valid itemId is required" });
    }

    if (!title) {
      return res.status(400).json({ error: "Learning path item title is required" });
    }

    const result = await pool.query(
      `
      UPDATE learning_path_items
      SET item_type = $1,
          title = $2,
          description = $3,
          resource_url = $4,
          assignment_id = $5,
          sort_order = $6,
          is_required = $7,
          updated_at = NOW()
      WHERE id = $8
      RETURNING
        id,
        learning_path_id,
        item_type,
        title,
        description,
        resource_url,
        assignment_id,
        sort_order,
        is_required,
        created_at,
        updated_at
      `,
      [itemType, title, description, resourceUrl, assignmentId, sortOrder, isRequired, itemId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Learning path item not found" });
    }

    return res.json({
      success: true,
      item: result.rows[0],
    });
  } catch (err) {
    console.error("PUT /api/learning-path-items/:itemId failed:", err);
    return res.status(500).json({ error: "Failed to update learning path item" });
  }
});

app.delete("/api/learning-path-items/:itemId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureLearningPathItemTables();

    const itemId = Number(req.params.itemId);

    if (!itemId) {
      return res.status(400).json({ error: "Valid itemId is required" });
    }

    const result = await pool.query(
      `
      DELETE FROM learning_path_items
      WHERE id = $1
      RETURNING id, learning_path_id, title
      `,
      [itemId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Learning path item not found" });
    }

    return res.json({
      success: true,
      deleted: result.rows[0],
    });
  } catch (err) {
    console.error("DELETE /api/learning-path-items/:itemId failed:", err);
    return res.status(500).json({ error: "Failed to delete learning path item" });
  }
});


async function applyEnglishStudiesCompetencyTemplate(client, courseId) {
  const learningCategories = [
    ["Literary Analysis", 20, 1],
    ["Formal Writing", 20, 2],
    ["Comparative & Synthesis", 20, 3],
    ["Media Literacy", 20, 4],
    ["Reflection & Collaboration", 20, 5],
  ];

  const tiers = [
    ["Tier 1 — Practice / Foundational Evidence", 40, 1, 1],
    ["Tier 2 — Application / Developing Evidence", 35, 2, 2],
    ["Tier 3 — Mastery / Major Evidence", 25, 3, 3],
  ];

  const createdCategories = [];

  for (const [categoryName, weightPercent, sortOrder] of learningCategories) {
    const categoryResult = await client.query(
      `
      INSERT INTO course_categories (course_id, name, weight_percent, sort_order)
      VALUES ($1, $2, $3, $4)
      RETURNING id, name, weight_percent, sort_order
      `,
      [courseId, categoryName, weightPercent, sortOrder]
    );

    const category = categoryResult.rows[0];
    const createdTiers = [];

    for (const [tierName, tierWeight, levelNumber, tierSortOrder] of tiers) {
      const subcategoryResult = await client.query(
        `
        INSERT INTO category_subcategories (
          course_category_id,
          name,
          weight_percent_of_parent,
          level_number,
          sort_order
        )
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, name, weight_percent_of_parent, level_number, sort_order
        `,
        [category.id, tierName, tierWeight, levelNumber, tierSortOrder]
      );

      createdTiers.push(subcategoryResult.rows[0]);
    }

    createdCategories.push({
      ...category,
      subcategories: createdTiers,
    });
  }

  return createdCategories;
}


/* CREATE COURSE */
app.post("/api/courses", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureCourseTypeColumn();

    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const teacherEmail = String(req.body.teacher_email || "").trim().toLowerCase();
    const requestedCourseType = String(req.body.course_type || "custom_competency").trim();
    const startsAsLive = !getApprovedSectionIdentity(title);

    const allowedCourseTypes = new Set([
      "english_11_template",
      "english_12_template",
      "custom_competency",
    ]);

    const courseType = allowedCourseTypes.has(requestedCourseType)
      ? requestedCourseType
      : "custom_competency";

    if (!title) {
      return res.status(400).json({ error: "Course title is required" });
    }

    await client.query("BEGIN");

    let teacherId = null;

    if (teacherEmail) {
      const teacherResult = await client.query(
        `
        SELECT id
        FROM users
        WHERE LOWER(email) = $1
          AND LOWER(role) IN ('teacher', 'admin')
        LIMIT 1
        `,
        [teacherEmail]
      );

      if (teacherResult.rows.length > 0) {
        teacherId = teacherResult.rows[0].id;
      }
    }

    if (!teacherId) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        error: "A valid teacher email is required to create a course.",
      });
    }

    const result = await client.query(
      `
      INSERT INTO courses (course_name, title, description, teacher_id, course_type, is_live)
      VALUES ($1, $1, $2, $3, $4, $5)
      RETURNING id, course_name, title, description, teacher_id, course_type, school_id, term_id, is_live, created_at
      `,
      [title, description, teacherId, courseType, startsAsLive]
    );

    const course = result.rows[0];

    await client.query(
      `
      INSERT INTO course_teachers (course_id, teacher_id, role)
      VALUES ($1, $2, 'owner')
      ON CONFLICT (course_id, teacher_id) DO UPDATE
      SET role = 'owner'
      `,
      [course.id, teacherId]
    );

    const davidAdminResult = await client.query(
      `
      SELECT id
      FROM users
      WHERE LOWER(email) = LOWER('davidbrecht@cbcschools.ca')
      LIMIT 1
      `
    );

    if (davidAdminResult.rows.length > 0) {
      await client.query(
        `
        INSERT INTO course_teachers (course_id, teacher_id, role)
        VALUES ($1, $2, 'admin')
        ON CONFLICT (course_id, teacher_id) DO UPDATE
        SET role = 'admin'
        `,
        [course.id, davidAdminResult.rows[0].id]
      );
    }

    let templateCategories = [];

    if (courseType === "english_11_template" || courseType === "english_12_template") {
      templateCategories = await applyEnglishStudiesCompetencyTemplate(client, course.id);
    }

    await client.query("COMMIT");

    return res.json({
      ...course,
      template_applied: courseType === "english_11_template" || courseType === "english_12_template",
      template_category_count: templateCategories.length,
      template_subcategory_count: templateCategories.reduce(
        (sum, category) => sum + Number(category.subcategories?.length || 0),
        0
      ),
      template_categories: templateCategories,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/courses rollback failed:", rollbackErr);
    }

    console.error("POST /api/courses failed:", err);
    return res.status(500).json({
      error: "Failed to create course",
      detail: err.message || String(err),
      code: err.code || null,
    });
  } finally {
    client.release();
  }
});


/* DUPLICATE COURSE */
app.post("/api/courses/:courseId/duplicate", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureAssignmentSectionTables();

    const sourceCourseId = Number(req.params.courseId);
    const requestedTitle = String(req.body.title || "").trim();

    if (!sourceCourseId) {
      return res.status(400).json({ error: "Valid source courseId is required" });
    }

    const sourceCourseResult = await client.query(
      `
      SELECT id, title, description, teacher_id, course_type, school_id, term_id
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [sourceCourseId]
    );

    if (sourceCourseResult.rows.length === 0) {
      return res.status(404).json({ error: "Source course not found" });
    }

    const sourceCourse = sourceCourseResult.rows[0];
    const newTitle = requestedTitle || `${sourceCourse.title} Copy`;

    await client.query("BEGIN");

    const newCourseResult = await client.query(
      `
      INSERT INTO courses (title, description, teacher_id, course_type, school_id, term_id, is_live)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, title, description, teacher_id, course_type, school_id, term_id, is_live, created_at
      `,
      [
        newTitle,
        sourceCourse.description || "",
        sourceCourse.teacher_id || null,
        sourceCourse.course_type || "custom_competency",
        sourceCourse.school_id || null,
        sourceCourse.term_id || null,
        !getApprovedSectionIdentity(newTitle),
      ]
    );

    const newCourse = newCourseResult.rows[0];

    const categoryResult = await client.query(
      `
      SELECT id, name, weight_percent, sort_order
      FROM course_categories
      WHERE course_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [sourceCourseId]
    );

    const categoryIdMap = new Map();
    const subcategoryIdMap = new Map();
    let copiedCategoryCount = 0;
    let copiedSubcategoryCount = 0;
    let copiedAssignmentCount = 0;
    let copiedSectionCount = 0;

    for (const category of categoryResult.rows) {
      const newCategoryResult = await client.query(
        `
        INSERT INTO course_categories (course_id, name, weight_percent, sort_order)
        VALUES ($1, $2, $3, $4)
        RETURNING id, name, weight_percent, sort_order
        `,
        [
          newCourse.id,
          category.name,
          Number(category.weight_percent || 0),
          Number(category.sort_order || 1),
        ]
      );

      const newCategory = newCategoryResult.rows[0];
      categoryIdMap.set(Number(category.id), Number(newCategory.id));
      copiedCategoryCount += 1;

      const subcategoryResult = await client.query(
        `
        SELECT id, name, weight_percent_of_parent, level_number, sort_order
        FROM category_subcategories
        WHERE course_category_id = $1
        ORDER BY sort_order ASC, id ASC
        `,
        [category.id]
      );

      for (const subcategory of subcategoryResult.rows) {
        const newSubcategoryResult = await client.query(
          `
          INSERT INTO category_subcategories (
            course_category_id,
            name,
            weight_percent_of_parent,
            level_number,
            sort_order
          )
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id, name, weight_percent_of_parent, level_number, sort_order
          `,
          [
            newCategory.id,
            subcategory.name,
            Number(subcategory.weight_percent_of_parent || 0),
            subcategory.level_number === null || subcategory.level_number === undefined
              ? null
              : Number(subcategory.level_number),
            Number(subcategory.sort_order || 1),
          ]
        );

        const newSubcategory = newSubcategoryResult.rows[0];
        subcategoryIdMap.set(Number(subcategory.id), Number(newSubcategory.id));
        copiedSubcategoryCount += 1;
      }
    }

    const assignmentResult = await client.query(
      `
      SELECT id, teacher_id, title, description, points_possible, available_from, due_date, subcategory_id, is_published
      FROM assignments
      WHERE class_id = $1
      ORDER BY id ASC
      `,
      [sourceCourseId]
    );

    for (const assignment of assignmentResult.rows) {
      const oldSubcategoryId = assignment.subcategory_id ? Number(assignment.subcategory_id) : null;
      const newSubcategoryId = oldSubcategoryId ? subcategoryIdMap.get(oldSubcategoryId) || null : null;

      const newAssignmentResult = await client.query(
        `
        INSERT INTO assignments (
          class_id,
          teacher_id,
          title,
          description,
          points_possible,
          available_from,
          due_date,
          subcategory_id,
          is_published
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id
        `,
        [
          newCourse.id,
          assignment.teacher_id || sourceCourse.teacher_id || null,
          assignment.title,
          assignment.description || "",
          Number(assignment.points_possible || 100),
          assignment.available_from || null,
          assignment.due_date || null,
          newSubcategoryId,
          assignment.is_published === false ? false : true,
        ]
      );

      const newAssignmentId = Number(newAssignmentResult.rows[0].id);
      await client.query(`UPDATE assignments SET submission_required = original.submission_required, scoring_method = original.scoring_method, max_attempts = original.max_attempts FROM assignments original WHERE original.id=$1 AND assignments.id=$2`, [assignment.id, newAssignmentId]);
      copiedAssignmentCount += 1;

      const sectionResult = await client.query(
        `
        SELECT section_name, competency_bucket, max_points, section_weight, sort_order
        FROM assignment_sections
        WHERE assignment_id = $1
        ORDER BY sort_order ASC, id ASC
        `,
        [assignment.id]
      );

      for (const section of sectionResult.rows) {
        await client.query(
          `
          INSERT INTO assignment_sections (
            assignment_id,
            section_name,
            competency_bucket,
            max_points,
            section_weight,
            sort_order
          )
          VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            newAssignmentId,
            section.section_name,
            section.competency_bucket,
            Number(section.max_points || 0),
            Number(section.section_weight || 1),
            Number(section.sort_order || 1),
          ]
        );

        copiedSectionCount += 1;
      }
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      course: newCourse,
      copied: {
        categories: copiedCategoryCount,
        subcategories: copiedSubcategoryCount,
        assignments: copiedAssignmentCount,
        assignment_sections: copiedSectionCount,
      },
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/courses/:courseId/duplicate rollback failed:", rollbackErr);
    }

    console.error("POST /api/courses/:courseId/duplicate failed:", err);
    return res.status(500).json({ error: "Failed to duplicate course" });
  } finally {
    client.release();
  }
});


/* DELETE COURSE */

/* UPDATE COURSE TITLE AND OVERVIEW */
app.put("/api/courses/:courseId/overview", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const requestedCourseId = Number(req.params.courseId);
    const requestedTitle = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();

    if (!requestedCourseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!requestedTitle) {
      return res.status(400).json({ error: "Course title is required" });
    }

    const courseResult = await pool.query(
      `SELECT id, master_course_id, master_title, section_code FROM courses WHERE id = $1 LIMIT 1`,
      [requestedCourseId]
    );
    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }
    const courseId = Number(courseResult.rows[0].master_course_id || courseResult.rows[0].id);
    const contentResult = await pool.query(
      `SELECT master_course_id, master_title, section_code FROM courses WHERE id = $1 LIMIT 1`,
      [courseId]
    );
    const contentCourse = contentResult.rows[0] || {};
    const title = contentCourse.master_title && contentCourse.section_code
      ? `${contentCourse.master_title}${contentCourse.section_code}`
      : requestedTitle;

    const result = await pool.query(
      `
      UPDATE courses
      SET title = $1,
          course_name = $1,
          description = $2
      WHERE id = $3
      RETURNING id, title, description, teacher_id
      `,
      [title, description, courseId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const persistedResult = await pool.query(
      `
      SELECT id, title, description, teacher_id
      FROM courses
      WHERE id = $1
      `,
      [courseId]
    );

    return res.json(persistedResult.rows[0]);
  } catch (err) {
    console.error("PUT /api/courses/:courseId/overview failed:", err);
    return res.status(500).json({ error: "Failed to update course overview" });
  }
});

/* UPDATE COURSE */
app.put("/api/courses/:courseId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    const courseId = Number(req.params.courseId);
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const teacherEmail = String(req.body.teacher_email || "").trim().toLowerCase();

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!title) {
      return res.status(400).json({ error: "Course title is required" });
    }

    await client.query("BEGIN");

    const currentCourseResult = await client.query(
      `SELECT master_course_id, master_title, section_code FROM courses WHERE id = $1 LIMIT 1`,
      [courseId]
    );
    if (currentCourseResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Course not found" });
    }
    const currentCourse = currentCourseResult.rows[0];
    const effectiveTitle = currentCourse.master_title && currentCourse.section_code
      ? `${currentCourse.master_title}${currentCourse.section_code}`
      : title;

    let teacherId = null;

    if (teacherEmail) {
      const teacherResult = await client.query(
        `
        SELECT id
        FROM users
        WHERE LOWER(email) = $1
          AND LOWER(role) IN ('teacher', 'admin')
        LIMIT 1
        `,
        [teacherEmail]
      );

      if (teacherResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          error: "Teacher email must belong to an existing teacher or administrator account",
        });
      }

      teacherId = Number(teacherResult.rows[0].id);
    }

    const result = await client.query(
      `
      UPDATE courses
      SET title = $1,
          course_name = $1,
          description = $2,
          teacher_id = $3
      WHERE id = $4
      RETURNING id, title, description, teacher_id
      `,
      [effectiveTitle, description, teacherId, courseId]
    );

    if (result.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Course not found" });
    }

    await client.query(
      `
      DELETE FROM course_teachers
      WHERE course_id = $1
        AND role = 'primary'
      `,
      [courseId]
    );

    if (teacherId) {
      await client.query(
        `
        INSERT INTO course_teachers (course_id, teacher_id, role)
        VALUES ($1, $2, 'primary')
        ON CONFLICT (course_id, teacher_id) DO UPDATE
        SET role = EXCLUDED.role,
            section_inherited = false
        `,
        [courseId, teacherId]
      );
    }

    if (currentCourse.master_title) {
      const contentCourseId = Number(currentCourse.master_course_id || courseId);
      await client.query(
        `DELETE FROM course_teachers WHERE course_id = $1 AND section_inherited = true`,
        [contentCourseId]
      );
      await client.query(
        `
        INSERT INTO course_teachers (course_id, teacher_id, role, section_inherited)
        SELECT $1, section_course.teacher_id, 'co-teacher', true
        FROM courses section_course
        WHERE COALESCE(section_course.master_course_id, section_course.id) = $1
          AND section_course.teacher_id IS NOT NULL
        ON CONFLICT (course_id, teacher_id) DO NOTHING
        `,
        [contentCourseId]
      );
    }

    await client.query("COMMIT");

    return res.json(result.rows[0]);
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("PUT /api/courses/:courseId rollback failed:", rollbackErr);
    }

    console.error("PUT /api/courses/:courseId failed:", err);
    return res.status(500).json({ error: "Failed to update course" });
  } finally {
    client.release();
  }
});

app.delete("/api/courses/:courseId", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    const courseId = Number(req.params.courseId);

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    const childSectionResult = await pool.query(
      `SELECT COUNT(*)::INTEGER AS count FROM courses WHERE master_course_id = $1`,
      [courseId]
    );
    if (Number(childSectionResult.rows[0]?.count || 0) > 0) {
      return res.status(409).json({
        error: "This is the shared-content course for a section group. Remove the other sections first.",
      });
    }

    await pool.query(`DELETE FROM class_enrollments WHERE class_id = $1`, [courseId]);
    await pool.query(`DELETE FROM course_categories WHERE course_id = $1`, [courseId]);

    const result = await pool.query(
      `
      DELETE FROM courses
      WHERE id = $1
      RETURNING *
      `,
      [courseId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const contentCourseId = Number(result.rows[0].master_course_id || 0);
    if (contentCourseId) {
      await pool.query(
        `DELETE FROM course_teachers WHERE course_id = $1 AND section_inherited = true`,
        [contentCourseId]
      );
      await pool.query(
        `
        INSERT INTO course_teachers (course_id, teacher_id, role, section_inherited)
        SELECT $1, section_course.teacher_id, 'co-teacher', true
        FROM courses section_course
        WHERE COALESCE(section_course.master_course_id, section_course.id) = $1
          AND section_course.teacher_id IS NOT NULL
        ON CONFLICT (course_id, teacher_id) DO NOTHING
        `,
        [contentCourseId]
      );
    }

    return res.json({ success: true, deleted: result.rows[0] });
  } catch (err) {
    console.error("DELETE /api/courses/:courseId failed:", err);
    return res.status(500).json({ error: "Failed to delete course" });
  }
});


/* GET USERS */
app.get("/api/users", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    await ensureStudentInfoColumns();

    const result = await pool.query(
      `
      SELECT
        u.id,
        u.name,
        u.email,
        u.role,
        u.observer_relationship,
        u.parent_email,
        u.student_id,
        u.created_at,
        COALESCE((to_jsonb(u)->>'is_active')::boolean, TRUE) AS is_active,
        ms.pen,
        ms.current_grade,
        ms.current_homeform,
        COALESCE(enrollment.courses, '[]'::json) AS courses
      FROM users u
      LEFT JOIN LATERAL (
        SELECT
          directory.pen,
          directory.current_grade,
          directory.current_homeform
        FROM master_students directory
        WHERE LOWER(COALESCE(u.role, '')) = 'student'
          AND (
            (COALESCE(u.email, '') <> '' AND LOWER(directory.student_email) = LOWER(u.email))
            OR
            (COALESCE(u.student_id, '') <> '' AND directory.student_id = u.student_id)
          )
        ORDER BY
          CASE WHEN COALESCE(u.email, '') <> '' AND LOWER(directory.student_email) = LOWER(u.email) THEN 0 ELSE 1 END,
          directory.id ASC
        LIMIT 1
      ) ms ON TRUE
      LEFT JOIN LATERAL (
        SELECT json_agg(
          json_build_object('id', course.id, 'title', course.title)
          ORDER BY course.title ASC
        ) AS courses
        FROM class_enrollments enrollment_row
        JOIN courses course
          ON course.id = enrollment_row.class_id
        WHERE enrollment_row.student_user_id = u.id
      ) enrollment ON TRUE
      ORDER BY
        CASE LOWER(COALESCE(u.role, ''))
          WHEN 'admin' THEN 1
          WHEN 'teacher' THEN 2
          WHEN 'student' THEN 3
          ELSE 4
        END,
        u.name ASC,
        u.email ASC
      `
    );

    return res.json(result.rows);
  } catch (err) {
    console.error("GET /api/users failed:", err);
    return res.status(500).json({ error: "Failed to load users" });
  }
});

/* CREATE OR PROMOTE TEACHER */
app.post("/api/teachers", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();

    if (!name) {
      return res.status(400).json({ error: "Teacher name is required" });
    }

    if (!email) {
      return res.status(400).json({ error: "Teacher email is required" });
    }

    const cleanName = name.trim();
    const nameParts = cleanName.split(/\s+/).filter(Boolean);
    const firstName = nameParts[0] || "Teacher";
    const lastName = nameParts.slice(1).join(" ") || "User";
    const fullName = `${firstName} ${lastName}`.trim();

    const existingUserResult = await pool.query(
      `
      SELECT id
      FROM users
      WHERE LOWER(email) = $1
      LIMIT 1
      `,
      [email]
    );

    if (existingUserResult.rows.length > 0) {
      const updatedResult = await pool.query(
        `
        UPDATE users
        SET name = $1,
            first_name = $2,
            last_name = $3,
            role = 'teacher',
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $4
        RETURNING
          id,
          CONCAT(first_name, ' ', last_name) AS name,
          first_name,
          last_name,
          email,
          role,
          created_at
        `,
        [fullName, firstName, lastName, existingUserResult.rows[0].id]
      );

      return res.json({
        success: true,
        action: "updated_existing_user_to_teacher",
        teacher: updatedResult.rows[0],
      });
    }

    const insertedResult = await pool.query(
      `
      INSERT INTO users (name, first_name, last_name, email, role, password_hash)
      VALUES ($1, $2, $3, $4, 'teacher', 'TEACHER_PENDING_PASSWORD')
      RETURNING
        id,
        CONCAT(first_name, ' ', last_name) AS name,
        first_name,
        last_name,
        email,
        role,
        created_at
      `,
      [fullName, firstName, lastName, email]
    );

    return res.json({
      success: true,
      action: "created_teacher",
      teacher: insertedResult.rows[0],
    });
  } catch (err) {
    console.error("POST /api/teachers failed:", err);
    return res.status(500).json({ error: "Failed to create teacher" });
  }
});

/* CREATE STUDENT */
app.post("/api/students", authenticateJWT, requireRole("admin"), async (req, res) => {
  try {
    await ensureManualStudentDirectorySupport();

    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const studentId = String(req.body.student_id || "").trim();
    const parentEmail = String(req.body.parent_email || "").trim().toLowerCase();
    const currentGrade = req.body.current_grade === undefined || req.body.current_grade === ""
      ? null
      : Number(req.body.current_grade);

    if (currentGrade !== null && (!Number.isInteger(currentGrade) || currentGrade < 1 || currentGrade > 12)) {
      return res.status(400).json({ error: "Current grade must be a number between 1 and 12" });
    }

    if (!name) {
      return res.status(400).json({ error: "Student name is required" });
    }

    if (!email) {
      return res.status(400).json({ error: "Student email is required" });
    }

    const cleanName = name.trim();
    const nameParts = cleanName.split(/\s+/).filter(Boolean);
    const firstName = nameParts[0] || "Student";
    const lastName = nameParts.slice(1).join(" ") || "User";
    const fullName = `${firstName} ${lastName}`.trim();

    async function syncManualStudentToMasterDirectory() {
      const existingMasterResult = await pool.query(
        `
        SELECT id
        FROM master_students
        WHERE LOWER(COALESCE(student_email, '')) = $1
        LIMIT 1
        `,
        [email]
      );

      if (existingMasterResult.rows.length > 0) {
        await pool.query(
          `
          UPDATE master_students
          SET student_id = $1,
              legal_first_name = $2,
              legal_last_name = $3,
              display_name = $4,
              current_grade = $5,
              student_email = $6,
              parent_email = $7,
              status = 'Active',
              notes = COALESCE(NULLIF(notes, ''), 'Created or updated from manual student administration.'),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = $8
          `,
          [
            studentId || null,
            firstName,
            lastName,
            fullName,
            currentGrade,
            email,
            parentEmail || null,
            existingMasterResult.rows[0].id,
          ]
        );

        return;
      }

      await pool.query(
        `
        INSERT INTO master_students (
          pen,
          student_id,
          legal_first_name,
          legal_last_name,
          display_name,
          current_grade,
          student_email,
          parent_email,
          status,
          notes
        )
        VALUES (
          NULL,
          $1,
          $2,
          $3,
          $4,
          $5,
          $6,
          $7,
          'Active',
          'Created from manual student administration before PEN assignment.'
        )
        `,
        [
          studentId || null,
          firstName,
          lastName,
          fullName,
          currentGrade,
          email,
          parentEmail || null,
        ]
      );
    }

    const existingUserResult = await pool.query(
      `
      SELECT id
      FROM users
      WHERE LOWER(email) = $1
      LIMIT 1
      `,
      [email]
    );

    if (existingUserResult.rows.length > 0) {
      const updatedResult = await pool.query(
        `
        UPDATE users
        SET name = $1,
            first_name = $2,
            last_name = $3,
            role = 'student',
            student_id = $4,
            parent_email = $5
        WHERE id = $6
        RETURNING
          id,
          CONCAT(first_name, ' ', last_name) AS name,
          first_name,
          last_name,
          email,
          role,
          student_id,
          parent_email,
          created_at
        `,
        [fullName, firstName, lastName, studentId || null, parentEmail || null, existingUserResult.rows[0].id]
      );

      await syncManualStudentToMasterDirectory();

      return res.json({
        success: true,
        action: "updated_existing_user_to_student",
        student: updatedResult.rows[0],
      });
    }

    const insertedResult = await pool.query(
      `
      INSERT INTO users (name, first_name, last_name, email, role, student_id, parent_email, password_hash)
      VALUES ($1, $2, $3, $4, 'student', $5, $6, 'STUDENT_PENDING_PASSWORD')
      RETURNING
        id,
        CONCAT(first_name, ' ', last_name) AS name,
        first_name,
        last_name,
        email,
        role,
        student_id,
        parent_email,
        created_at
      `,
      [fullName, firstName, lastName, email, studentId || null, parentEmail || null]
    );

    await syncManualStudentToMasterDirectory();

    return res.json({
      success: true,
      action: "created_student",
      student: insertedResult.rows[0],
    });
  } catch (err) {
    console.error("POST /api/students failed:", err);
    return res.status(500).json({ error: "Failed to create student" });
  }
});

/* GET TEACHER DASHBOARD */
app.get("/api/teachers/:teacherId/dashboard-lite", authenticateJWT, requireRole("admin", "teacher"), (req, res) => {
  const teacherId = Number(req.params.teacherId);
  if (!Number.isSafeInteger(teacherId) || teacherId <= 0) return res.status(400).json({ error: "Valid teacherId is required" });
  if (String(req.user?.role || "").toLowerCase() === "teacher" && Number(req.user.id) !== teacherId)
    return res.status(403).json({ error: "Teachers may only open their own dashboard" });
  res.set("Cache-Control", "private, no-store");
  return res.json({
    teacher: { id: teacherId, name: req.user?.name || req.user?.email || "Teacher", email: req.user?.email || "", role: req.user?.role || "teacher" },
    courses: [], students: [], grades: [], kdu_heatmap: [], course_risk: null,
    summary_deferred: true,
  });
});

app.get("/api/teachers/:teacherId/dashboard", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const teacherId = Number(req.params.teacherId);

    if (!teacherId) {
      return res.status(400).json({ error: "Valid teacherId is required" });
    }

    if (
      String(req.user?.role || "").toLowerCase() === "teacher" &&
      Number(req.user.id) !== teacherId
    ) {
      return res.status(403).json({ error: "Teachers may only open their own dashboard" });
    }

    const teacherResult = await pool.query(
      `
      SELECT
        id,
        CONCAT(first_name, ' ', last_name) AS name,
        first_name,
        last_name,
        email,
        role
      FROM users
      WHERE id = $1
      LIMIT 1
      `,
      [teacherId]
    );

    if (teacherResult.rows.length === 0) {
      return res.status(404).json({ error: "Teacher not found" });
    }

    const coursesResult = await pool.query(
      `
      SELECT
        c.*,
        COALESCE((
          SELECT json_agg(DISTINCT ct.teacher_id)
          FROM course_teachers ct
          WHERE ct.course_id = c.id
        ), '[]'::json) AS shared_teacher_ids
      FROM courses c
      ORDER BY c.id ASC
      `
    );

    const teacher = teacherResult.rows[0];
    // This endpoint represents one teacher's workspace even when an
    // administrator opens it. Never expand an admin's teacher dashboard to the
    // entire school's courses, students, submissions, and risk calculations.
    coursesResult.rows = coursesResult.rows.filter((course) =>
      shouldShowCourseForTeacher({ email: teacher.email, teacherId, course })
    );

    const teacherCourseIds = coursesResult.rows.map((course) => Number(course.id)).filter(Boolean);
    const deferDetailedSummary = String(req.user?.role || "").trim().toLowerCase() === "admin";

    let students = [];
    let grades = [];
    let kduHeatmap = [];

    if (teacherCourseIds.length > 0 && !deferDetailedSummary) {
      const studentsResult = await pool.query(
        `
        SELECT DISTINCT
          u.id,
          CONCAT(u.first_name, ' ', u.last_name) AS name,
          u.first_name,
          u.last_name,
          u.email,
          u.role,
          ce.class_id,
          enrolled_course.title AS class_name,
          enrolled_course.master_course_id
        FROM class_enrollments ce
        JOIN users u
          ON u.id = ce.student_user_id
        JOIN courses enrolled_course
          ON enrolled_course.id = ce.class_id
        WHERE ce.class_id = ANY($1::int[])
           OR enrolled_course.master_course_id = ANY($1::int[])
        ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
        `,
        [teacherCourseIds]
      );

      students = studentsResult.rows;

      const gradesResult = await pool.query(
        `
        SELECT
          s.id,
          a.class_id,
          c.title AS course_title,
          COALESCE(NULLIF(TRIM(s.student_name), ''), NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), ''), s.student_email, 'Unknown student') AS student_name,
          COALESCE(NULLIF(TRIM(s.student_email), ''), u.email, '') AS student_email,
          s.score,
          s.grade,
          s.rubric_selection
        FROM submissions s
        JOIN assignments a
          ON a.id = s.assignment_id
        LEFT JOIN users u
          ON u.id = s.student_id
        LEFT JOIN courses c
          ON c.id = a.class_id
        WHERE a.class_id = ANY($1::int[])
        ORDER BY s.id DESC
        LIMIT 500
        `,
        [teacherCourseIds]
      );

      grades = gradesResult.rows;

      const heatmapByStudent = new Map();

      gradesResult.rows.forEach((row) => {
        const email = String(row.student_email || "").trim().toLowerCase();
        const studentName = row.student_name || email || "Unknown student";
        const key = email || studentName;

        if (!heatmapByStudent.has(key)) {
          heatmapByStudent.set(key, {
            student_name: studentName,
            student_email: email,
            course_title: row.course_title || "Course",
            KNOW: [],
            DO: [],
            UNDERSTAND: [],
          });
        }

        const entry = heatmapByStudent.get(key);
        const selection = row.rubric_selection || {};

        if (selection.KNOW !== undefined && selection.KNOW !== null) {
          entry.KNOW.push(Number(selection.KNOW));
        }

        if (selection.DO !== undefined && selection.DO !== null) {
          entry.DO.push(Number(selection.DO));
        }

        if (selection.UNDERSTAND !== undefined && selection.UNDERSTAND !== null) {
          entry.UNDERSTAND.push(Number(selection.UNDERSTAND));
        }
      });

      kduHeatmap = Array.from(heatmapByStudent.values()).map((entry) => {
        const averageScore = (scores) => {
          const safeScores = scores.filter((score) => Number.isFinite(score));

          if (safeScores.length === 0) {
            return null;
          }

          return Number((safeScores.reduce((sum, score) => sum + score, 0) / safeScores.length).toFixed(2));
        };

        return {
          student_name: entry.student_name,
          student_email: entry.student_email,
          course_title: entry.course_title,
          KNOW: averageScore(entry.KNOW),
          DO: averageScore(entry.DO),
          UNDERSTAND: averageScore(entry.UNDERSTAND),
        };
      });
    }

    return res.json({
      teacher: teacherResult.rows[0],
      courses: coursesResult.rows,
      students,
      grades,
      kdu_heatmap: kduHeatmap,
      summary_deferred: deferDetailedSummary,
      // Risk analysis is intentionally not allowed to hold the initial teacher
      // dashboard open. The gradebook remains the source of truth while a
      // dedicated bounded risk endpoint is prepared.
      course_risk: null,
    });
  } catch (err) {
    console.error("GET /api/teachers/:teacherId/dashboard failed:", err);
    return res.status(500).json({ error: "Failed to load dashboard" });
  }
});

/* IMPORT CLASS FROM CSV TEXT */
app.post("/api/import/class-from-csv-text", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const csvText = String(req.body.csvText || "").trim();

    if (!csvText) {
      return res.status(400).json({ error: "csvText is required" });
    }

    const rows = parseCsvTextToRows(csvText);
    const importResult = await importClassRows(rows);

    return res.json(importResult);
  } catch (err) {
    console.error("POST /api/import/class-from-csv-text failed:", err);
    return res.status(500).json({ error: err.message || "Import failed" });
  }
});


/* LIST MASTER DIRECTORY STUDENTS FOR COURSE PICKER */
app.get("/api/courses/:courseId/master-directory-students", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const courseId = Number(req.params.courseId);
    const currentGrade = req.query.current_grade === undefined || req.query.current_grade === ""
      ? null
      : Number(req.query.current_grade);
    const nextYearGrade = req.query.next_year_grade === undefined || req.query.next_year_grade === ""
      ? null
      : Number(req.query.next_year_grade);
    const homeform = String(req.query.homeform || "").trim();
    const search = String(req.query.search || "").trim().toLowerCase();

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    const values = [courseId];
    const filters = ["LOWER(COALESCE(ms.status, 'active')) = 'active'"];

    if (currentGrade) {
      values.push(currentGrade);
      filters.push(`ms.current_grade = $${values.length}`);
    }

    if (nextYearGrade) {
      values.push(nextYearGrade);
      filters.push(`ms.next_year_grade = $${values.length}`);
    }

    if (homeform) {
      values.push(homeform);
      filters.push(`ms.current_homeform = $${values.length}`);
    }

    if (search) {
      values.push(`%${search}%`);
      filters.push(`LOWER(COALESCE(ms.display_name, '') || ' ' || COALESCE(ms.student_email, '') || ' ' || COALESCE(ms.student_id, '') || ' ' || COALESCE(ms.pen, '')) LIKE $${values.length}`);
    }

    const result = await pool.query(
      `
      SELECT
        ms.id,
        ms.pen,
        ms.student_id,
        ms.display_name,
        ms.student_email,
        ms.parent_email,
        ms.current_grade,
        ms.next_year_grade,
        ms.current_homeform,
        ms.next_year_homeform,
        CASE WHEN ce.id IS NULL THEN false ELSE true END AS already_enrolled
      FROM master_students ms
      LEFT JOIN users u
        ON LOWER(u.email) = LOWER(ms.student_email)
      LEFT JOIN class_enrollments ce
        ON ce.student_user_id = u.id
       AND ce.class_id = $1
      WHERE ${filters.join(" AND ")}
      ORDER BY
        ms.current_grade ASC NULLS LAST,
        ms.current_homeform ASC NULLS LAST,
        ms.display_name ASC,
        ms.pen ASC
      LIMIT 300
      `,
      values
    );

    return res.json({
      success: true,
      course_id: courseId,
      count: result.rows.length,
      students: result.rows,
    });
  } catch (err) {
    console.error("GET /api/courses/:courseId/master-directory-students failed:", err);
    return res.status(500).json({ error: "Failed to load master directory students" });
  }
});

/* ENROLL STUDENTS FROM MASTER DIRECTORY */
app.post("/api/courses/:courseId/enroll-from-master-directory", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureStudentInfoColumns();

    const courseId = Number(req.params.courseId);
    const currentGrade = req.body.current_grade === undefined || req.body.current_grade === ""
      ? null
      : Number(req.body.current_grade);

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    await client.query("BEGIN");

    const courseResult = await client.query(
      `
      SELECT id, title
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Course not found" });
    }

    const masterStudentsResult = await client.query(
      currentGrade
        ? `
          SELECT
            pen,
            student_id,
            display_name,
            student_email,
            parent_email
          FROM master_students
          WHERE current_grade = $1
            AND LOWER(COALESCE(status, 'active')) = 'active'
          ORDER BY display_name ASC, pen ASC
          `
        : `
          SELECT
            pen,
            student_id,
            display_name,
            student_email,
            parent_email
          FROM master_students
          WHERE LOWER(COALESCE(status, 'active')) = 'active'
          ORDER BY current_grade ASC NULLS LAST, display_name ASC, pen ASC
          `,
      currentGrade ? [currentGrade] : []
    );

    let createdUsers = 0;
    let updatedUsers = 0;
    let enrolledStudents = 0;
    let skippedMissingEmail = 0;

    for (const student of masterStudentsResult.rows) {
      const studentName = String(student.display_name || "").trim();
      const studentEmail = String(student.student_email || "").trim().toLowerCase();
      const parentEmail = String(student.parent_email || "").trim().toLowerCase();
      const studentId = String(student.student_id || student.pen || "").trim();

      if (!studentName || !studentEmail || !studentEmail.includes("@")) {
        skippedMissingEmail += 1;
        continue;
      }

      const userResult = await client.query(
        `
        INSERT INTO users (
          name,
          first_name,
          last_name,
          email,
          role,
          parent_email,
          student_id,
          password_hash
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          'student',
          $5,
          $6,
          'MASTER_DIRECTORY_PENDING_PASSWORD'
        )
        ON CONFLICT (email)
        DO UPDATE
        SET name = EXCLUDED.name,
            first_name = EXCLUDED.first_name,
            last_name = EXCLUDED.last_name,
            role = 'student',
            parent_email = EXCLUDED.parent_email,
            student_id = EXCLUDED.student_id
        RETURNING id, (xmax = 0) AS inserted
        `,
        [
          studentName,
          (studentName.split(/\s+/)[0] || "Student"),
          (studentName.split(/\s+/).slice(1).join(" ") || "User"),
          studentEmail,
          parentEmail,
          studentId
        ]
      );

      const user = userResult.rows[0];

      if (user.inserted) {
        createdUsers += 1;
      } else {
        updatedUsers += 1;
      }

      const enrollmentResult = await client.query(
        `
        INSERT INTO class_enrollments (class_id, student_user_id)
        VALUES ($1, $2)
        ON CONFLICT DO NOTHING
        RETURNING id
        `,
        [courseId, user.id]
      );

      if (enrollmentResult.rows.length > 0) {
        enrolledStudents += 1;
      }
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      course: courseResult.rows[0],
      filter: {
        current_grade: currentGrade,
      },
      processed_master_students: masterStudentsResult.rows.length,
      created_users: createdUsers,
      updated_users: updatedUsers,
      enrolled_students: enrolledStudents,
      skipped_missing_email: skippedMissingEmail,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("POST /api/courses/:courseId/enroll-from-master-directory rollback failed:", rollbackErr);
    }

    console.error("POST /api/courses/:courseId/enroll-from-master-directory failed:", err);
    return res.status(500).json({ error: "Failed to enroll students from master directory" });
  } finally {
    client.release();
  }
});
/* IMPORT HOMEFORM INTO CLASS ROSTER */
app.post("/api/class-roster/:courseId/import-homeform", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureStudentInfoColumns();

    const courseId = Number(req.params.courseId);
    const homeform = String(req.body?.homeform || "").trim().toUpperCase();

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!homeform) {
      return res.status(400).json({ error: "Homeform is required" });
    }

    await client.query("BEGIN");

    const courseResult = await client.query(
      `
      SELECT id, title
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Course not found" });
    }

    const masterStudentsResult = await client.query(
      `
      SELECT
        pen,
        student_id,
        display_name,
        student_email,
        parent_email,
        next_year_homeform
      FROM master_students
      WHERE UPPER(COALESCE(next_year_homeform, '')) = $1
        AND LOWER(COALESCE(status, 'active')) = 'active'
      ORDER BY display_name ASC, pen ASC
      `,
      [homeform]
    );

    let createdUsers = 0;
    let updatedUsers = 0;
    let enrolledStudents = 0;
    let skippedMissingEmail = 0;

    for (const student of masterStudentsResult.rows) {
      const studentName = String(student.display_name || "").trim();
      const studentEmail = String(student.student_email || "").trim().toLowerCase();
      const parentEmail = String(student.parent_email || "").trim().toLowerCase();
      const studentId = String(student.student_id || student.pen || "").trim();

      if (!studentName || !studentEmail || !studentEmail.includes("@")) {
        skippedMissingEmail += 1;
        continue;
      }

      const userResult = await client.query(
        `
        INSERT INTO users (first_name, last_name, email, role, parent_email, student_id, password_hash)
        VALUES ($1, $2, $3, 'student', $4, $5, 'MASTER_DIRECTORY_PENDING_PASSWORD')
        ON CONFLICT (email)
        DO UPDATE
        SET first_name = EXCLUDED.first_name,
            last_name = EXCLUDED.last_name,
            role = 'student',
            parent_email = EXCLUDED.parent_email,
            student_id = EXCLUDED.student_id
        RETURNING id, (xmax = 0) AS inserted
        `,
        [
          (studentName.split(/\s+/)[0] || "Student"),
          (studentName.split(/\s+/).slice(1).join(" ") || "User"),
          studentEmail,
          parentEmail,
          studentId
        ]
      );

      const user = userResult.rows[0];

      if (user.inserted) {
        createdUsers += 1;
      } else {
        updatedUsers += 1;
      }

      const enrollmentResult = await client.query(
        `
        INSERT INTO class_enrollments (class_id, student_user_id)
        VALUES ($1, $2)
        ON CONFLICT DO NOTHING
        RETURNING id
        `,
        [courseId, user.id]
      );

      if (enrollmentResult.rows.length > 0) {
        enrolledStudents += 1;
      }
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      course: courseResult.rows[0],
      homeform,
      processed_master_students: masterStudentsResult.rows.length,
      created_users: createdUsers,
      updated_users: updatedUsers,
      enrolled_students: enrolledStudents,
      skipped_missing_email: skippedMissingEmail,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error(
        "POST /api/class-roster/:courseId/import-homeform rollback failed:",
        rollbackErr
      );
    }

    console.error(
      "POST /api/class-roster/:courseId/import-homeform failed:",
      err
    );

    return res.status(500).json({
      error: "Failed to import homeform",
    });
  } finally {
    client.release();
  }
});
/* GET CLASS ROSTER */
app.get(["/api/class-roster/:courseId", "/api/class-roster/:courseId/export.docx"], authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureStudentInfoColumns();

    const courseId = Number(req.params.courseId);

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    const courseResult = await pool.query(
      `
      SELECT id, title, master_course_id
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const course = courseResult.rows[0];
    const isMasterCourse = !course.master_course_id;
    const isWordExport = req.path.endsWith("/export.docx");
    const exactSectionRoster = String(req.query.scope || "").toLowerCase() === "section";
    const access = await authorizeCourseModuleAccess(req, courseId);
    if (!access.allowed) return res.status(access.status).json({error:"Course unavailable."});
    const sectionsResult = isMasterCourse
      ? await pool.query(
          `
          SELECT id, title
          FROM courses
          WHERE master_course_id = $1
          ORDER BY title ASC, id ASC
          `,
          [courseId]
        )
      : { rows: [] };
    const rosterCourseIds = isMasterCourse && !exactSectionRoster && sectionsResult.rows.length > 0
      ? [courseId, ...sectionsResult.rows.map((section) => Number(section.id))]
      : [courseId];

    const studentsResult = await pool.query(
      `
      SELECT
        u.id,
        u.name,
        u.first_name,
        u.last_name,
        u.email,
        u.parent_email,
        u.student_id,
        STRING_AGG(DISTINCT c.title, ', ' ORDER BY c.title) AS section_title
      FROM class_enrollments ce
      JOIN users u
        ON u.id = ce.student_user_id
      JOIN courses c
        ON c.id = ce.class_id
      WHERE ce.class_id = ANY($1::int[])
      GROUP BY
        u.id,
        u.name,
        u.first_name,
        u.last_name,
        u.email,
        u.parent_email,
        u.student_id
      ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
      `,
      [rosterCourseIds]
    );

    const displayCourse = isMasterCourse && !exactSectionRoster && sectionsResult.rows.length > 0
      ? {...course, title: String(course.title).replace(/(\d)\s*[A-D]$/i, '$1')}
      : course;
    if (isWordExport) {
      const buffer = await require('./classRosterExport').classRosterDocx(displayCourse,studentsResult.rows);
      res.set('Content-Type','application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.set('Content-Disposition',`attachment; filename="class-roster-${courseId}.docx"`);
      return res.send(buffer);
    }

    return res.json({
      course: displayCourse,
      is_master_roster: isMasterCourse && !exactSectionRoster,
      sections: sectionsResult.rows,
      students: studentsResult.rows,
    });
  } catch (err) {
    console.error("GET /api/class-roster/:courseId failed:", err);
    return res.status(500).json({ error: "Failed to load class roster" });
  }
});

/* GET CLASS ATTENDANCE */
app.get("/api/classes/:classId/attendance", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const classId = Number(req.params.classId);
    const requestedDate = String(req.query.date || "").trim();
    const attendanceDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : new Date().toISOString().slice(0, 10);

    if (!classId) {
      return res.status(400).json({ error: "Valid classId is required" });
    }

    const courseResult = await pool.query(
      `
      SELECT id, title, description
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [classId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const studentsResult = await pool.query(
      `
      SELECT
        u.id AS student_user_id,
        COALESCE(
          NULLIF(TRIM(u.name), ''),
          NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''),
          u.email
        ) AS student_name,
        u.email AS student_email,
        ar.status AS attendance_status,
        ar.note AS attendance_note
      FROM class_enrollments ce
      JOIN users u
        ON u.id = ce.student_user_id
      LEFT JOIN attendance_sessions ats
        ON ats.course_id = ce.class_id
       AND ats.attendance_date = $2::date
      LEFT JOIN attendance_records ar
        ON ar.attendance_session_id = ats.id
       AND LOWER(ar.student_email) = LOWER(u.email)
      WHERE ce.class_id = $1 AND COALESCE((to_jsonb(u)->>'is_active')::boolean, TRUE)
      ORDER BY
        COALESCE(NULLIF(TRIM(u.first_name), ''), NULLIF(TRIM(u.name), ''), u.email),
        COALESCE(NULLIF(TRIM(u.last_name), ''), ''),
        u.email
      `,
      [classId, attendanceDate]
    );

    return res.json({
      class: {
        id: courseResult.rows[0].id,
        class_name: courseResult.rows[0].title,
        description: courseResult.rows[0].description || "",
      },
      date: attendanceDate,
      students: studentsResult.rows,
    });
  } catch (err) {
    console.error("GET /api/classes/:classId/attendance failed:", err);
    return res.status(500).json({ error: "Failed to load attendance" });
  }
});

/* PRINTABLE ATTENDANCE RANGE REPORT */
app.get("/api/classes/:classId/attendance-report", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const classId = Number(req.params.classId);
    const { start, end } = req.query;
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
    if (!Number.isInteger(classId) || classId <= 0 || !validDate(start) || !validDate(end) || start > end || (Date.parse(end)-Date.parse(start))/86400000 > 366) return res.status(400).json({error:'Choose a valid attendance date range of up to one year.'});
    const course = await pool.query(`SELECT c.id, c.title FROM courses c
      WHERE c.id = $1 AND ($2 = 'admin' OR c.teacher_id = $3
        OR EXISTS (SELECT 1 FROM course_teachers ct WHERE ct.course_id IN (c.id, COALESCE(c.master_course_id,c.id)) AND ct.teacher_id = $3)
        OR EXISTS (SELECT 1 FROM courses m WHERE m.id = c.master_course_id AND m.teacher_id = $3))`, [classId, String(req.user.role).toLowerCase(), Number(req.user.id)]);
    if (!course.rows.length) return res.status(403).json({error:'You do not have access to this class.'});
    const students = await pool.query(`SELECT DISTINCT u.id AS student_user_id, COALESCE(NULLIF(TRIM(u.name),''), NULLIF(TRIM(CONCAT_WS(' ',u.first_name,u.last_name)),''),u.email) AS student_name, u.email AS student_email
      FROM class_enrollments ce JOIN users u ON u.id = ce.student_user_id WHERE ce.class_id = $1 ORDER BY student_name, student_email`, [classId]);
    const sessions = await pool.query(`SELECT id, TO_CHAR(attendance_date,'YYYY-MM-DD') AS date FROM attendance_sessions WHERE course_id = $1 AND attendance_date BETWEEN $2::date AND $3::date ORDER BY attendance_date`, [classId,start,end]);
    const records = await pool.query(`SELECT TO_CHAR(s.attendance_date,'YYYY-MM-DD') AS date, r.student_email, r.status, r.note FROM attendance_sessions s JOIN attendance_records r ON r.attendance_session_id = s.id WHERE s.course_id = $1 AND s.attendance_date BETWEEN $2::date AND $3::date ORDER BY s.attendance_date`, [classId,start,end]);
    return res.json({class:course.rows[0],start,end,students:students.rows,sessions:sessions.rows,records:records.rows});
  } catch (error) {
    console.error('Attendance report failed:',error);
    return res.status(500).json({error:'Could not load the attendance report.'});
  }
});

/* SAVE CLASS ATTENDANCE */
app.post("/api/classes/:classId/attendance", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    const classId = Number(req.params.classId);
    const requestedDate = String(req.query.date || "").trim();
    const attendanceDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : new Date().toISOString().slice(0, 10);
    const records = Array.isArray(req.body?.records) ? req.body.records : [];
    const allowedStatuses = new Set(["Present", "Absent", "Late", "Excused"]);

    if (!classId) {
      return res.status(400).json({ error: "Valid classId is required" });
    }

    if (records.length === 0) {
      return res.status(400).json({ error: "At least one attendance record is required" });
    }

    const normalizedRecords = records.map((record) => ({
      student_email: String(record?.student_email || "").trim().toLowerCase(),
      status: String(record?.status || "").trim(),
      note: String(record?.note || "").trim(),
    }));

    const invalidRecord = normalizedRecords.find(
      (record) => !record.student_email || !allowedStatuses.has(record.status)
    );

    if (invalidRecord) {
      return res.status(400).json({
        error: "Every student requires a valid attendance status",
      });
    }

    const enrolledResult = await client.query(
      `
      SELECT LOWER(u.email) AS student_email
      FROM class_enrollments ce
      JOIN users u
        ON u.id = ce.student_user_id
      WHERE ce.class_id = $1 AND COALESCE((to_jsonb(u)->>'is_active')::boolean, TRUE)
      `,
      [classId]
    );
    const enrolledEmails = new Set(
      enrolledResult.rows.map((row) => String(row.student_email || "").toLowerCase())
    );
    const unenrolledRecord = normalizedRecords.find(
      (record) => !enrolledEmails.has(record.student_email)
    );

    if (unenrolledRecord) {
      return res.status(400).json({
        error: "Attendance can only be saved for active students enrolled in this course. Refresh attendance if a student was made inactive.",
      });
    }

    await client.query("BEGIN");

    const existingSessionResult = await client.query(
      `
      SELECT id
      FROM attendance_sessions
      WHERE course_id = $1
        AND attendance_date = $2::date
      ORDER BY id ASC
      LIMIT 1
      `,
      [classId, attendanceDate]
    );
    const teacherEmail = String(
      req.user?.email || req.user?.username || ""
    ).trim().toLowerCase();
    let attendanceSessionId = existingSessionResult.rows[0]?.id;

    if (attendanceSessionId) {
      await client.query(
        `
        UPDATE attendance_sessions
        SET teacher_email = $1,
            updated_at = NOW()
        WHERE id = $2
        `,
        [teacherEmail, attendanceSessionId]
      );
    } else {
      const insertedSessionResult = await client.query(
        `
        INSERT INTO attendance_sessions (
          course_id,
          attendance_date,
          teacher_email,
          updated_at
        )
        VALUES ($1, $2::date, $3, NOW())
        RETURNING id
        `,
        [classId, attendanceDate, teacherEmail]
      );
      attendanceSessionId = insertedSessionResult.rows[0].id;
    }

    for (const record of normalizedRecords) {
      const updatedRecordResult = await client.query(
        `
        UPDATE attendance_records
        SET status = $3,
            note = $4,
          updated_at = NOW()
        WHERE attendance_session_id = $1
          AND LOWER(student_email) = LOWER($2)
        `,
        [
          attendanceSessionId,
          record.student_email,
          record.status,
          record.note,
        ]
      );

      if (updatedRecordResult.rowCount === 0) {
        await client.query(
          `
          INSERT INTO attendance_records (
            attendance_session_id,
            student_email,
            status,
            note,
            updated_at
          )
          VALUES ($1, $2, $3, $4, NOW())
          `,
          [
            attendanceSessionId,
            record.student_email,
            record.status,
            record.note,
          ]
        );
      }
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      saved_count: normalizedRecords.length,
      date: attendanceDate,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("POST /api/classes/:classId/attendance failed:", err);
    return res.status(500).json({ error: "Failed to save attendance" });
  } finally {
    client.release();
  }
});


/* MANUAL STUDENT ENROLLMENT */
app.post("/api/class-roster/:courseId/students", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  const client = await pool.connect();

  try {
    await ensureStudentInfoColumns();

    const courseId = Number(req.params.courseId);
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const parentEmail = String(req.body?.parent_email || "").trim();
    const studentId = String(req.body?.student_id || "").trim();

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!name) {
      return res.status(400).json({ error: "Student name is required" });
    }

    if (!email) {
      return res.status(400).json({ error: "Student email is required" });
    }

    await client.query("BEGIN");

    const courseResult = await client.query(
      `
      SELECT id, title
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Course not found" });
    }

    const firstName = name.split(/\s+/)[0] || "Student";
    const lastName = name.split(/\s+/).slice(1).join(" ") || "User";

    const existingUserResult = await client.query(
      `
      SELECT id, name, email, role, parent_email, student_id
      FROM users
      WHERE LOWER(BTRIM(email)) = $1
      ORDER BY CASE WHEN email = $2 THEN 0 ELSE 1 END, id
      LIMIT 1
      FOR UPDATE
      `,
      [email, email]
    );

    let student;

    if (existingUserResult.rows.length > 0) {
      const existingUser = existingUserResult.rows[0];

      if (String(existingUser.role || "").trim().toLowerCase() !== "student") {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: `The email ${email} belongs to a non-student account and cannot be enrolled as a student.`,
        });
      }

      const updatedUserResult = await client.query(
        `
        UPDATE users
        SET name = $2,
            first_name = $3,
            last_name = $4,
            parent_email = COALESCE(NULLIF($5, ''), parent_email),
            student_id = COALESCE(NULLIF($6, ''), student_id)
        WHERE id = $1
        RETURNING id, name, email, parent_email, student_id
        `,
        [
          existingUser.id,
          name,
          firstName,
          lastName,
          parentEmail,
          studentId,
        ]
      );

      student = updatedUserResult.rows[0];
    } else {
      const insertedUserResult = await client.query(
        `
        INSERT INTO users (name, first_name, last_name, email, role, parent_email, student_id, password_hash)
        VALUES ($1, $2, $3, $4, 'student', $5, $6, 'STUDENT_PENDING_PASSWORD')
        RETURNING id, name, email, parent_email, student_id
        `,
        [
          name,
          firstName,
          lastName,
          email,
          parentEmail || null,
          studentId || null,
        ]
      );

      student = insertedUserResult.rows[0];
    }

    const enrollmentResult = await client.query(
      `
      INSERT INTO class_enrollments (class_id, student_user_id)
      SELECT $1, $2
      WHERE NOT EXISTS (
        SELECT 1
        FROM class_enrollments
        WHERE class_id = $1
          AND student_user_id = $2
      )
      `,
      [courseId, student.id]
    );

    await client.query("COMMIT");

    return res.status(201).json({
      message:
        enrollmentResult.rowCount > 0
          ? "Student enrolled successfully"
          : "Student is already enrolled in this course",
      already_enrolled: enrollmentResult.rowCount === 0,
      student,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      console.error("Manual student enrollment rollback failed:", rollbackErr);
    }

    console.error("POST /api/class-roster/:courseId/students failed:", err);
    return res.status(500).json({
      error:
        err?.code === "23505"
          ? "This student account conflicts with an existing email or student ID. Check the existing Users record and try again."
          : "Failed to enroll student",
    });
  } finally {
    client.release();
  }
});


/* REMOVE STUDENT FROM CLASS ROSTER */
app.delete("/api/class-roster/:courseId/students/:studentId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const courseId = Number(req.params.courseId);
    const studentId = Number(req.params.studentId);

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    if (!studentId) {
      return res.status(400).json({ error: "Valid studentId is required" });
    }

    const deleteResult = await pool.query(
      `
      WITH selected_course AS (
        SELECT id, master_course_id
        FROM courses
        WHERE id = $1
      ), removable_classes AS (
        SELECT id
        FROM selected_course

        UNION

        SELECT section.id
        FROM courses section
        JOIN selected_course master
          ON master.master_course_id IS NULL
         AND section.master_course_id = master.id
      )
      DELETE FROM class_enrollments
      WHERE student_user_id = $2
        AND class_id IN (SELECT id FROM removable_classes)
      RETURNING id, class_id, student_user_id
      `,
      [courseId, studentId]
    );

    if (deleteResult.rows.length === 0) {
      return res.status(404).json({
        error: "Student enrollment was not found for this course",
      });
    }

    return res.json({
      message: "Student removed from this course",
      removedEnrollment: deleteResult.rows[0],
      removedEnrollments: deleteResult.rows,
      removedCount: deleteResult.rowCount,
    });
  } catch (err) {
    console.error(
      "DELETE /api/class-roster/:courseId/students/:studentId failed:",
      err
    );
    return res.status(500).json({ error: "Failed to remove student" });
  }
});

/* SEED RUBRIC DEMO */
app.post("/api/classes/:classId/seed-rubric-demo", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    const classId = Number(req.params.classId);

    if (!classId) {
      return res.status(400).json({ error: "Valid classId is required" });
    }

    const result = await seedRubricDemoForClass(classId);

    return res.json(result);
  } catch (err) {
    console.error("POST /api/classes/:classId/seed-rubric-demo failed:", err);
    return res.status(500).json({
      error: err.message || "Failed to seed rubric demo",
    });
  }
});



/* REPORTS API - CURRENT KDU STRUCTURE */
app.use('/api/classes', require('./routes/reportCardRoutes')({pool,authenticateJWT,requireRole,ensureStudentInfoColumns,ensureStudentReportCommentsTable}));

async function generateCourseReport(req, res) {
  try {
    const courseId = Number(req.params.courseId);
    const {
      studentName = "",
      studentEmail = "",
      categoryName = "",
      levelName = "",
      reportScope = "student",
    } = req.studentReportFilters || req.query;

    if (!courseId) {
      return res.status(400).json({ error: "Valid courseId is required" });
    }

    const courseResult = await pool.query(
      `
      SELECT id, title AS course_title, master_course_id, master_title, section_code
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [courseId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ error: "Course not found" });
    }

    const contentCourseId = Number(
      courseResult.rows[0].master_course_id || courseResult.rows[0].id
    );

    const studentsResult = await pool.query(
      `
      SELECT
        u.id AS student_user_id,
        CONCAT(u.first_name, ' ', u.last_name) AS student_name,
        u.email AS student_email,
        u.student_id,
        u.parent_email,
        COALESCE(to_jsonb(u)->>'grade_level', to_jsonb(u)->>'grade', '') AS student_grade,
        COALESCE(to_jsonb(u)->>'class_name', to_jsonb(u)->>'homeroom', '') AS student_class
      FROM class_enrollments ce
      JOIN users u
        ON u.id = ce.student_user_id
      WHERE ce.class_id = $1
        ${req.studentReportUserId ? "AND u.id = $2" : ""}
      ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
      `,
      req.studentReportUserId ? [courseId, req.studentReportUserId] : [courseId]
    );

    const assignmentsResult = await pool.query(
      `
      SELECT
        a.id AS assignment_id,
        a.title AS assignment_title,
        a.due_date,
        COALESCE(to_jsonb(a)->>'available_from', to_jsonb(a)->>'created_at') AS original_assignment_date,
        cc.name AS category_name,
        cs.id AS subcategory_id,
        cs.name AS level_name,
        ((cc.weight_percent * cs.weight_percent_of_parent) / 100.0) AS calculated_weight_percent
      FROM assignments a
      LEFT JOIN category_subcategories cs
        ON cs.id = a.subcategory_id
      LEFT JOIN course_categories cc
        ON cc.id = cs.course_category_id
      WHERE a.class_id = $1 AND (a.cohort_id IS NULL OR a.cohort_id = $2)
      ORDER BY a.due_date ASC NULLS LAST, a.id ASC
      `,
      [contentCourseId, courseId]
    );

    const submissionsResult = await pool.query(
      `
      SELECT
        s.id AS submission_id,
        s.assignment_id,
        s.student_id,
        LOWER(s.student_email) AS student_email,
        s.score,
        s.grade,
        s.feedback,
        s.rubric_selection,
        (
          NULLIF(TRIM(COALESCE(s.content, '')), '') IS NOT NULL
          OR EXISTS (
            SELECT 1
            FROM submission_attachments sa
            WHERE sa.submission_id = s.id
          )
        ) AS has_submitted_content
      FROM submissions s
      JOIN assignments a
        ON a.id = s.assignment_id
      WHERE a.class_id = $1
        ${req.studentReportUserId ? "AND (s.student_id = $2 OR LOWER(s.student_email) = $3)" : ""}
      ORDER BY s.id ASC
      `,
      req.studentReportUserId ? [contentCourseId, req.studentReportUserId, req.studentReportFilters.studentEmail] : [contentCourseId]
    );

    const submissionsByStudentAssignment = new Map();

    submissionsResult.rows.forEach((submission) => {
      submissionsByStudentAssignment.set(
        `email:${String(submission.student_email || "").toLowerCase()}:${submission.assignment_id}`,
        submission
      );
      if (submission.student_id) {
        submissionsByStudentAssignment.set(
          `id:${submission.student_id}:${submission.assignment_id}`,
          submission
        );
      }
    });

    let reportStudents = studentsResult.rows;

    if (reportScope === "student") {
      const requestedEmail = String(studentEmail || "").trim().toLowerCase();
      const requestedName = String(studentName || "").trim().toLowerCase();

      reportStudents = reportStudents.filter((student) => {
        const emailMatch =
          requestedEmail &&
          String(student.student_email || "").trim().toLowerCase() === requestedEmail;

        const nameMatch =
          requestedName &&
          String(student.student_name || "").trim().toLowerCase() === requestedName;

        return emailMatch || nameMatch;
      });
    }

    const requestedCategory = String(categoryName || "").trim().toLowerCase();
    const requestedLevel = String(levelName || "").trim().toLowerCase();

    const students = reportStudents.map((student) => {
      const categoryTotals = {};
      let courseTotal = 0;
      let gradedWeight = 0;
      let totalWeight = 0;
      let gradedAssignmentCount = 0;
      let completedWeight = 0;
      let completedAssignmentCount = 0;

      const assignments = assignmentsResult.rows
        .filter((assignment) => {
          const categoryMatches =
            !requestedCategory ||
            String(assignment.category_name || "").trim().toLowerCase() === requestedCategory;

          const levelMatches =
            !requestedLevel ||
            String(assignment.level_name || "").trim().toLowerCase() === requestedLevel;

          return categoryMatches && levelMatches;
        })
        .map((assignment) => {
          const submission =
            submissionsByStudentAssignment.get(
              `id:${student.student_user_id}:${assignment.assignment_id}`
            ) ||
            submissionsByStudentAssignment.get(
              `email:${String(student.student_email || "").toLowerCase()}:${assignment.assignment_id}`
            );

          const numericScore =
            submission && submission.score !== null && submission.score !== undefined
              ? Number(submission.score)
              : null;

          const weight = Number(assignment.calculated_weight_percent || 0);
          totalWeight += weight;
          if (numericScore !== null) gradedAssignmentCount += 1;
          if (submission && submission.rubric_selection?.notSubmitted !== true && (submission.has_submitted_content || numericScore !== null)) {
            completedWeight += weight;
            completedAssignmentCount += 1;
          }
          return {
            submission_id: submission?.submission_id || null,
            assignment_id: assignment.assignment_id,
            original_assignment_date: assignment.original_assignment_date || "",
            original_due_date: assignment.due_date || "",
            submitted: Boolean(submission && submission.rubric_selection?.notSubmitted !== true && (submission.has_submitted_content || numericScore !== null)),
            assignment_title: assignment.assignment_title || "",
            lesson_title: "",
            category_name: assignment.category_name || "Unlinked",
            level_name: assignment.level_name || "KDU Rubric Assessments",
            score: numericScore === null ? "" : numericScore,
            calculated_weight_percent: Number(weight.toFixed(2)),
            subcategory_id: assignment.subcategory_id,
            contribution: 0,
          };
        });

      // A grading tier has one course weight. Average all returned marks in
      // that tier before applying its weight, matching the gradebook and the
      // student dashboard rather than applying the tier weight once per row.
      const gradedGroups = new Map();
      assignments.forEach((assignment) => {
        if (assignment.score === "") return;
        const key = String(assignment.subcategory_id || `assignment:${assignment.assignment_id}`);
        if (!gradedGroups.has(key)) {
          gradedGroups.set(key, {
            weight: Number(assignment.calculated_weight_percent || 0),
            category: assignment.category_name,
            assignments: [],
          });
        }
        gradedGroups.get(key).assignments.push(assignment);
      });
      gradedGroups.forEach((group) => {
        const scores = group.assignments.map((assignment) => Number(assignment.score));
        const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
        const contribution = (average * group.weight) / 100;
        courseTotal += contribution;
        gradedWeight += group.weight;
        if (group.category) categoryTotals[group.category] = Number(categoryTotals[group.category] || 0) + contribution;
        group.assignments.forEach((assignment) => {
          assignment.calculated_weight_percent = Number((group.weight / group.assignments.length).toFixed(2));
          assignment.contribution = Number((contribution / group.assignments.length).toFixed(2));
        });
      });

      const roundedCategoryTotals = {};

      Object.entries(categoryTotals).forEach(([name, value]) => {
        roundedCategoryTotals[name] = Number(Number(value || 0).toFixed(2));
      });

      const totalAssignmentCount = assignments.length;
      const currentGrade = gradedAssignmentCount === 0
        ? null
        : gradedWeight > 0
          ? Number(((courseTotal / gradedWeight) * 100).toFixed(2))
          : Number((assignments.reduce((sum, item) => sum + (item.score === "" ? 0 : Number(item.score)), 0) / gradedAssignmentCount).toFixed(2));
      const progressPercent = totalAssignmentCount === 0
        ? 0
        : totalWeight > 0
          ? Number(((completedWeight / totalWeight) * 100).toFixed(2))
          : Number(((completedAssignmentCount / totalAssignmentCount) * 100).toFixed(2));

      return {
        student_user_id: student.student_user_id,
        student_name: student.student_name,
        student_email: student.student_email,
        student_id: student.student_id,
        parent_email: student.parent_email,
        student_grade: student.student_grade,
        student_class: student.student_class,
        current_grade: currentGrade,
        progress_percent: progressPercent,
        graded_assignment_count: gradedAssignmentCount,
        completed_assignment_count: completedAssignmentCount,
        total_assignment_count: totalAssignmentCount,
        graded_weight: Number(gradedWeight.toFixed(2)),
        total_weight: Number(totalWeight.toFixed(2)),
        course_total: Number(courseTotal.toFixed(2)),
        category_totals: roundedCategoryTotals,
        assignments,
      };
    });

    const currentGrades = students
      .map((student) => student.current_grade)
      .filter((value) => value !== null && value !== undefined)
      .map(Number);

    const classSummary = {
      student_count: students.length,
      class_average:
        currentGrades.length > 0
          ? Number((currentGrades.reduce((sum, value) => sum + value, 0) / currentGrades.length).toFixed(2))
          : 0,
      highest_grade:
        currentGrades.length > 0 ? Number(Math.max(...currentGrades).toFixed(2)) : 0,
      lowest_grade:
        currentGrades.length > 0 ? Number(Math.min(...currentGrades).toFixed(2)) : 0,
    };

    const uniqueCategories = [
      ...new Set(assignmentsResult.rows.map((row) => row.category_name).filter(Boolean)),
    ];

    const uniqueLevels = [
      ...new Set(assignmentsResult.rows.map((row) => row.level_name).filter(Boolean)),
    ];

    return res.json({
      course_id: courseId,
      content_course_id: contentCourseId,
      course_title: courseResult.rows[0].course_title,
      report_scope: reportScope,
      filters: {
        student_name: studentName,
        student_email: studentEmail,
        category_name: categoryName,
        level_name: levelName,
      },
      available_categories: uniqueCategories,
      available_levels: uniqueLevels,
      lessons: [],
      students,
      class_summary: classSummary,
    });
  } catch (error) {
    console.error("GET /api/reports/:courseId failed:", error);
    return res.status(500).json({ error: "Failed to generate report data" });
  }
}

app.get("/api/reports/:courseId", authenticateJWT, requireRole("admin", "teacher"), generateCourseReport);
app.get("/api/students/:studentEmail/courses/:courseId/report", authenticateJWT, requireRole("student"),
  require("./studentCourseReport").createStudentReportHandler({ pool, generateReport: generateCourseReport }));


app.get('/api/student-timetable-lookup', authenticateJWT, requireRole('admin','teacher','observer'), require('./studentTimetable').createStudentTimetable({pool}));

/* GET KDU ASSESSMENT GROUP GRADEBOOK */
async function readKduGradebook(req, res) {
  try {
    if (typeof submissionDeadlines !== "undefined") await submissionDeadlines.ensure();
    if (typeof heldSubmissions !== "undefined") await heldSubmissions.ensure();
    const classId = Number(req.params.classId);

    if (!classId) {
      return res.status(400).json({ error: "Valid classId is required" });
    }

    const classResult = await pool.query(
      `
      SELECT id, title AS class_name, description, master_course_id
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [classId]
    );

    if (classResult.rows.length === 0) {
      return res.status(404).json({ error: "Class not found" });
    }

    const contentClassId = Number(
      classResult.rows[0].master_course_id || classResult.rows[0].id
    );

    const groupsResult = await pool.query(
      `
      SELECT
        cc.id AS category_id,
        cc.name AS category_name,
        cc.weight_percent AS category_weight_percent,
        cs.id AS subcategory_id,
        cs.name AS subcategory_name,
        cs.weight_percent_of_parent,
        ((cc.weight_percent * cs.weight_percent_of_parent) / 100.0) AS course_weight_percent
      FROM course_categories cc
      JOIN category_subcategories cs
        ON cs.course_category_id = cc.id
      WHERE cc.course_id = $1
      ORDER BY cc.sort_order ASC, cc.id ASC, cs.sort_order ASC, cs.id ASC
      `,
      [contentClassId]
    );

    const assignmentsResult = await pool.query(
      `
      SELECT
        a.id,
        a.cohort_id,
        a.title,
        a.description,
        a.points_possible,
        a.submission_required,
        a.due_date,
        a.subcategory_id,
        cs.name AS subcategory_name,
        cc.id AS category_id,
        cc.name AS category_name,
        cc.weight_percent AS category_weight_percent,
        cs.weight_percent_of_parent,
        ((cc.weight_percent * cs.weight_percent_of_parent) / 100.0) AS course_weight_percent
      FROM assignments a
      LEFT JOIN category_subcategories cs
        ON cs.id = a.subcategory_id
      LEFT JOIN course_categories cc
        ON cc.id = cs.course_category_id
      WHERE a.class_id = $1 AND ($2::INTEGER IS NULL OR a.cohort_id IS NULL OR a.cohort_id=$2)
      ORDER BY a.due_date ASC NULLS LAST, a.id ASC
      `,
      [contentClassId, req.query.sectionId === "all" ? null : classId]
    );

    const roster = await loadGradingRoster(pool, contentClassId, req.query.sectionId === "all" ? "all" : classId);
    const cohortMemberships = new Map(roster.students.map(student => [student.student_user_id, student.cohort_ids || []]));
    const sectionTitles = new Map(roster.students.map(student => [student.student_user_id, student.section_title]));
    const studentsResult = await pool.query(
      `SELECT u.id AS student_user_id,
        CONCAT(u.first_name, ' ', u.last_name) AS student_name,
        u.email AS student_email
       FROM users u WHERE u.id = ANY($1::INTEGER[])
       ORDER BY u.first_name, u.last_name, u.email`,
      [roster.students.map(student => student.student_user_id)]
    );
    studentsResult.rows = studentsResult.rows.map(student => ({ ...student, section_title: sectionTitles.get(student.student_user_id) || "" }));

    const submissionsResult = await pool.query(
      `
      SELECT
        s.id,
        s.student_id,
        s.assignment_id,
        LOWER(s.student_email) AS student_email,
        s.score,
        s.rubric_selection,
        s.feedback,
        s.content,
        EXISTS (
          SELECT 1 FROM submission_attachments sa WHERE sa.submission_id = s.id
        ) AS has_attachment,
        EXISTS (
          SELECT 1 FROM assignment_submission_declines d
          WHERE d.assignment_id = s.assignment_id AND d.student_id = s.student_id
            AND d.resolved_at IS NULL
        ) AS has_decline,
        EXISTS (
          SELECT 1 FROM assignment_held_work h
          WHERE h.assignment_id = s.assignment_id AND h.student_id = s.student_id
            AND h.approved_at IS NULL AND h.declined_at IS NULL
        ) AS has_held_work
      FROM submissions s
      JOIN assignments a
        ON a.id = s.assignment_id
      WHERE a.class_id = $1
      `,
      [contentClassId]
    );

    const submissionsByStudentAssignment = gradebookSubmissionIndex(submissionsResult.rows);

const students = studentsResult.rows.map((student) => {
      const assignmentScores = assignmentsResult.rows.filter(assignment => !assignment.cohort_id || cohortMemberships.get(student.student_user_id)?.includes(assignment.cohort_id)).map((assignment) => {
        const submission = submissionsByStudentAssignment.get(student, assignment.id);
        const hasSubmittedWork = Boolean(
          submission && (String(submission.content || "").trim() || submission.has_attachment)
        );

        return {
          assignment_id: assignment.id,
          assignment_title: assignment.title,
          category_id: assignment.category_id,
          category_name: assignment.category_name,
          subcategory_id: assignment.subcategory_id,
          subcategory_name: assignment.subcategory_name,
          course_weight_percent:
            assignment.course_weight_percent === null
              ? null
              : Number(assignment.course_weight_percent),
          score:
            submission && submission.score !== null
              ? Number(submission.score)
              : null,
          rubric_selection: submission ? submission.rubric_selection : null,
          feedback: submission ? submission.feedback : null,
          submission_status:
            assignment.submission_required === false
              ? "no_submission_required"
              : submission?.has_decline
                ? "declined"
                : submission?.has_held_work
                  ? "awaiting_approval"
                  : hasSubmittedWork
                    ? "submitted"
                    : "not_submitted",
        };
      });

      const groupedScores = new Map();

      for (const item of assignmentScores) {
        if (!item.subcategory_id || item.score === null) {
          continue;
        }

        const key = String(item.subcategory_id);

        if (!groupedScores.has(key)) {
          groupedScores.set(key, {
            subcategory_id: item.subcategory_id,
            subcategory_name: item.subcategory_name,
            category_id: item.category_id,
            category_name: item.category_name,
            course_weight_percent: Number(item.course_weight_percent || 0),
            scores: [],
          });
        }

        groupedScores.get(key).scores.push(Number(item.score));
      }

      const groupBreakdown = Array.from(groupedScores.values()).map((group) => {
        const averageScore =
          group.scores.reduce((sum, value) => sum + value, 0) / group.scores.length;

        return {
          subcategory_id: group.subcategory_id,
          subcategory_name: group.subcategory_name,
          category_id: group.category_id,
          category_name: group.category_name,
          course_weight_percent: group.course_weight_percent,
          average_score: Number(averageScore.toFixed(2)),
          earned_course_points: Number(
            ((averageScore * group.course_weight_percent) / 100).toFixed(2)
          ),
        };
      });

      const earnedCoursePoints = groupBreakdown.reduce(
        (sum, group) => sum + group.earned_course_points,
        0
      );

      const gradedWeight = groupBreakdown.reduce(
        (sum, group) => sum + group.course_weight_percent,
        0
      );

      const currentPercent =
        gradedWeight > 0 ? (earnedCoursePoints / gradedWeight) * 100 : null;

      return {
        student_user_id: student.student_user_id,
        student_name: student.student_name,
        section_title: student.section_title,
        student_email: student.student_email,
        assignment_scores: assignmentScores,
        group_breakdown: groupBreakdown,
        earned_course_points: Number(earnedCoursePoints.toFixed(2)),
        graded_weight_percent: Number(gradedWeight.toFixed(2)),
        current_percent:
          currentPercent === null ? null : Number(currentPercent.toFixed(2)),
      };
    });

    return res.json({
      class: classResult.rows[0],
      assessment_groups: groupsResult.rows.map((group) => ({
        ...group,
        category_weight_percent: Number(group.category_weight_percent),
        weight_percent_of_parent: Number(group.weight_percent_of_parent),
        course_weight_percent: Number(group.course_weight_percent),
      })),
      assignments: assignmentsResult.rows,
      students,
    });
  } catch (err) {
    console.error("GET /api/classes/:classId/kdu-gradebook failed:", err);
    return res.status(500).json({ error: "Failed to load KDU gradebook" });
  }
}



app.get("/api/classes/:classId/kdu-gradebook", authenticateJWT, requireRole("admin", "teacher"), readKduGradebook);
const homeroomGradebook = require('./homeroomGradebook').createHomeroomGradebook({pool,readGradebook:readKduGradebook});
app.get('/api/homeroom/course-gradebooks', authenticateJWT, requireRole('observer'), homeroomGradebook.courses);
app.get('/api/homeroom/course-gradebooks/:classId', authenticateJWT, requireRole('observer'), homeroomGradebook.gradebook);

/* GET GRADEBOOK - 6 POINT RUBRIC TO PERCENT PIPELINE */
app.get("/api/classes/:classId/gradebook", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureRubricFrameworkTables();

    const classId = Number(req.params.classId);

    if (!classId) {
      return res.status(400).json({ error: "Valid classId is required" });
    }

    const classResult = await pool.query(
      `
      SELECT id, title AS class_name, description, master_course_id
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [classId]
    );

    if (classResult.rows.length === 0) {
      return res.status(404).json({ error: "Class not found" });
    }

    const contentClassId = Number(
      classResult.rows[0].master_course_id || classResult.rows[0].id
    );
    const assignments = await getAssignmentsForClass(contentClassId);
    const students = await buildRubricGradebookStudents(classId, contentClassId);

    return res.json({
      class: classResult.rows[0],
      assignments,
      students,
      grading_model: {
        input: "standard_6_point_rubric_score",
        output: "final_percent",
        conversion: [
          { score: 6, label: "Superior", percent: 100 },
          { score: 5, label: "Proficient", percent: 86 },
          { score: 4, label: "Satisfactory", percent: 73 },
          { score: 3, label: "Developing", percent: 60 },
          { score: 2, label: "Emerging", percent: 50 },
          { score: 1, label: "Incomplete", percent: 40 },
        ],
        decimal_scores: "Decimals such as 4.5 are converted between score bands.",
      },
    });
  } catch (err) {
    console.error("GET /api/classes/:classId/gradebook failed:", err);
    return res.status(500).json({ error: "Failed to fetch class gradebook" });
  }
});


function escapeCsvValue(value) {
  const text = String(value ?? "");
  if (text.includes(",") || text.includes('"') || text.includes("\n")) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function escapeWebtessTextValue(value) {
  return String(value ?? "")
    .replace(/[\t\r\n]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function roundSchoolMark(value) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return "";
  }

  return String(Math.floor(numericValue + 0.5));
}


/* GET REPORT CARD COMMENTS FOR CLASS */
app.get("/api/classes/:classId/report-comments", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureStudentInfoColumns();
    await ensureStudentReportCommentsTable();

    const classId = Number(req.params.classId);

    if (!classId) {
      return res.status(400).json({ error: "Valid classId is required" });
    }

    const result = await pool.query(
      `
      SELECT
        u.id AS student_user_id,
        CONCAT(u.first_name, ' ', u.last_name) AS student_name,
        u.email AS student_email,
        u.student_id,
        COALESCE(src.com1, '') AS com1,
        COALESCE(src.com2, '') AS com2,
        src.updated_at
      FROM class_enrollments ce
      JOIN users u
        ON u.id = ce.student_user_id
      LEFT JOIN student_report_comments src
        ON src.class_id = ce.class_id
        AND src.student_user_id = u.id
      WHERE ce.class_id = $1
      ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
      `,
      [classId]
    );

    return res.json({
      success: true,
      classId,
      comments: result.rows,
    });
  } catch (err) {
    console.error("GET /api/classes/:classId/report-comments failed:", err);
    return res.status(500).json({ error: "Failed to load report comments" });
  }
});

/* SAVE REPORT CARD COMMENTS FOR STUDENT */
app.put("/api/classes/:classId/report-comments/:studentUserId", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureStudentReportCommentsTable();

    const classId = Number(req.params.classId);
    const studentUserId = Number(req.params.studentUserId);
    const com1 = String(req.body.com1 || "").trim();
    const com2 = String(req.body.com2 || "").trim();

    if (!classId) {
      return res.status(400).json({ error: "Valid classId is required" });
    }

    if (!studentUserId) {
      return res.status(400).json({ error: "Valid studentUserId is required" });
    }

    const enrollmentResult = await pool.query(
      `
      SELECT 1
      FROM class_enrollments
      WHERE class_id = $1
        AND student_user_id = $2
      LIMIT 1
      `,
      [classId, studentUserId]
    );

    if (enrollmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Student is not enrolled in this class" });
    }

    const result = await pool.query(
      `
      INSERT INTO student_report_comments (
        class_id,
        student_user_id,
        com1,
        com2,
        updated_at
      )
      VALUES ($1, $2, $3, $4, NOW())
      ON CONFLICT (class_id, student_user_id)
      DO UPDATE
      SET com1 = EXCLUDED.com1,
          com2 = EXCLUDED.com2,
          updated_at = NOW()
      RETURNING id, class_id, student_user_id, com1, com2, updated_at
      `,
      [classId, studentUserId, com1, com2]
    );

    return res.json({
      success: true,
      comment: result.rows[0],
    });
  } catch (err) {
    console.error("PUT /api/classes/:classId/report-comments/:studentUserId failed:", err);
    return res.status(500).json({ error: "Failed to save report comments" });
  }
});

/* EXPORT WEBTESS / MINISTRY MARKS TAB-DELIMITED TEXT */
app.get("/api/classes/:classId/webtess-marks-csv", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureStudentInfoColumns();

    const classId = Number(req.params.classId);

    if (!classId) {
      return res.status(400).json({ error: "Valid classId is required" });
    }

    const classResult = await pool.query(
      `
      SELECT id, title, master_course_id
      FROM courses
      WHERE id = $1
      LIMIT 1
      `,
      [classId]
    );

    if (classResult.rows.length === 0) {
      return res.status(404).json({ error: "Class not found" });
    }

    const contentClassId = Number(
      classResult.rows[0].master_course_id || classResult.rows[0].id
    );

    const assignmentsResult = await pool.query(
      `
      SELECT
        a.id,
        a.subcategory_id,
        ((cc.weight_percent * cs.weight_percent_of_parent) / 100.0) AS course_weight_percent
      FROM assignments a
      LEFT JOIN category_subcategories cs
        ON cs.id = a.subcategory_id
      LEFT JOIN course_categories cc
        ON cc.id = cs.course_category_id
      WHERE a.class_id = $1 AND (a.cohort_id IS NULL OR a.cohort_id = $2)
      ORDER BY a.id ASC
      `,
      [contentClassId, classId]
    );

    const studentsResult = await pool.query(
      `
      SELECT
        CONCAT(u.first_name, ' ', u.last_name) AS student_name,
        u.email AS student_email,
        COALESCE(
          NULLIF(TRIM(u.student_id), ''),
          NULLIF(TRIM(directory.student_id), ''),
          ''
        ) AS student_id,
        COALESCE(src.com1, '') AS com1,
        COALESCE(src.com2, '') AS com2
      FROM class_enrollments ce
      JOIN users u
        ON u.id = ce.student_user_id
      LEFT JOIN LATERAL (
        SELECT ms.student_id
        FROM master_students ms
        WHERE COALESCE(u.email, '') <> ''
          AND LOWER(ms.student_email) = LOWER(u.email)
        ORDER BY ms.id ASC
        LIMIT 1
      ) directory ON TRUE
      LEFT JOIN student_report_comments src
        ON src.class_id = ce.class_id
        AND src.student_user_id = u.id
      WHERE ce.class_id = $1
      ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC
      `,
      [classId]
    );

    const studentsMissingIds = studentsResult.rows.filter(
      (student) => !String(student.student_id || "").trim()
    );

    if (studentsMissingIds.length > 0) {
      const missingNames = studentsMissingIds
        .slice(0, 8)
        .map((student) => student.student_name || student.student_email)
        .join(", ");
      const additionalCount = Math.max(0, studentsMissingIds.length - 8);
      const additionalText = additionalCount > 0 ? ` and ${additionalCount} more` : "";

      return res.status(422).json({
        error: `WebTESS Student IDs are missing for: ${missingNames}${additionalText}. Add the IDs to the student roster, then download again.`,
        missing_student_count: studentsMissingIds.length,
      });
    }

    const submissionsResult = await pool.query(
      `
      SELECT
        s.assignment_id,
        LOWER(s.student_email) AS student_email,
        s.score
      FROM submissions s
      JOIN assignments a
        ON a.id = s.assignment_id
      WHERE a.class_id = $1 AND (a.cohort_id IS NULL OR a.cohort_id = $2)
      `,
      [contentClassId, classId]
    );

    const submissionsByStudentAssignment = new Map();

    for (const submission of submissionsResult.rows) {
      submissionsByStudentAssignment.set(
        `${submission.student_email}:${submission.assignment_id}`,
        submission
      );
    }

    const webtessRows = [
      ["StudentID", "Mark", "Work", "Abs", "Com1", "Com2"],
    ];

    for (const student of studentsResult.rows) {
      const groupedScores = new Map();

      for (const assignment of assignmentsResult.rows) {
        const submission = submissionsByStudentAssignment.get(
          `${String(student.student_email).toLowerCase()}:${assignment.id}`
        );

        if (!assignment.subcategory_id || !submission || submission.score === null) {
          continue;
        }

        const key = String(assignment.subcategory_id);

        if (!groupedScores.has(key)) {
          groupedScores.set(key, {
            course_weight_percent: Number(assignment.course_weight_percent || 0),
            scores: [],
          });
        }

        groupedScores.get(key).scores.push(Number(submission.score));
      }

      const groupBreakdown = Array.from(groupedScores.values()).map((group) => {
        const averageScore =
          group.scores.reduce((sum, value) => sum + value, 0) / group.scores.length;

        return {
          course_weight_percent: group.course_weight_percent,
          earned_course_points: (averageScore * group.course_weight_percent) / 100,
        };
      });

      const earnedCoursePoints = groupBreakdown.reduce(
        (sum, group) => sum + group.earned_course_points,
        0
      );

      const gradedWeight = groupBreakdown.reduce(
        (sum, group) => sum + group.course_weight_percent,
        0
      );

      const currentPercent = gradedWeight > 0 ? (earnedCoursePoints / gradedWeight) * 100 : null;
      const mark = currentPercent === null ? "" : roundSchoolMark(currentPercent);

      webtessRows.push([
        student.student_id || "",
        mark,
        "",
        "",
        student.com1 || "",
        student.com2 || "",
      ]);
    }

    const webtessText = webtessRows
      .map((row) => row.map(escapeWebtessTextValue).join("\t"))
      .join("\r\n");

    const safeClassTitle = String(classResult.rows[0].title || "class")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase();

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeClassTitle || "class"}-webtess-marks.txt"`
    );

    return res.send(webtessText);
  } catch (err) {
    console.error("GET /api/classes/:classId/webtess-marks-csv failed:", err);
    return res.status(500).json({ error: "Failed to export WebTESS marks file" });
  }
});


/* EXAM SECTION MARK ENTRY - RAW MARKS TO KDU CONVERSION */
app.get("/api/assignments/:assignmentId/sections", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureAssignmentSectionTables();

    const assignmentId = Number(req.params.assignmentId);

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    const result = await pool.query(
      `
      SELECT
        id,
        assignment_id,
        section_name,
        competency_bucket,
        max_points,
        section_weight,
        sort_order
      FROM assignment_sections
      WHERE assignment_id = $1
      ORDER BY sort_order ASC, id ASC
      `,
      [assignmentId]
    );

    return res.json({
      success: true,
      assignmentId,
      sections: result.rows,
    });
  } catch (err) {
    console.error("GET /api/assignments/:assignmentId/sections failed:", err);
    return res.status(500).json({ error: "Failed to load assignment sections" });
  }
});

app.put("/api/assignments/:assignmentId/sections", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  let client;
  try {
    await ensureAssignmentSectionTables();

    const assignmentId = Number(req.params.assignmentId);
    const sections = Array.isArray(req.body.sections) ? req.body.sections : [];

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (sections.length === 0) {
      return res.status(400).json({ error: "At least one section is required" });
    }

    const assignmentResult = await pool.query(
      `
      SELECT id
      FROM assignments
      WHERE id = $1
      LIMIT 1
      `,
      [assignmentId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ error: "Assignment not found" });
    }

    client = await pool.connect();
    await client.query("BEGIN");

    await client.query(
      `
      DELETE FROM assignment_sections
      WHERE assignment_id = $1
      `,
      [assignmentId]
    );

    const insertedSections = [];

    for (let index = 0; index < sections.length; index += 1) {
      const section = sections[index];
      const sectionName = String(section.section_name || section.name || "").trim();
      const competencyBucket = String(section.competency_bucket || "").trim().toUpperCase();
      const maxPoints = Number(section.max_points);
      const sectionWeight = Number(section.section_weight || 1);

      if (!sectionName) {
        throw new Error("Every section needs a name");
      }

      if (!["KNOW", "DO", "UNDERSTAND"].includes(competencyBucket)) {
        throw new Error("Every section needs a KDU bucket: KNOW, DO, or UNDERSTAND");
      }

      if (!Number.isFinite(maxPoints) || maxPoints <= 0) {
        throw new Error("Every section needs max_points greater than 0");
      }

      const insertedResult = await client.query(
        `
        INSERT INTO assignment_sections (
          assignment_id,
          section_name,
          competency_bucket,
          max_points,
          section_weight,
          sort_order
        )
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, assignment_id, section_name, competency_bucket, max_points, section_weight, sort_order
        `,
        [
          assignmentId,
          sectionName,
          competencyBucket,
          maxPoints,
          Number.isFinite(sectionWeight) && sectionWeight > 0 ? sectionWeight : 1,
          index + 1,
        ]
      );

      insertedSections.push(insertedResult.rows[0]);
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      assignmentId,
      sections: insertedSections,
    });
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("PUT /api/assignments/:assignmentId/sections failed:", err);
    return res.status(500).json({ error: err.message || "Failed to save assignment sections" });
  } finally {
    client?.release();
  }
});

app.get("/api/assignments/:assignmentId/section-scores", authenticateJWT, requireRole("admin", "teacher"), async (req, res) => {
  try {
    await ensureAssignmentSectionTables();

    const assignmentId = Number(req.params.assignmentId);


    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    const assignmentResult = await pool.query("SELECT class_id, cohort_id FROM assignments WHERE id = $1", [assignmentId]);
    if (!assignmentResult.rows.length) return res.status(404).json({ error: "Assignment not found" });
    const roster = await loadGradingRoster(pool, assignmentResult.rows[0].class_id, req.query.sectionId, assignmentResult.rows[0].cohort_id);

    const result = await pool.query(
      `
      SELECT
        aps.id AS assignment_section_id,
        aps.section_name,
        aps.competency_bucket,
        aps.max_points,
        aps.section_weight,
        aps.sort_order,
        u.id AS student_user_id,
        CONCAT(u.first_name, ' ', u.last_name) AS student_name,
        u.email AS student_email,
        sss.earned_points,
        sss.converted_competency_level
      FROM assignments a
      JOIN users u
        ON u.id = ANY($2::INTEGER[])
      JOIN assignment_sections aps
        ON aps.assignment_id = a.id
      LEFT JOIN student_section_scores sss
        ON sss.assignment_section_id = aps.id
        AND sss.student_user_id = u.id
      WHERE a.id = $1
      ORDER BY u.first_name ASC, u.last_name ASC, u.email ASC, aps.sort_order ASC, aps.id ASC
      `,
      [assignmentId, roster.students.map(student => student.student_user_id)]
    );

    return res.json({
      success: true,
      assignmentId,
      rows: result.rows,
    });
  } catch (err) {
    console.error("GET /api/assignments/:assignmentId/section-scores failed:", err);
    return res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to load section scores" });
  }
});

app.post("/api/assignments/:assignmentId/section-scores", authenticateJWT, requireRole("admin", "teacher"), cohortGradingMiddleware(pool), heldSubmissions.gradeMiddleware, async (req, res) => {
  let client;
  try {
    await ensureAssignmentSectionTables();

    const assignmentId = Number(req.params.assignmentId);
    const studentUserId = Number(req.body.student_user_id);
    const scores = Array.isArray(req.body.scores) ? req.body.scores : [];

    if (!assignmentId) {
      return res.status(400).json({ error: "Valid assignmentId is required" });
    }

    if (!studentUserId) {
      return res.status(400).json({ error: "Valid student_user_id is required" });
    }

    client = await pool.connect();
    await client.query("BEGIN");

    for (const scoreRow of scores) {
      const assignmentSectionId = Number(scoreRow.assignment_section_id);
      const earnedPoints =
        scoreRow.earned_points === "" || scoreRow.earned_points === null || scoreRow.earned_points === undefined
          ? null
          : Number(scoreRow.earned_points);

      if (!assignmentSectionId) {
        continue;
      }

      const sectionResult = await client.query(
        `
        SELECT id, max_points
        FROM assignment_sections
        WHERE id = $1
          AND assignment_id = $2
        LIMIT 1
        `,
        [assignmentSectionId, assignmentId]
      );

      if (sectionResult.rows.length === 0) {
        continue;
      }

      const convertedLevel =
        earnedPoints === null
          ? null
          : rawPercentToCompetencyLevel(earnedPoints, sectionResult.rows[0].max_points);

      await client.query(
        `
        INSERT INTO student_section_scores (
          student_user_id,
          assignment_section_id,
          earned_points,
          converted_competency_level,
          updated_at
        )
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (student_user_id, assignment_section_id)
        DO UPDATE
        SET earned_points = EXCLUDED.earned_points,
            converted_competency_level = EXCLUDED.converted_competency_level,
            updated_at = NOW()
        `,
        [studentUserId, assignmentSectionId, earnedPoints, convertedLevel]
      );
    }

    const syncedResult = await syncSectionScoresToSubmission(assignmentId, studentUserId, client);

    await client.query("COMMIT");

    return res.json({
      success: true,
      assignmentId,
      student_user_id: studentUserId,
      ...syncedResult,
    });
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("POST /api/assignments/:assignmentId/section-scores failed:", err);
    return res.status(500).json({ error: err.message || "Failed to save section scores" });
  } finally {
    client?.release();
  }
});


/* SAFE REPORT API */
app.post(
  "/api/safe-reports",
  authenticateJWT,
  requireRole("student"),
  upload.single("attachment"),
  async (req, res) => {
    try {
      await ensureSafeReportTables();

      const studentUserId = Number(req.user?.id);
      const studentEmail = String(req.user?.email || "").trim();
      const category = String(req.body?.category || "").trim();
      const description = String(req.body?.description || "").trim();
      const location = String(req.body?.location || "").trim();
      const peopleInvolved = String(req.body?.people_involved || "").trim();

      if (!studentUserId) {
        return res.status(400).json({ error: "Student user ID is required" });
      }

      if (!category) {
        return res.status(400).json({ error: "Category is required" });
      }

      if (!description) {
        return res.status(400).json({ error: "Description is required" });
      }

      const userResult = await pool.query(
        `
        SELECT id, email, first_name, last_name
        FROM users
        WHERE id = $1
        LIMIT 1
        `,
        [studentUserId]
      );

      if (userResult.rows.length === 0) {
        return res.status(404).json({ error: "Student account not found" });
      }

      const student = userResult.rows[0];
      const studentName = [student.first_name, student.last_name]
        .filter(Boolean)
        .join(" ")
        .trim();

      const result = await pool.query(
        `
        INSERT INTO safe_reports (
          student_user_id,
          student_name,
          student_email,
          category,
          description,
          location,
          people_involved,
          attachment_original_name,
          attachment_stored_name,
          attachment_path,
          attachment_mime_type,
          attachment_size_bytes
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING id, category, status, created_at
        `,
        [
          studentUserId,
          studentName,
          student.email || studentEmail,
          category,
          description,
          location,
          peopleInvolved,
          req.file?.originalname || "",
          req.file?.filename || "",
          req.file ? `/uploads/${req.file.filename}` : "",
          req.file?.mimetype || "",
          Number(req.file?.size || 0),
        ]
      );

      return res.status(201).json({
        success: true,
        report: result.rows[0],
      });
    } catch (err) {
      console.error("POST /api/safe-reports failed:", err);
      return res.status(500).json({
        error: err.message || "Failed to submit safe report",
      });
    }
  }
);

/* ADMIN SAFE REPORTS API */
app.get(
  "/api/admin/safe-reports",
  authenticateJWT,
  requireRole("admin"),
  async (req, res) => {
    try {
      await ensureSafeReportTables();

      const result = await pool.query(
        `
        SELECT
          id,
          student_user_id,
          student_name,
          student_email,
          category,
          description,
          location,
          people_involved,
          attachment_original_name,
          attachment_path,
          attachment_mime_type,
          attachment_size_bytes,
          status,
          admin_notes,
          created_at,
          updated_at
        FROM safe_reports
        ORDER BY created_at DESC, id DESC
        `
      );

      return res.json({
        success: true,
        reports: result.rows,
      });
    } catch (err) {
      console.error("GET /api/admin/safe-reports failed:", err);
      return res.status(500).json({
        error: "Failed to load safe reports",
      });
    }
  }
);

// Accept health and login requests while idempotent schema preparation runs.
// Waiting for every migration before opening the port makes Railway report 502
// throughout a slow database reconnect, even when the application code is fine.
const server = app.listen(port, () => {
  console.log("Super LMS backend running on port 3000");
});
server.requestTimeout = 900000;
const databaseWatchdog = startDatabaseWatchdog(pool, {
  onStateChange(status) {
    databaseServiceStatus = status;
    if (status.state === "repairing") {
      console.error("SUPER LMS database auto-repair mode enabled.");
    }
  },
});
// Do not wait for the first interval before detecting an existing lock.
databaseWatchdog.check();

async function prepareBackendDatabase() {
  // Schema preparation contains DDL against related tables. Running every
  // operation concurrently can create a lock convoy that leaves normal course
  // and dashboard reads waiting indefinitely after a deploy.
  const preparationSteps = [
    () => ensureAssignmentCohorts(pool),
    () => ensurePasswordRecoveryTables(),
    () => ensureStudentInfoColumns(),
    () => ensureManualStudentDirectorySupport(),
    () => ensureRubricFrameworkTables(),
    () => ensureStudentReportCommentsTable(),
    () => ensureSafeReportTables(),
    () => ensureAttendanceTables(),
    () => ensureAssignmentSectionTables(),
    () => ensureAssignmentResourceTables(),
    () => ensureLearningPathItemTables(),
    () => ensureLessonsTables(),
    () => ensureCourseResourcesTable(),
    () => ensureAssessmentTables(),
    () => ensureCourseSectionStructure(),
    () => backfillLegacyCourseResources(),
  ];
  for (const prepare of preparationSteps) await prepare();
}

// Production schema changes are applied deliberately. Re-running ALTER TABLE
// statements on every web restart can queue an exclusive lock ahead of normal
// Courses/Dashboard reads and make the live school appear frozen.
const runStartupPreparation = process.env.NODE_ENV !== "production" || process.env.RUN_STARTUP_SCHEMA_PREPARATION === "true";
(runStartupPreparation ? prepareBackendDatabase() : Promise.resolve())
  .then(() => console.log(runStartupPreparation ? "Backend database preparation complete." : "Production schema preparation skipped during web startup."))
  .catch((err) => {
    console.error("Failed to prepare backend database:", err);
  });
