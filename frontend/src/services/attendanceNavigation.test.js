import { test } from "node:test";
import assert from "node:assert/strict";
import { attendanceReturnTarget, hasUnsavedAttendance } from "./attendanceNavigation.js";

test("attendance opened from a course returns to that selected section's builder", () => {
  // Teachers and administrators in teacher preview use this same route.
  assert.equal(attendanceReturnTarget(94, "/courses/94/attendance"), "/courses?courseId=94");
  assert.equal(attendanceReturnTarget(95, "/courses/95/attendance"), "/courses?courseId=95");
});

test("direct admin and general attendance retain their existing return destinations", () => {
  assert.equal(attendanceReturnTarget(94, "/admin/courses/94/attendance"), "/admin/courses/94");
  assert.equal(attendanceReturnTarget(undefined, "/attendance"), "/dashboard");
});

const saved = [
  { student_email: "one@example.test", attendance_status: "Present", attendance_note: "" },
  { student_email: "two@example.test", attendance_status: "Late", attendance_note: "Bus delayed" },
];

test("status, note and bulk changes warn; unchanged or reverted attendance does not", () => {
  assert.equal(hasUnsavedAttendance(saved.map(row => ({ ...row })), saved), false);
  assert.equal(hasUnsavedAttendance([{ ...saved[0], attendance_status: "Absent" }, saved[1]], saved), true);
  assert.equal(hasUnsavedAttendance([saved[0], { ...saved[1], attendance_note: "Updated note" }], saved), true);
  assert.equal(hasUnsavedAttendance(saved.map(row => ({ ...row, attendance_status: "Excused" })), saved), true);
  assert.equal(hasUnsavedAttendance(saved.slice(0, 1), saved), true);
});

test("a successful save clears the warning only for the rows actually submitted", () => {
  const submitted = [{ ...saved[0], attendance_status: "Late" }, saved[1]];
  assert.equal(hasUnsavedAttendance(submitted, submitted), false);
  const editedDuringSave = [submitted[0], { ...submitted[1], attendance_note: "Later edit" }];
  assert.equal(hasUnsavedAttendance(editedDuringSave, submitted), true);
  assert.equal(hasUnsavedAttendance(submitted, saved), true); // failed save keeps the earlier baseline
});
