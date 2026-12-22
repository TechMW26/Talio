'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import toast from '@/utils/toast'
import { FaCheck, FaTimes } from 'react-icons/fa'
import widgetStyles from '../widgets/WidgetDesign.module.css'
import { NativeButton } from '@/components/ui/fernly/native'
import { Modal, Card, CardBody, Button, Chip, Skeleton, ScrollShadow, ModalContent, ModalHeader, ModalBody, ModalFooter, Textarea } from '@/components/ui/fernly'

const priorityColors = {
  low: 'default',
  medium: 'primary',
  high: 'warning',
  critical: 'danger'
}

const taskStatuses = {
  todo: ['To Do', 'default'],
  'in-progress': ['In Progress', 'primary'],
  review: ['In Review', 'secondary'],
  completed: ['Completed', 'success'],
}

function TaskMeta({ task, overdue }) {
  if (!task.project?.name && !task.dueDate) return null
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 mt-1 text-xs text-default-500">
      {task.project?.name && <span className="min-w-0 break-words">{task.project.name}</span>}
      {task.dueDate && (
        <span className={overdue ? 'text-danger-500' : ''}>
          {overdue ? 'Overdue' : 'Due'} {new Date(task.dueDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
        </span>
      )}
    </div>
  )
}

export default function ProjectTasksWidget({ limit = 5, showPendingAcceptance = true }) {
  const router = useRouter()
  const [tasks, setTasks] = useState([])
  const [pendingTasks, setPendingTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [respondingTo, setRespondingTo] = useState(null)
  const [showRejectModal, setShowRejectModal] = useState(false)
  const [selectedTask, setSelectedTask] = useState(null)
  const [rejectReason, setRejectReason] = useState('')

  useEffect(() => {
    fetchTodayTasks()
  }, [])

  const fetchTodayTasks = async () => {
    try {
      const token = localStorage.getItem('token')

      // Fetch today's tasks
      const response = await fetch(`/api/projects/my-tasks?period=today&limit=${limit}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      })

      const data = await response.json()
      if (data.success) {
        const allTasks = (data.data || []).filter(t => t && t._id)
        setPendingTasks(allTasks.filter(t => t.assignmentStatus === 'pending'))
        setTasks(allTasks.filter(t => t.assignmentStatus !== 'pending'))
      }
    } catch (error) {
      console.error('Fetch today project tasks error:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleRespondToAssignment = async (task, action, reason = '') => {
    try {
      setRespondingTo(task._id)
      const token = localStorage.getItem('token')
      const response = await fetch(`/api/projects/${task.project._id}/tasks/${task._id}/respond`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ action, reason: action === 'reject' ? reason : undefined })
      })

      const data = await response.json()
      if (data.success) {
        toast.success(data.message)
        fetchTodayTasks()
        setShowRejectModal(false)
        setRejectReason('')
        setSelectedTask(null)
      } else {
        toast.error(data.message)
      }
    } catch (error) {
      toast.error('Failed to respond to assignment')
    } finally {
      setRespondingTo(null)
    }
  }

  const openRejectModal = (task) => {
    setSelectedTask(task)
    setRejectReason('')
    setShowRejectModal(true)
  }

  const handleUpdateStatus = async (task, newStatus) => {
    try {
      setRespondingTo(task._id)
      const token = localStorage.getItem('token')
      const response = await fetch(`/api/projects/${task.project._id}/tasks/${task._id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ status: newStatus })
      })

      const data = await response.json()
      if (data.success) {
        toast.success('Task updated')
        fetchTodayTasks()
      } else {
        toast.error(data.message)
      }
    } catch (error) {
      toast.error('Failed to update task')
    } finally {
      setRespondingTo(null)
    }
  }

  const isOverdue = (task) => {
    return task.dueDate && new Date(task.dueDate) < new Date() && task.status !== 'completed'
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-5 w-1/3 rounded-lg mb-4" />
        <div className="space-y-2">
          {[1, 2, 3].map(i => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      </div>
    )
  }

  const allTasks = showPendingAcceptance ? [...pendingTasks, ...tasks] : tasks

  return (
    <div className="flex min-h-0 flex-1 flex-col h-full">
      <div className={`${widgetStyles.taskHeader} flex items-center justify-between mb-4`}>
        <div className="flex items-center gap-2">
          <h3 data-widget-heading="" className="text-base sm:text-lg font-bold text-default-900">Project Tasks</h3>
          {allTasks.length > 0 && (
            <Chip size="sm" color="primary" variant="flat">
              {allTasks.length}
            </Chip>
          )}
        </div>
        <NativeButton
          type="button"
          className={widgetStyles.actionButton}
          onClick={() => router.push('/dashboard/projects/my-tasks')}
        >
          View All
        </NativeButton>
      </div>

      {allTasks.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center py-4 text-default-500">
          <img
            src="/assets/Project.png"
            alt="No project tasks"
            className="w-28 h-28 object-contain mb-2"
          />
          <p className="text-sm">No project tasks due today</p>
        </div>
      ) : (
        <ScrollShadow data-widget-list="" className="space-y-2 flex-1 min-h-0 overflow-y-auto">
          {/* Pending Acceptance Tasks */}
          {showPendingAcceptance && pendingTasks.map(task => (
            <Card
              key={task._id}
              data-widget-card=""
              className="bg-warning-50 border border-warning-200"
            >
              <CardBody className="p-3">
                <div className="flex items-start justify-between">
                  <div className="flex-1 min-w-0">
                    <p className="mb-1 text-xs text-warning-700 font-medium">Pending Acceptance</p>
                    <h4 className="text-sm font-medium text-default-900 break-words">{task.title || 'Untitled Task'}</h4>
                    <TaskMeta task={task} overdue={isOverdue(task)} />
                  </div>
                  <div className="flex gap-1 ml-2">
                    <Button
                      isIconOnly
                      aria-label={`Reject assignment: ${task.title || 'Untitled Task'}`}
                      size="sm"
                      variant="light"
                      color="danger"
                      data-response="decline"
                      onPress={() => openRejectModal(task)}
                      isDisabled={respondingTo === task._id}
                    >
                      <FaTimes className="w-3 h-3" />
                    </Button>
                    <Button
                      isIconOnly
                      aria-label={`Accept assignment: ${task.title || 'Untitled Task'}`}
                      size="sm"
                      variant="light"
                      color="success"
                      data-response="accept"
                      onPress={() => handleRespondToAssignment(task, 'accept')}
                      isDisabled={respondingTo === task._id}
                    >
                      <FaCheck className="w-3 h-3" />
                    </Button>
                  </div>
                </div>
              </CardBody>
            </Card>
          ))}

          {/* Regular Tasks */}
          {tasks.map(task => {
            const [label, color] = Object.hasOwn(taskStatuses, task.status) ? taskStatuses[task.status] : [task.status, 'default']
            const taskOverdue = isOverdue(task)

            return (
              <Card
                key={task._id}
                data-widget-card=""
                className={taskOverdue ? 'bg-danger-50' : ''}
              >
                <CardBody className="p-3">
                  <div className={widgetStyles.taskRow}>
                    <h4 className="min-w-0 break-words text-sm font-medium text-default-900">{task.title || 'Untitled Task'}</h4>
                    {label && <Chip size="sm" variant="flat" color={color} className={widgetStyles.taskStatus}>{label}</Chip>}
                    <div className={`${widgetStyles.taskDetails} flex flex-wrap items-baseline gap-x-2`}>
                      {task.priority && (
                        <Chip size="sm" color={priorityColors[task.priority]} variant="flat" className="mt-1 capitalize">
                          {task.priority}
                        </Chip>
                      )}
                      <TaskMeta task={task} overdue={taskOverdue} />
                    </div>
                  </div>
                </CardBody>
              </Card>
            )
          })}
        </ScrollShadow>
      )}

      {/* Reject Task Modal */}
      <Modal isOpen={showRejectModal && selectedTask} onOpenChange={(open) => {
        if (!open) {
          setShowRejectModal(false)
          setRejectReason('')
          setSelectedTask(null)
        }
      }}>
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader>Reject Task Assignment</ModalHeader>
              <ModalBody>
                <p className="text-sm text-default-600 mb-4">
                  Please provide a reason for rejecting &quot;{selectedTask?.title}&quot;
                </p>
                <Textarea
                  value={rejectReason}
                  onValueChange={setRejectReason}
                  placeholder="Enter reason for rejection..."
                  minRows={3}
                />
              </ModalBody>
              <ModalFooter>
                <Button variant="light" onPress={onClose}>
                  Cancel
                </Button>
                <Button
                  color="danger"
                  data-response="decline"
                  onPress={() => handleRespondToAssignment(selectedTask, 'reject', rejectReason)}
                  isDisabled={respondingTo === selectedTask?._id}
                  isLoading={respondingTo === selectedTask?._id}
                >
                  Reject Task
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
    </div>
  )
}
