import test from "node:test";
import assert from "node:assert/strict";
import { lessonWorkspacePath, lessonsForWorkspace } from "./lessonNavigation.js";
import { readWorkspaceLocation, updateWorkspaceUrl } from "./workspaceLocation.js";

test("Lessons uses the live class selection even when the router still has the old address", () => {
  const browser = new EventTarget();
  browser.location = new URL("https://example.invalid/courses");
  browser.history = { pushState(_state, _title, url) { browser.location = new URL(url, browser.location); } };
  updateWorkspaceUrl("/courses?courseId=94", false, browser);
  let live = readWorkspaceLocation(browser);
  assert.equal(lessonWorkspacePath(live.pathname, live.search), "/lessons?courseId=94");
  updateWorkspaceUrl("/courses?courseId=95", false, browser);
  live = readWorkspaceLocation(browser);
  assert.equal(lessonWorkspacePath(live.pathname, live.search), "/lessons?courseId=95");
});

test("the same content-course ID stays class-only unless Master Class is explicitly selected", () => {
  assert.equal(lessonWorkspacePath("/courses", "?courseId=94"), "/lessons?courseId=94");
  assert.equal(lessonWorkspacePath("/courses", "?courseId=94&view=master"), "/lessons?courseId=94&view=master");
  assert.equal(lessonWorkspacePath("/gradebook", "?classId=94&sectionId=all"), "/lessons?courseId=94&view=master");
});

test("section selection takes precedence over a shared content course and path IDs are retained", () => {
  assert.equal(lessonWorkspacePath("/assignments", "?classId=94&sectionId=95"), "/lessons?courseId=95");
  assert.equal(lessonWorkspacePath("/courses/95/attendance", ""), "/lessons?courseId=95");
  assert.equal(lessonWorkspacePath("/course-assignments/94", "?sectionId=95"), "/lessons?courseId=95");
});

test("Lessons browses; only the separate creation shortcut requests the form", () => {
  assert.equal(lessonWorkspacePath("/lessons", "?courseId=94&section=create"), "/lessons?courseId=94");
  assert.equal(lessonWorkspacePath("/courses", "?courseId=95", { create: true }), "/lessons?courseId=95&section=create#create-lesson");
  assert.equal(lessonWorkspacePath("/courses", "?courseId=94&view=master", { create: true }), "/lessons?courseId=94&view=master&section=create#create-lesson");
});

test("without a selected class, Lessons keeps the general directory rather than guessing", () => {
  assert.equal(lessonWorkspacePath("/dashboard", ""), "/lessons");
  assert.equal(lessonWorkspacePath("/assignments", "?sectionId=all"), "/lessons");
});

test("a selected section sees its shared lessons and its own lessons, not another section's", () => {
  const courses = [{ id: 94, content_course_id: 94 }, { id: 95, master_course_id: 94 }, { id: 96, master_course_id: 94 }];
  const lessons = [{ id: 1, course_id: 94 }, { id: 2, course_id: 95 }, { id: 3, course_id: 96 }, { id: 4, course_id: 110 }];
  assert.deepEqual(lessonsForWorkspace(lessons, courses, "95").map(lesson => lesson.id), [1, 2]);
  assert.deepEqual(lessonsForWorkspace(lessons, courses, "94").map(lesson => lesson.id), [1]);
  assert.deepEqual(lessonsForWorkspace(lessons, [], "95").map(lesson => lesson.id), [2]);
  assert.equal(lessonsForWorkspace(lessons, courses, ""), lessons);
});
