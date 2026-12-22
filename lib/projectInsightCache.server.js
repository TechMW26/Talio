import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const collection = 'projectinsights'
const ordered = rows => rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])))

// Hash the underlying project facts, never generated text, request time, or
// rolling forecast dates. A cached assessment is a dated snapshot, not a timer.
export function insightVersion(project, members, tasks) {
  const facts = [
    project._id, project.name, project.description, project.status, project.priority,
    project.startDate, project.endDate, project.completionPercentage, project.projectHead,
    project.projectHeads, project.department, project.taskStatuses,
    ordered(members.map(({ user, role }) => [user._id, user.firstName, user.lastName, role])),
    ordered(tasks.map(task => [
      task._id, task.title, task.description, task.status, task.priority, task.dueDate,
      task.createdAt, task.completedAt, task.estimatedHours,
      ordered(task.assignees.map(({ user, assignmentStatus }) => [user?._id, assignmentStatus])),
      (task.subtasks || []).map(item => [item._id, item.title, item.completed, item.pendingAcceptance]),
    ])),
  ]
  return createHash('sha256').update(JSON.stringify(facts)).digest('hex')
}

export async function readInsightCache(database, projectId) {
  return (await database.get(collection, projectId))?.saved || null
}

// One tenant-scoped record per project. A short lease prevents duplicate paid
// calls across tabs and serverless instances without holding a DB transaction open.
export async function generateOnce(database, projectId, version, refresh, generate) {
  const lease = { id: randomUUID(), version, until: Date.now() + 30000 }
  const reserve = () => database.transaction(async tx => {
    const row = await tx.get(collection, projectId)
    if (!refresh && row?.saved?.version === version) return { hit: row.saved }
    if (row?.lease?.version === version && row.lease.until > Date.now()) return { join: row.lease.id }
    const next = { _id: projectId, saved: row?.saved || null, lease }
    if (row) await tx.replace(collection, next)
    else await tx.create(collection, next)
    return { previous: row?.saved }
  })
  const reservation = await reserve().catch(error => {
    if (error.code === 'ALREADY_EXISTS') return reserve()
    throw error
  })
  if (reservation.hit) return reservation.hit
  if (reservation.join) {
    const stop = Date.now() + 21000
    while (Date.now() < stop) {
      await delay(500)
      const row = await database.get(collection, projectId)
      if (row?.lease?.id !== reservation.join) {
        return row?.saved?.generation === reservation.join ? row.saved : null
      }
    }
    return null
  }

  let saved = null
  try {
    const insights = await generate(reservation.previous?.insights)
    if (insights) saved = { version, generation: lease.id, generatedAt: new Date().toISOString(), insights }
  } finally {
    // A newer revision may have finished first. Never replace it or discard
    // the last good result on timeout, malformed output, or failed refresh.
    await database.transaction(async tx => {
      const row = await tx.get(collection, projectId)
      if (row?.lease?.id !== lease.id) {
        throw Object.assign(new Error('Project analysis superseded.'), { status: 409 })
      }
      await tx.replace(collection, { _id: projectId, saved: saved || row.saved })
    })
  }
  return saved
}
