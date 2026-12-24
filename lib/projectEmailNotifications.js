import { companyClock } from '@/lib/companyClock.server'
import { getTimezone } from '@/lib/timezone'
import { createHash, randomBytes } from 'node:crypto'
import { getFirestoreTenantDatabase } from '@/lib/platform/firestoreApplication.server'
import { readReportPages } from '@/lib/platform/firestoreSuperadmin.server'
import { getFirestoreMediaRepository } from '@/lib/platform/firestoreMedia.server'
import { getTenantBlob, buildTenantRootPrefix } from '@/lib/platform/blobStorage.server'
import path from 'path'
import { sendEmail } from '@/lib/mailer'
import {
    wrapEmailTemplate,
    emailButton,
    emailDetailRow,
    emailDetailsTable,
    emailDivider,
    emailHeading,
    emailInfoBox,
    emailParagraph,
} from '@/lib/emailTemplate'


export const PROJECT_EMAIL_TRIGGER_TYPES = {
    PROJECT_CREATED: 'project_created',
    TASK_CREATED: 'task_created',
    PROJECT_STATUS_CHANGED: 'project_status_changed',
    TASK_STATUS_CHANGED: 'task_status_changed',
}

const EMAIL_RATE_LIMIT = {
    cooldownMinutes: 5,
    maxAutoRetries: 5,
    backoffMultiplier: 2,
}

const PROJECT_STATUS_LABELS = {
    planned: 'Planned',
    ongoing: 'In Progress',
    pending: 'Pending',
    on_hold: 'On Hold',
    overdue: 'Overdue',
    completed_pending_approval: 'Completed Pending Approval',
    completed: 'Completed',
    approved: 'Approved',
    rejected: 'Rejected',
    archived: 'Archived',
}

const TASK_STATUS_LABELS = {
    todo: 'To Do',
    'in-progress': 'In Progress',
    review: 'In Review',
    completed: 'Completed',
    'completed-pending-approval': 'Completed Pending Approval',
    rejected: 'Rejected',
    blocked: 'Blocked',
    archived: 'Archived',
}

const PRIORITY_LABELS = {
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    critical: 'Critical',
}

function calculateNextRetryTime(retryCount) {
    const baseDelayMinutes = EMAIL_RATE_LIMIT.cooldownMinutes
    const backoffMinutes = baseDelayMinutes * Math.pow(EMAIL_RATE_LIMIT.backoffMultiplier, retryCount - 1)
    const maxDelayMinutes = 60
    const delayMinutes = Math.min(backoffMinutes, maxDelayMinutes)

    return new Date(Date.now() + delayMinutes * 60 * 1000)
}

function isRateLimitError(errorMessage) {
    if (!errorMessage) return false

    const rateLimitPatterns = [
        'rate',
        'limit',
        '451',
        '452',
        '421',
        'too many',
        'throttl',
        'slow down',
        'try again later',
        'temporarily',
        'deferred',
    ]

    const lowerError = errorMessage.toLowerCase()
    return rateLimitPatterns.some(pattern => lowerError.includes(pattern))
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

function formatDate(value, timezone) {
    if (!value) return 'N/A'
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return 'N/A'

    return new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'UTC' : getTimezone(timezone),
    }).format(date)
}

function formatDateTime(value, timezone) {
    if (!value) return 'N/A'
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return 'N/A'

    return new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: getTimezone(timezone), timeZoneName: 'short',
    }).format(date)
}

function humanizeStatus(value, labels) {
    if (!value) return 'N/A'
    return labels[value] || value.replace(/[-_]/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase())
}

function humanizePriority(value) {
    if (!value) return 'N/A'
    return PRIORITY_LABELS[value] || value.replace(/\b\w/g, letter => letter.toUpperCase())
}

function buildPersonName(record) {
    if (!record) return 'N/A'
    if (record.name) return record.name

    const firstName = record.firstName || ''
    const lastName = record.lastName || ''
    const fullName = `${firstName} ${lastName}`.trim()

    if (fullName) return fullName
    if (record.email) return record.email
    return 'N/A'
}

function buildListLabel(items, fallback = 'N/A') {
    if (!Array.isArray(items) || items.length === 0) return fallback
    return items.join(', ')
}

function getBaseUrl() {
    return process.env.NEXT_PUBLIC_BASE_URL || 'https://app.talio.in'
}

function getProjectUrl(projectId, taskId = null) {
    const baseUrl = getBaseUrl()
    if (taskId) {
        return `${baseUrl}/dashboard/projects/${projectId}?task=${taskId}`
    }
    return `${baseUrl}/dashboard/projects/${projectId}`
}

function pickProjectCode(project) {
    return project.projectCode || project.code || project.projectId || project._id?.toString() || 'N/A'
}

function pickProjectClientName(project) {
    return project.clientName || project.client?.name || project.metadata?.clientName || project.metadata?.client?.name || null
}

function pickProjectBudget(project) {
    const budget = project.budget ?? project.metadata?.budget
    return budget === undefined || budget === null || budget === '' ? null : String(budget)
}

function normalizeAttachmentInput(attachments) {
    if (!Array.isArray(attachments)) return []

    return attachments
        .filter(Boolean)
        .map(item => {
            if (typeof item === 'string') {
                return {
                    name: path.basename(item),
                    url: item,
                }
            }

            return item
        })
}

function pickProjectAttachments(project) {
    return normalizeAttachmentInput(project.attachments || project.metadata?.attachments || [])
}

function pickTaskAttachments(task) {
    return normalizeAttachmentInput(task.attachments || task.metadata?.attachments || [])
}

function resolveAttachmentSource(attachment) {
    return attachment.filePath || attachment.path || attachment.url || attachment.href || attachment.source || attachment.location || null
}

function resolveAttachmentName(attachment, source) {
    return attachment.name || attachment.fileName || attachment.filename || attachment.originalName || (source ? path.basename(source.split('?')[0]) : 'attachment')
}

async function prepareMailAttachments(attachments) {
    const attachmentAudit = [], mailAttachments = []
    for (const attachment of attachments || []) {
        const source = resolveAttachmentSource(attachment), name = resolveAttachmentName(attachment, source)
        const supported = typeof source === 'string' && (/^\/api\/images\/[a-f0-9]{24}$/i.test(source) || source.startsWith('/api/files/tenants/'))
        attachmentAudit.push({ name, source, status: supported ? 'attached' : 'missing', reason: supported ? null : 'Attachment requires a tenant-scoped storage reference' })
        if (supported) mailAttachments.push({ filename: name, source })
    }
    return { mailAttachments, attachmentAudit }
}

async function loadMailAttachments(attachments, databaseName) {
    const output = []
    let totalBytes = 0
    for (const attachment of attachments || []) {
        const source = attachment.source || attachment.path
        let result
        const image = /^\/api\/images\/([a-f0-9]{24})$/i.exec(source || '')
        if (image) result = await (await getFirestoreMediaRepository(databaseName)).open('images', image[1], () => true)
        else if (typeof source === 'string' && source.startsWith('/api/files/')) {
            const pathname = source.slice('/api/files/'.length).split('/').map(decodeURIComponent).join('/')
            if (!pathname.startsWith(buildTenantRootPrefix(databaseName) + '/') || pathname.includes('..')) throw new Error('Attachment does not belong to this tenant')
            result = await getTenantBlob(pathname, { access: 'private' })
        } else throw new Error('Unsupported attachment storage reference')
        if (!result?.stream) throw new Error('Attachment bytes are unavailable')
        const reader = result.stream.getReader(), chunks = []
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            totalBytes += value.byteLength
            if (totalBytes > 25 * 1024 * 1024) { await reader.cancel(); throw new Error('Email attachments exceed 25 MB') }
            chunks.push(Buffer.from(value))
        }
        output.push({ filename: attachment.filename || attachment.name || 'attachment', content: Buffer.concat(chunks) })
    }
    return output
}

export const PROJECT_EMAIL_STORE_OPTIONS = { queryFields: {
    users: ['employeeId'], projectmembers: ['project', 'invitationStatus', 'role'],
    taskassignees: ['task', 'assignmentStatus'], tasks: ['project'],
    projectemailnotificationlogs: ['triggerKey', 'queued', 'scheduledFor'],
}, constraints: { projectemailnotificationlogs: [{ fields: ['triggerKey'] }] } }
async function emailStore(database) {
    if (!database?.databaseName) throw new Error('Native tenant database is required for project emails')
    return getFirestoreTenantDatabase(database.databaseName, PROJECT_EMAIL_STORE_OPTIONS)
}

function buildAttachmentNotice(attachmentAudit) {
    if (!Array.isArray(attachmentAudit) || attachmentAudit.length === 0) return ''

    const attachedCount = attachmentAudit.filter(item => item.status === 'attached').length
    const missingCount = attachmentAudit.filter(item => item.status === 'missing').length
    const parts = []

    if (attachedCount > 0) {
        parts.push(`${attachedCount} attachment${attachedCount === 1 ? '' : 's'} included`)
    }

    if (missingCount > 0) {
        parts.push(`${missingCount} unavailable and skipped`)
    }

    if (parts.length === 0) return ''
    return emailInfoBox(escapeHtml(parts.join('. ') + '.'), missingCount > 0 ? 'warning' : 'info')
}

function buildRows(details) {
    return details
        .filter(item => item.value !== undefined && item.value !== null && item.value !== '')
        .map(item => emailDetailRow(escapeHtml(item.label), escapeHtml(item.value)))
        .join('')
}

function buildFooter() {
    return `${emailDivider()}${emailParagraph('This is an automated notification from Talio HRMS. Please do not reply.', true)}`
}

function buildEmailShell({ title, preheader, intro, summaryRows, statusBox, attachmentNotice, actionLabel, actionUrl, footerExtra = '' }) {
    const content = `
    <div style="margin-bottom: 16px;">
      <p style="margin: 0 0 6px 0; color: #64748b; font-size: 12px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase;">Talio HRMS</p>
      ${emailHeading(escapeHtml(title))}
    </div>
    ${emailParagraph(intro)}
    ${statusBox || ''}
    ${emailDetailsTable(summaryRows)}
    ${attachmentNotice || ''}
    <div style="margin-top: 18px;">${emailButton(escapeHtml(actionLabel), actionUrl)}</div>
    ${footerExtra}
    ${buildFooter()}
  `

    return wrapEmailTemplate({
        title,
        preheader,
        content,
        accentColor: '#2563eb',
    })
}

async function getEmployeeProfiles(employeeIds, database) {
    const ids = [...new Set((employeeIds || []).filter(Boolean).map(String))], employees = [], users = []
    for (let offset = 0; offset < ids.length; offset += 30) {
        const batch = ids.slice(offset, offset + 30)
        employees.push(...await database.getMany('employees', batch))
        users.push(...await readReportPages(database, 'users', { filters: [{ field: 'employeeId', operator: 'in', value: batch }] }))
    }
    const byEmployee = new Map(users.map(user => [String(user.employeeId), user]))
    return new Map(employees.filter(Boolean).map(employee => {
        const user = byEmployee.get(String(employee._id))
        return [String(employee._id), { employeeId: String(employee._id), userId: user?._id || null, email: employee.email || user?.email || null, name: buildPersonName(employee), employeeCode: employee.employeeCode || null }]
    }))
}
async function getProjectMemberProfiles(projectId, database, roles = null) {
    const filters = [{ field: 'project', operator: '==', value: String(projectId) }, { field: 'invitationStatus', operator: 'in', value: ['invited', 'accepted'] }]
    if (roles?.length) filters.push({ field: 'role', operator: 'in', value: roles })
    const memberships = await readReportPages(database, 'projectmembers', { filters })
    const profiles = await getEmployeeProfiles(memberships.map(member => member.user), database)
    return memberships.map(member => ({ ...profiles.get(String(member.user)), role: member.role, invitationStatus: member.invitationStatus })).filter(profile => profile.email)
}
async function getTaskAssigneeProfiles(taskId, database) {
    const assignments = await readReportPages(database, 'taskassignees', { filters: [{ field: 'task', operator: '==', value: String(taskId) }, { field: 'assignmentStatus', operator: 'in', value: ['pending', 'accepted'] }] })
    const profiles = await getEmployeeProfiles(assignments.map(row => row.user), database)
    return assignments.map(row => ({ ...profiles.get(String(row.user)), assignmentStatus: row.assignmentStatus })).filter(profile => profile.email)
}

function dedupeRecipients(recipients) {
    const seen = new Set()
    return recipients.filter(recipient => {
        const key = recipient.employeeId || recipient.email?.toLowerCase()
        if (!key || seen.has(key)) return false
        seen.add(key)
        return true
    })
}

async function getProjectContext(projectId, database) {
    const project = await database.get('projects', String(projectId))
    if (!project) return null
    const join = (collection, value) => value ? database.get(collection, String(value._id || value)) : null
    const [projectHead, projectHeads, createdBy, department, projectManager, assignedTeams] = await Promise.all([
        join('employees', project.projectHead), Promise.all((project.projectHeads || []).map(id => join('employees', id))),
        join('employees', project.createdBy), join('departments', project.department), join('employees', project.projectManager),
        Promise.all((project.assignedTeams || []).map(id => join('teams', id))),
    ])
    const { timezone } = await companyClock(database, createdBy || projectHead || projectManager)
    return { ...project, timezone, projectHead, projectHeads: projectHeads.filter(Boolean), createdBy, department, projectManager, assignedTeams: assignedTeams.filter(Boolean) }
}
async function getTaskContext(taskId, database) {
    const task = await database.get('tasks', String(taskId))
    if (!task) return null
    return { ...task, createdBy: task.createdBy ? await database.get('employees', String(task.createdBy)) : null, assignedBy: task.assignedBy ? await database.get('employees', String(task.assignedBy)) : null }
}
async function getProjectTaskStats(projectId, database) {
    const tasks = (await readReportPages(database, 'tasks', { filters: [{ field: 'project', operator: '==', value: String(projectId) }] })).filter(task => task.status !== 'archived')
    return { total: tasks.length, completed: tasks.filter(task => task.status === 'completed').length, inProgress: tasks.filter(task => task.status === 'in-progress').length, overdue: tasks.filter(task => task.dueDate && new Date(task.dueDate) < new Date() && task.status !== 'completed').length }
}

function buildProjectHeads(project) {
    const heads = Array.isArray(project.projectHeads) && project.projectHeads.length > 0
        ? project.projectHeads
        : (project.projectHead ? [project.projectHead] : [])

    return [...new Set(heads.map(head => buildPersonName(head)).filter(Boolean))]
}

function buildProjectMemberNames(memberProfiles) {
    return memberProfiles
        .filter(member => member.role !== 'head')
        .map(member => member.name)
}

function buildTaskAssigneeNames(assignees) {
    return assignees.map(assignee => assignee.name)
}

function buildProjectCreatedPayload({ project, memberProfiles, attachmentAudit, mailAttachments }) {
    const headNames = buildProjectHeads(project)
    const memberNames = buildProjectMemberNames(memberProfiles)
    const projectCode = pickProjectCode(project)
    const clientName = pickProjectClientName(project)
    const budget = pickProjectBudget(project)
    const department = project.department?.name || project.departmentName || project.metadata?.departmentName || null
    const subject = `New Project Created - ${project.name}`
    const actionUrl = getProjectUrl(project._id)
    const summaryRows = buildRows([
        { label: 'Project Name', value: project.name },
        { label: 'Project Code / ID', value: projectCode },
        { label: 'Client Name', value: clientName },
        { label: 'Project Description', value: project.description || 'N/A' },
        { label: 'Start Date', value: formatDate(project.startDate, project.timezone) },
        { label: 'End Date / Deadline', value: formatDate(project.endDate, project.timezone) },
        { label: 'Priority', value: humanizePriority(project.priority) },
        { label: 'Status', value: humanizeStatus(project.status, PROJECT_STATUS_LABELS) },
        { label: 'Assigned Heads', value: buildListLabel(headNames) },
        { label: 'Assigned Members', value: buildListLabel(memberNames) },
        { label: 'Department', value: department },
        { label: 'Budget', value: budget },
        { label: 'Project Manager', value: project.projectManager ? buildPersonName(project.projectManager) : null },
        { label: 'Assigned Teams', value: Array.isArray(project.assignedTeams) && project.assignedTeams.length > 0 ? buildListLabel(project.assignedTeams.map(team => `${team.teamName}${team.teamCode ? ` (${team.teamCode})` : ''}`)) : null },
        { label: 'Created By', value: buildPersonName(project.createdBy) },
        { label: 'Created Date & Time', value: formatDateTime(project.createdAt, project.timezone) },
    ])

    const attachmentNotice = buildAttachmentNotice(attachmentAudit)
    const statusBox = emailInfoBox(`Current status: <strong>${escapeHtml(humanizeStatus(project.status, PROJECT_STATUS_LABELS))}</strong>`, 'info')
    const html = buildEmailShell({
        title: 'New Project Created',
        preheader: `A new project named ${project.name} has been created in Talio HRMS.`,
        intro: `A new project has been created and assigned to your project workspace. Review the summary below for the latest details.`,
        summaryRows,
        statusBox,
        attachmentNotice,
        actionLabel: 'View Project',
        actionUrl,
    })

    const text = [
        'Talio HRMS',
        '',
        'New Project Created',
        '',
        `Project Name: ${project.name}`,
        `Project Code / ID: ${projectCode}`,
        clientName ? `Client Name: ${clientName}` : null,
        `Project Description: ${project.description || 'N/A'}`,
        `Start Date: ${formatDate(project.startDate, project.timezone)}`,
        `End Date / Deadline: ${formatDate(project.endDate, project.timezone)}`,
        `Priority: ${humanizePriority(project.priority)}`,
        `Status: ${humanizeStatus(project.status, PROJECT_STATUS_LABELS)}`,
        `Assigned Heads: ${buildListLabel(headNames)}`,
        `Assigned Members: ${buildListLabel(memberNames)}`,
        department ? `Department: ${department}` : null,
        budget ? `Budget: ${budget}` : null,
        project.projectManager ? `Project Manager: ${buildPersonName(project.projectManager)}` : null,
        `Created By: ${buildPersonName(project.createdBy)}`,
        `Created Date & Time: ${formatDateTime(project.createdAt, project.timezone)}`,
        attachmentAudit.length > 0 ? `Attachments: ${attachmentAudit.filter(item => item.status === 'attached').length} attached, ${attachmentAudit.filter(item => item.status === 'missing').length} skipped` : null,
        '',
        `View Project: ${actionUrl}`,
        '',
        'This is an automated notification from Talio HRMS. Please do not reply.',
    ].filter(Boolean).join('\n')

    return { subject, html, text, actionUrl, mailAttachments, attachmentAudit }
}

function buildTaskCreatedPayload({ project, task, assignees, attachmentAudit, mailAttachments }) {
    const assigneeNames = buildTaskAssigneeNames(assignees)
    const subject = `New Task Created in ${project.name} - ${task.title}`
    const actionUrl = getProjectUrl(project._id, task._id)
    const summaryRows = buildRows([
        { label: 'Project Name', value: project.name },
        { label: 'Task Name', value: task.title },
        { label: 'Task Description', value: task.description || 'N/A' },
        { label: 'Assigned To', value: buildListLabel(assigneeNames) },
        { label: 'Priority', value: humanizePriority(task.priority) },
        { label: 'Due Date', value: formatDate(task.dueDate, project.timezone) },
        { label: 'Current Project Status', value: humanizeStatus(project.status, PROJECT_STATUS_LABELS) },
        { label: 'Current Task Status', value: humanizeStatus(task.status, TASK_STATUS_LABELS) },
        { label: 'Created By', value: buildPersonName(task.createdBy) },
        { label: 'Created Date & Time', value: formatDateTime(task.createdAt, project.timezone) },
    ])

    const attachmentNotice = buildAttachmentNotice(attachmentAudit)
    const statusBox = emailInfoBox(`Task status: <strong>${escapeHtml(humanizeStatus(task.status, TASK_STATUS_LABELS))}</strong>`, 'info')
    const html = buildEmailShell({
        title: 'New Task Created',
        preheader: `A new task named ${task.title} has been created in ${project.name}.`,
        intro: `A new task has been created under the project workspace. Review the task summary below.`,
        summaryRows,
        statusBox,
        attachmentNotice,
        actionLabel: 'View Task',
        actionUrl,
    })

    const text = [
        'Talio HRMS',
        '',
        'New Task Created',
        '',
        `Project Name: ${project.name}`,
        `Task Name: ${task.title}`,
        `Task Description: ${task.description || 'N/A'}`,
        `Assigned To: ${buildListLabel(assigneeNames)}`,
        `Priority: ${humanizePriority(task.priority)}`,
        `Due Date: ${formatDate(task.dueDate, project.timezone)}`,
        `Current Project Status: ${humanizeStatus(project.status, PROJECT_STATUS_LABELS)}`,
        `Current Task Status: ${humanizeStatus(task.status, TASK_STATUS_LABELS)}`,
        `Created By: ${buildPersonName(task.createdBy)}`,
        `Created Date & Time: ${formatDateTime(task.createdAt, project.timezone)}`,
        attachmentAudit.length > 0 ? `Attachments: ${attachmentAudit.filter(item => item.status === 'attached').length} attached, ${attachmentAudit.filter(item => item.status === 'missing').length} skipped` : null,
        '',
        `View Task: ${actionUrl}`,
        '',
        'This is an automated notification from Talio HRMS. Please do not reply.',
    ].filter(Boolean).join('\n')

    return { subject, html, text, actionUrl, mailAttachments, attachmentAudit }
}

function buildProjectStatusChangedPayload({ project, oldStatus, newStatus, taskStats, eventTimestamp }) {
    const subject = `Project Status Updated - ${project.name}`
    const actionUrl = getProjectUrl(project._id)
    const progressLabel = `${project.completionPercentage || 0}% complete`
    const summaryRows = buildRows([
        { label: 'Project Name', value: project.name },
        { label: 'Previous Status', value: humanizeStatus(oldStatus, PROJECT_STATUS_LABELS) },
        { label: 'New Status', value: humanizeStatus(newStatus, PROJECT_STATUS_LABELS) },
        { label: 'Updated By', value: buildPersonName(project.lastStatusUpdatedBy || project.updatedBy || project.createdBy) },
        { label: 'Updated Date & Time', value: formatDateTime(eventTimestamp, project.timezone) },
        { label: 'Project Summary', value: project.description || 'N/A' },
        { label: 'Progress Details', value: `${progressLabel}${taskStats ? ` | Tasks: ${taskStats.completed}/${taskStats.total} completed, ${taskStats.inProgress} in progress, ${taskStats.overdue} overdue` : ''}` },
    ])

    const statusBox = emailInfoBox(
        `Status changed from <strong>${escapeHtml(humanizeStatus(oldStatus, PROJECT_STATUS_LABELS))}</strong> to <strong>${escapeHtml(humanizeStatus(newStatus, PROJECT_STATUS_LABELS))}</strong>.`,
        newStatus === 'completed' || newStatus === 'approved' ? 'success' : 'info'
    )
    const html = buildEmailShell({
        title: 'Project Status Updated',
        preheader: `${project.name} moved from ${humanizeStatus(oldStatus, PROJECT_STATUS_LABELS)} to ${humanizeStatus(newStatus, PROJECT_STATUS_LABELS)}.`,
        intro: `A project status update has been recorded in Talio HRMS. Review the latest summary below.`,
        summaryRows,
        statusBox,
        attachmentNotice: '',
        actionLabel: 'Open Project',
        actionUrl,
    })

    const text = [
        'Talio HRMS',
        '',
        'Project Status Updated',
        '',
        `Project Name: ${project.name}`,
        `Previous Status: ${humanizeStatus(oldStatus, PROJECT_STATUS_LABELS)}`,
        `New Status: ${humanizeStatus(newStatus, PROJECT_STATUS_LABELS)}`,
        `Updated By: ${buildPersonName(project.lastStatusUpdatedBy || project.updatedBy || project.createdBy)}`,
        `Updated Date & Time: ${formatDateTime(eventTimestamp, project.timezone)}`,
        `Project Summary: ${project.description || 'N/A'}`,
        `Progress Details: ${progressLabel}${taskStats ? ` | Tasks: ${taskStats.completed}/${taskStats.total} completed, ${taskStats.inProgress} in progress, ${taskStats.overdue} overdue` : ''}`,
        '',
        `Open Project: ${actionUrl}`,
        '',
        'This is an automated notification from Talio HRMS. Please do not reply.',
    ].filter(Boolean).join('\n')

    return { subject, html, text, actionUrl, mailAttachments: [], attachmentAudit: [] }
}

function buildTaskStatusChangedPayload({ project, task, assignees, oldStatus, newStatus, updatedBy, eventTimestamp }) {
    const subject = `Task Status Updated - ${task.title}`
    const actionUrl = getProjectUrl(project._id, task._id)
    const assigneeNames = buildTaskAssigneeNames(assignees)
    const summaryRows = buildRows([
        { label: 'Project Name', value: project.name },
        { label: 'Task Name', value: task.title },
        { label: 'Assigned To', value: buildListLabel(assigneeNames) },
        { label: 'Old Status', value: humanizeStatus(oldStatus, TASK_STATUS_LABELS) },
        { label: 'New Status', value: humanizeStatus(newStatus, TASK_STATUS_LABELS) },
        { label: 'Updated By', value: buildPersonName(updatedBy) },
        { label: 'Updated Time', value: formatDateTime(eventTimestamp, project.timezone) },
        { label: 'Current Project Status', value: humanizeStatus(project.status, PROJECT_STATUS_LABELS) },
    ])

    const statusBox = emailInfoBox(
        `Task status changed from <strong>${escapeHtml(humanizeStatus(oldStatus, TASK_STATUS_LABELS))}</strong> to <strong>${escapeHtml(humanizeStatus(newStatus, TASK_STATUS_LABELS))}</strong>.`,
        newStatus === 'completed' ? 'success' : 'info'
    )
    const html = buildEmailShell({
        title: 'Task Status Updated',
        preheader: `${task.title} moved from ${humanizeStatus(oldStatus, TASK_STATUS_LABELS)} to ${humanizeStatus(newStatus, TASK_STATUS_LABELS)}.`,
        intro: `A task status update has been recorded in Talio HRMS. Review the latest update below.`,
        summaryRows,
        statusBox,
        attachmentNotice: '',
        actionLabel: 'Review Task',
        actionUrl,
    })

    const text = [
        'Talio HRMS',
        '',
        'Task Status Updated',
        '',
        `Project Name: ${project.name}`,
        `Task Name: ${task.title}`,
        `Assigned To: ${buildListLabel(assigneeNames)}`,
        `Old Status: ${humanizeStatus(oldStatus, TASK_STATUS_LABELS)}`,
        `New Status: ${humanizeStatus(newStatus, TASK_STATUS_LABELS)}`,
        `Updated By: ${buildPersonName(updatedBy)}`,
        `Updated Time: ${formatDateTime(eventTimestamp, project.timezone)}`,
        `Current Project Status: ${humanizeStatus(project.status, PROJECT_STATUS_LABELS)}`,
        '',
        `Review Task: ${actionUrl}`,
        '',
        'This is an automated notification from Talio HRMS. Please do not reply.',
    ].filter(Boolean).join('\n')

    return { subject, html, text, actionUrl, mailAttachments: [], attachmentAudit: [] }
}

async function queueNotificationLogs({
    triggerType,
    projectId,
    taskId = null,
    recipients,
    subject,
    text,
    html,
    mailAttachments,
    attachmentAudit,
    eventTimestamp,
    triggeredByEmployeeId = null,
    triggeredByUserId = null,
    payload = {},
    database,
}) {
    database = await emailStore(database)
    const unique = dedupeRecipients(recipients).filter(recipient => recipient.email)
    const eventToken = new Date(eventTimestamp || new Date()).toISOString()
    let queuedCount = 0
    for (const recipient of unique) {
        const triggerKey = [triggerType, projectId, taskId || 'none', eventToken, recipient.email.toLowerCase()].join(':')
        const id = createHash('sha256').update(triggerKey).digest('hex').slice(0, 24)
        const existing = await database.list('projectemailnotificationlogs', { filters: [{ field: 'triggerKey', operator: '==', value: triggerKey }], limit: 1 })
        if (existing.records.length) continue
        const now = new Date()
        try {
            await database.create('projectemailnotificationlogs', {
                _id: id, triggerType, triggerKey, project: String(projectId), task: taskId ? String(taskId) : null,
                recipientEmployee: recipient.employeeId || null, recipientUser: recipient.userId || null,
                recipientEmail: recipient.email.toLowerCase(), recipientName: recipient.name, subject,
                status: 'pending', queued: true, scheduledFor: now, retryCount: 0, autoRetryCount: 0,
                triggeredByEmployee: triggeredByEmployeeId, triggeredByUser: triggeredByUserId,
                payload: { subject, text, html, attachments: mailAttachments, ...payload }, attachments: attachmentAudit,
                createdAt: now, updatedAt: now,
            })
            queuedCount++
        } catch (error) { if (error.code !== 'ALREADY_EXISTS') throw error }
    }
    return { queuedCount, skippedCount: unique.length - queuedCount }
}

export async function processProjectEmailNotificationLog(logOrId, database) {
    if (process.env.TALIO_LOCAL_ACCEPTANCE === '1') return { success: false, skipped: true, queued: true, reason: 'External email delivery is disabled during local acceptance' }
    database = await emailStore(database)
    const id = String(logOrId?._id || logOrId), deliveryToken = randomBytes(12).toString('hex')
    let emailLog
    try {
        emailLog = await database.mutate('projectemailnotificationlogs', id, current => {
            if (current.status === 'sent') throw Object.assign(new Error('Already sent'), { code: 'ALREADY_SENT' })
            if (new Date(current.deliveryLeaseUntil || 0) > new Date()) throw Object.assign(new Error('Delivery is already in progress'), { code: 'DELIVERY_BUSY' })
            return { ...current, deliveryToken, deliveryLeaseUntil: new Date(Date.now() + 5 * 60000), queued: false, scheduledFor: null, updatedAt: new Date() }
        })
    } catch (error) {
        if (error.code === 'ALREADY_SENT') return { success: true, skipped: true }
        if (error.code === 'DELIVERY_BUSY') return { success: false, busy: true, error: error.message }
        throw error
    }
    if (!emailLog) return { success: false, error: 'Email log not found' }
    let sent = false, errorMessage = null, providerMessageId = null
    try {
        const payload = emailLog.payload || {}
        const attachments = await loadMailAttachments(payload.attachments, database.databaseName)
        const result = await sendEmail({ to: emailLog.recipientEmail, subject: emailLog.subject, text: payload.text, html: payload.html, attachments, queue: false })
        sent = true; providerMessageId = result?.messageId || null
    } catch (error) { errorMessage = error.message || 'Delivery failed' }
    const saved = await database.mutate('projectemailnotificationlogs', id, current => {
        if (current.deliveryToken !== deliveryToken) throw new Error('Delivery lease replaced; outcome requires review')
        const autoRetryCount = (current.autoRetryCount || 0) + (!sent && isRateLimitError(errorMessage) ? 1 : 0)
        const queued = !sent && isRateLimitError(errorMessage) && autoRetryCount < EMAIL_RATE_LIMIT.maxAutoRetries
        const scheduledFor = queued ? calculateNextRetryTime(autoRetryCount) : null
        return { ...current, status: sent ? 'sent' : queued ? 'pending' : 'failed', queued, scheduledFor, rateLimitedUntil: scheduledFor,
            autoRetryCount, retryCount: (current.retryCount || 0) + 1, lastRetryAt: new Date(), ...(sent ? { sentAt: new Date() } : {}),
            providerMessageId, errorMessage, deliveryToken: null, deliveryLeaseUntil: null, updatedAt: new Date() }
    })
    return { success: sent, emailLogId: id, error: errorMessage, ...(saved.queued ? { rateLimited: true, scheduledFor: saved.scheduledFor } : {}) }
}

export async function queueProjectCreatedEmailNotifications({
    projectId,
    triggeredByEmployeeId = null,
    triggeredByUserId = null,
    database,
}) {
    database = await emailStore(database)
    const [project, memberProfiles] = await Promise.all([
        getProjectContext(projectId, database),
        getProjectMemberProfiles(projectId, database),
    ])

    if (!project) return { queuedCount: 0, skippedCount: 0 }

    const { mailAttachments, attachmentAudit } = await prepareMailAttachments(pickProjectAttachments(project))
    const payload = buildProjectCreatedPayload({
        project,
        memberProfiles,
        attachmentAudit,
        mailAttachments,
    })

    return queueNotificationLogs({
        triggerType: PROJECT_EMAIL_TRIGGER_TYPES.PROJECT_CREATED,
        projectId: project._id,
        recipients: memberProfiles,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
        mailAttachments: payload.mailAttachments,
        attachmentAudit: payload.attachmentAudit,
        eventTimestamp: project.createdAt || new Date(),
        triggeredByEmployeeId,
        triggeredByUserId,
        payload: { actionUrl: payload.actionUrl },
        database,
    })
}

export async function queueTaskCreatedEmailNotifications({
    projectId,
    taskId,
    triggeredByEmployeeId = null,
    triggeredByUserId = null,
    database,
}) {
    database = await emailStore(database)
    const [project, task, projectMembers, assignees] = await Promise.all([
        getProjectContext(projectId, database),
        getTaskContext(taskId, database),
        getProjectMemberProfiles(projectId, database),
        getTaskAssigneeProfiles(taskId, database),
    ])

    if (!project || !task) return { queuedCount: 0, skippedCount: 0 }

    const { mailAttachments, attachmentAudit } = await prepareMailAttachments(pickTaskAttachments(task))
    const payload = buildTaskCreatedPayload({
        project,
        task,
        assignees,
        attachmentAudit,
        mailAttachments,
    })

    return queueNotificationLogs({
        triggerType: PROJECT_EMAIL_TRIGGER_TYPES.TASK_CREATED,
        projectId: project._id,
        taskId: task._id,
        recipients: dedupeRecipients([...projectMembers, ...assignees]),
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
        mailAttachments: payload.mailAttachments,
        attachmentAudit: payload.attachmentAudit,
        eventTimestamp: task.createdAt || new Date(),
        triggeredByEmployeeId,
        triggeredByUserId,
        payload: { actionUrl: payload.actionUrl },
        database,
    })
}

export async function queueProjectStatusChangedEmailNotifications({
    projectId,
    oldStatus,
    newStatus,
    changedByEmployeeId = null,
    triggeredByUserId = null,
    eventTimestamp = new Date(),
    database,
}) {
    database = await emailStore(database)
    const [project, memberProfiles, taskStats, changedByProfiles] = await Promise.all([
        getProjectContext(projectId, database),
        getProjectMemberProfiles(projectId, database),
        getProjectTaskStats(projectId, database).catch(() => null),
        getEmployeeProfiles(changedByEmployeeId ? [changedByEmployeeId] : [], database),
    ])

    if (!project) return { queuedCount: 0, skippedCount: 0 }

    project.lastStatusUpdatedBy = changedByProfiles.get(changedByEmployeeId?.toString()) || null

    const payload = buildProjectStatusChangedPayload({
        project,
        oldStatus,
        newStatus,
        taskStats,
        eventTimestamp,
    })

    return queueNotificationLogs({
        triggerType: PROJECT_EMAIL_TRIGGER_TYPES.PROJECT_STATUS_CHANGED,
        projectId: project._id,
        recipients: memberProfiles,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
        mailAttachments: payload.mailAttachments,
        attachmentAudit: payload.attachmentAudit,
        eventTimestamp,
        triggeredByEmployeeId: changedByEmployeeId,
        triggeredByUserId,
        payload: { actionUrl: payload.actionUrl, oldStatus, newStatus },
        database,
    })
}

export async function queueTaskStatusChangedEmailNotifications({
    projectId,
    taskId,
    oldStatus,
    newStatus,
    changedByEmployeeId = null,
    triggeredByUserId = null,
    eventTimestamp = new Date(),
    includeProjectMembers = false,
    includeHeads = true,
    includeAssignees = true,
    includeTaskCreator = true,
    database,
}) {
    database = await emailStore(database)
    const [project, task, headProfiles, assignees, changedByProfiles, projectMembers] = await Promise.all([
        getProjectContext(projectId, database),
        getTaskContext(taskId, database),
        getProjectMemberProfiles(projectId, database, ['head']),
        getTaskAssigneeProfiles(taskId, database),
        getEmployeeProfiles(changedByEmployeeId ? [changedByEmployeeId] : [], database),
        includeProjectMembers ? getProjectMemberProfiles(projectId, database) : Promise.resolve([]),
    ])

    if (!project || !task) return { queuedCount: 0, skippedCount: 0 }

    const creatorMap = await getEmployeeProfiles(task.createdBy ? [task.createdBy._id || task.createdBy] : [], database)
    const taskCreator = creatorMap.get((task.createdBy?._id || task.createdBy || '').toString()) || null
    const changedBy = changedByProfiles.get(changedByEmployeeId?.toString()) || null

    const payload = buildTaskStatusChangedPayload({
        project,
        task,
        assignees,
        oldStatus,
        newStatus,
        updatedBy: changedBy,
        eventTimestamp,
    })

    const recipients = dedupeRecipients([
        ...(includeHeads ? headProfiles : []),
        ...(includeAssignees ? assignees : []),
        ...(includeTaskCreator && taskCreator ? [taskCreator] : []),
        ...(includeProjectMembers ? projectMembers : []),
    ])

    return queueNotificationLogs({
        triggerType: PROJECT_EMAIL_TRIGGER_TYPES.TASK_STATUS_CHANGED,
        projectId: project._id,
        taskId: task._id,
        recipients,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
        mailAttachments: payload.mailAttachments,
        attachmentAudit: payload.attachmentAudit,
        eventTimestamp,
        triggeredByEmployeeId: changedByEmployeeId,
        triggeredByUserId,
        payload: { actionUrl: payload.actionUrl, oldStatus, newStatus },
        database,
    })
}
