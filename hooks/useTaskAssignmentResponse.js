'use client'

import { useState } from 'react'
import useApiMutation from '@/hooks/useApiMutation'
import { getTaskApiBase } from '@/lib/taskApiRoutes'
import { playNotificationSound, NotificationSoundTypes } from '@/lib/notificationSounds'
import toast from '@/utils/toast'

export default function useTaskAssignmentResponse() {
  const [taskId, setTaskId] = useState(null)
  const { execute, isLoading } = useApiMutation({
    method: 'POST',
    invalidateKeys: [/^\/api\/projects\/(?:my-tasks|assigned-tasks|[^/]+\/tasks)(?:\?|$)/],
    onError: message => {
      playNotificationSound(NotificationSoundTypes.WARNING)
      toast.error(message || 'Could not respond to the assignment')
    },
  })

  async function respond(task, response) {
    if (isLoading) return false
    setTaskId(task._id)
    const result = await execute(`${getTaskApiBase(task)}/respond`, response)
    if (!result) return false
    playNotificationSound(response.action === 'accept' ? NotificationSoundTypes.SUCCESS : NotificationSoundTypes.UPDATE)
    toast.success(result.message)
    return true
  }

  return { respond, respondingTo: isLoading ? taskId : null }
}
