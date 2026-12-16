export function assignmentMatchesAssessmentGroup(assignment, group) {
  const sameId = (left, right) => left != null && right != null && String(left) === String(right)
  return sameId(assignment.category_id, group.category_id) && sameId(assignment.subcategory_id, group.subcategory_id)
}

export function formatAllocationPercent(value) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '—'
  return `${Number(value)}%`
}
