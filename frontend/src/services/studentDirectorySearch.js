export function matchesStudentSearch(student, query) {
  const normalize = value => String(value || '').normalize('NFKC').toLowerCase().trim()
  const searchable = normalize([
    student.student_name, student.display_name, student.search_names,
    student.student_email, student.student_id, student.pen, student.current_homeform,
  ].filter(Boolean).join(' '))
  return normalize(query).split(/\s+/).filter(Boolean).every(term => searchable.includes(term))
}
