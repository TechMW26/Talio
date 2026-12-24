const lower = value => String(value ?? '').toLocaleLowerCase('en-US')

export function employeeSearchTerms(query) {
  const text = lower(query).trim().slice(0, 100)
  // A pasted, formatted telephone number is a single string of digits.
  if (/^[+()\d.\s-]+$/.test(text) && /\d/.test(text)) return [text.replace(/\D/g, '')]
  return text.split(/\s+/).filter(Boolean)
}

export function employeeMatchesSearch(employee, terms, departments, designations) {
  if (!terms.length) return true
  const designation = designations?.get(String(employee.designation)) || employee.designation
  const units = [employee.department, ...(Array.isArray(employee.departments) ? employee.departments : [])].flatMap(unit => {
    const item = departments?.get(String(unit)) || unit
    return typeof item === 'string' && !departments ? [item] : [item?.name, item?.code]
  })
  const digits = lower(employee.phone).replace(/\D/g, '')
  const fields = [
    employee.firstName, employee.lastName, employee.email, employee.employeeCode, employee._id,
    digits, employee.designationLevelName,
    employee.designationLevel && 'L' + employee.designationLevel,
    typeof designation === 'string' && !designations ? designation : designation?.title,
    designation?.levelName, designation?.code, ...units,
  ].filter(Boolean).map(lower)
  return terms.every(term => fields.some(field => field.includes(term)) ||
    (digits.length === 10 && term === '91' + digits) ||
    (/^\d+$/.test(term) && lower(employee.employeeCode).replace(/[\s-]/g, '') === term))
}
