export function lessonWorkspacePath(pathname, search, { create = false } = {}) {
  const params = new URLSearchParams(search);
  const master = params.get("view") === "master" || params.get("sectionId") === "all";
  const pathCourse = pathname.match(/^\/(?:admin\/)?(?:courses|course-assignments)\/(\d+)(?:\/|$)/)?.[1];
  const courseId = (!master && params.get("sectionId")) || params.get("courseId")
    || params.get("classId") || pathCourse;
  if (!courseId || courseId === "all") return "/lessons";
  const query = new URLSearchParams({ courseId });
  if (master) query.set("view", "master");
  if (create) query.set("section", "create");
  return `/lessons?${query}${create ? "#create-lesson" : ""}`;
}

export function lessonsForWorkspace(lessons, courses, requestedCourseId) {
  if (!requestedCourseId) return lessons;
  const selected = courses.find(course => String(course.id) === String(requestedCourseId));
  const contentId = selected?.content_course_id || selected?.master_course_id || requestedCourseId;
  return lessons.filter(lesson => String(lesson.course_id) === String(contentId)
    || String(lesson.course_id) === String(requestedCourseId));
}
