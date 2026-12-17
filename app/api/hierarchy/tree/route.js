import { profilePhotoFields } from '@/lib/profilePhoto'
import { NextResponse } from 'next/server'
import { getAuthAndDatabase } from '@/lib/auth'
import { collectFirestorePages, readFirestoreReferences } from '@/lib/platform/firestoreQueries.server'
import { LEVEL_NAMES, inferLevelFromTitle } from '@/lib/designationLevels'
import { getReportingParent } from '@/lib/employeeReporting'

export const dynamic = 'force-dynamic'

function rawTitle(emp) {
  const d = emp.designation
  if (!d) return emp.designationLevelName || ''
  if (typeof d === 'string') return d
  const t = d.title || d.name
  if (typeof t === 'object' && t) return t.name || t.title || ''
  return t || emp.designationLevelName || ''
}

function levelOf(emp) {
  const fromEmp = Number(emp.designationLevel || 0)
  const fromDesig = Number(emp.designation?.level || 0)
  const stored = fromEmp || fromDesig
  if (stored >= 1 && stored <= 9) return stored
  // Fallback: infer from title
  return inferLevelFromTitle(rawTitle(emp))
}

function isHrText(value) {
  const t = String(value || '').trim().toLowerCase()
  if (!t) return false
  return /(human\s*resource|people\s*operations|people\s*&?\s*culture|talent\s*management|^hr$|\bhr\b|hrbp|hr\s*ops)/.test(t)
}

export async function GET(request) {
  try {
    const auth = await getAuthAndDatabase(request, { queryFields: { employees: ['status'], users: ['employeeId'] } })
    if (!auth.success) {
      return NextResponse.json({ success: false, message: auth.message }, { status: 401 })
    }

    const { database } = auth
    const viewerUserId = String(auth.user?._id || auth.user?.userId || '')

    const records = await collectFirestorePages(database, 'employees', { filters: [{ field: 'status', operator: 'in', value: ['active', 'probation', 'on_leave'] }] })
    const [designations, departments] = await Promise.all([
      readFirestoreReferences(database, 'designations', records.map(employee => employee.designation)),
      readFirestoreReferences(database, 'departments', records.map(employee => employee.department)),
    ])
    const employees = records.map(employee => ({ ...employee, designation: designations.get(String(employee.designation)) || null, department: departments.get(String(employee.department)) || null }))

    if (!employees.length) {
      return NextResponse.json({ success: true, data: { roots: [], totalEmployees: 0, viewerEmployeeId: null } })
    }

    const users = []
    for (let offset = 0; offset < employees.length; offset += 30) {
      users.push(...await collectFirestorePages(database, 'users', { filters: [{ field: 'employeeId', operator: 'in', value: employees.slice(offset, offset + 30).map(employee => employee._id) }] }))
    }

    const employeesById = new Map(employees.map((e) => [String(e._id), e]))
    const userByEmployeeId = new Map(users.map((u) => [String(u.employeeId), u]))

    let viewerEmployeeId = null
    const viewerUser = users.find((u) => String(u._id) === viewerUserId)
    if (viewerUser?.employeeId) viewerEmployeeId = String(viewerUser.employeeId)
    if (!viewerEmployeeId && auth.user?.employeeId) {
      const eid = auth.user.employeeId
      viewerEmployeeId = typeof eid === 'object' ? String(eid._id || eid.id || '') : String(eid)
    }

    // Department index
    const deptToMembers = new Map()
    const deptName = new Map()
    for (const emp of employees) {
      const dId = emp.department ? String(emp.department._id || emp.department) : '__none__'
      if (!deptToMembers.has(dId)) deptToMembers.set(dId, [])
      deptToMembers.get(dId).push(String(emp._id))
      if (emp.department?.name) deptName.set(dId, emp.department.name)
    }

    // Compute & cache level per employee
    const levelById = new Map()
    employees.forEach((e) => levelById.set(String(e._id), levelOf(e)))

    // Department head pick (highest level + isDepartmentHead flag tiebreaker)
    const deptToHead = new Map()
    for (const [dId, mids] of deptToMembers.entries()) {
      let head = null
      let bestScore = -1
      for (const mid of mids) {
        const u = userByEmployeeId.get(mid)
        const isFlagged =
          (u?.isDepartmentHead && (u?.headOfDepartments || []).map(String).includes(dId)) ||
          (u?.isDepartmentManager && (u?.departmentManagerOf || []).map(String).includes(dId))
        const lvl = levelById.get(mid) || 0
        const score = (isFlagged ? 1000 : 0) + lvl
        if (score > bestScore) {
          bestScore = score
          head = mid
        }
      }
      if (head) deptToHead.set(dId, head)
    }

    // Match the relationship used by employee records and workflow routing.
    // Never invent a reporting line from a department or designation alone.
    const parentOf = new Map()
    for (const emp of employees) {
      const empId = String(emp._id)
      const parent = getReportingParent(emp)
      parentOf.set(empId, parent !== empId && employeesById.has(parent) ? parent : null)
    }

    // Cycle protection
    function hasCycle(start) {
      let cur = start
      const seen = new Set()
      while (cur) {
        if (seen.has(cur)) return true
        seen.add(cur)
        cur = parentOf.get(cur)
      }
      return false
    }
    for (const empId of parentOf.keys()) if (hasCycle(empId)) parentOf.set(empId, null)

    // Build nodes
    const nodes = new Map()
    for (const emp of employees) {
      const empId = String(emp._id)
      const u = userByEmployeeId.get(empId)
      const dId = emp.department ? String(emp.department._id || emp.department) : null
      const isHead = dId && deptToHead.get(dId) === empId
      const lvl = levelById.get(empId) || 1
      const deptLabel = emp.department?.name || (dId && deptName.get(dId)) || null
      const titleLabel = rawTitle(emp) || ''
      nodes.set(empId, {
        id: empId,
        name: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Unnamed',
        designation: titleLabel || 'No designation',
        level: lvl,
        levelName: LEVEL_NAMES[lvl] || `Level ${lvl}`,
        dateOfJoining: emp.dateOfJoining || null,
        dateOfBirth: emp.dateOfBirth || null,
        ...profilePhotoFields(emp),
        bio: emp.bio || '',
        status: emp.status || 'active',
        department: deptLabel,
        departmentId: dId,
        isDepartmentHead: !!isHead || !!u?.isDepartmentHead,
        isHR: isHrText(deptLabel) || isHrText(titleLabel),
        isViewer: empId === viewerEmployeeId,
        children: [],
      })
    }

    const roots = []
    for (const [empId, parent] of parentOf.entries()) {
      const node = nodes.get(empId)
      if (!node) continue
      if (parent && nodes.has(parent)) nodes.get(parent).children.push(node)
      else roots.push(node)
    }

    function sortRecursive(list) {
      list.sort((a, b) => b.level - a.level || a.name.localeCompare(b.name))
      list.forEach((n) => sortRecursive(n.children))
    }
    sortRecursive(roots)

    return NextResponse.json({
      success: true,
      data: { roots, totalEmployees: employees.length, viewerEmployeeId },
    })
  } catch (error) {
    console.error('Hierarchy tree error:', error)
    return NextResponse.json({ success: false, message: error.message || 'Failed to load hierarchy tree' }, { status: 500 })
  }
}
