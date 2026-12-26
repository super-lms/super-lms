export function attendanceReturnTarget(courseId, pathname = "") {
  const id = String(courseId || "").trim();
  if (!id) return "/dashboard";
  if (pathname.startsWith("/admin/")) {
    return `/admin/courses/${encodeURIComponent(id)}`;
  }
  return `/courses?courseId=${encodeURIComponent(id)}`;
}

export function hasUnsavedAttendance(rows, savedRows) {
  if (rows.length !== savedRows.length) return true;
  return rows.some((row, index) => {
    const saved = savedRows[index];
    return row.student_email !== saved.student_email
      || row.attendance_status !== saved.attendance_status
      || row.attendance_note !== saved.attendance_note;
  });
}
