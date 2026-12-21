'use client'

import widgetStyles from './WidgetDesign.module.css'

import Link from 'next/link'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { Button, Card, CardBody, Chip, Skeleton, ScrollShadow } from '@/components/ui/fernly'
import { getTimezone } from '@/lib/timezone'

export default function TodayTasksWidget({ limit = 5, timeZone }) {
    const { data, error, isValidating, mutate } = useAuthedSWR(
        `/api/projects/my-tasks?view=due-today&timeZone=${encodeURIComponent(getTimezone(timeZone))}&limit=${limit}`,
        { keepPreviousData: false, revalidateOnFocus: true }
    )
    const valid = data?.success !== false && Array.isArray(data?.data)
    const loading = !valid && (isValidating || (data === undefined && !error))
    const tasks = valid && ![401, 403].includes(error?.status) ? data.data : []

    const getStatusColor = (status) => {
        switch (status) {
            case 'completed': return 'success'
            case 'in-progress':
            case 'in_progress': return 'primary'
            case 'assigned': return 'warning'
            case 'review': return 'secondary'
            default: return 'default'
        }
    }

    const getPriorityColor = (priority) => {
        switch (priority) {
            case 'critical':
            case 'urgent':
            case 'high': return 'danger'
            case 'medium': return 'warning'
            case 'low': return 'success'
            default: return 'default'
        }
    }

    if (loading) {
        return (
            <div role="status" aria-label="Loading today’s tasks" className={`${widgetStyles.surface} p-4 sm:p-6 flex-1 flex flex-col h-full`}>
                <Skeleton className="h-6 w-1/3 rounded-lg mb-4" />
                <div className="space-y-3">
                    {[1, 2, 3].map(i => (
                        <div key={i} className="flex items-center gap-3">
                            <div className="flex-1 space-y-2">
                                <Skeleton className="h-4 w-3/4 rounded-lg" />
                                <Skeleton className="h-3 w-1/2 rounded-lg" />
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        )
    }

    return (
        <div className={`${widgetStyles.surface} p-4 sm:p-6 flex-1 flex flex-col h-full`}>
            <div className="flex items-center justify-between mb-4">
                <h3 className={`${widgetStyles.title} text-base sm:text-lg font-bold text-default-900`}>Today&apos;s Tasks</h3>
                <Button
                    variant="light"
                    color="primary"
                    size="sm"
                    as="a"
                    aria-label="View all my tasks"
                    href="/dashboard/projects/my-tasks"
                >
                    View All
                </Button>
            </div>

            <ScrollShadow data-widget-list="" size={12} className="space-y-2 flex-1 min-h-0 overflow-y-auto">
                {(error || !valid) && <div role="status" className="text-sm">
                    Couldn’t load today’s tasks. <Button size="sm" onPress={() => mutate()} isDisabled={isValidating}>Retry</Button>
                </div>}
                {!error && valid && tasks.length === 0 ? (
                    <div className="flex flex-col items-center justify-center text-center py-6">
                        <img
                            src="/assets/Task.png"
                            alt="No tasks due today"
                            className="w-24 h-24 object-contain mb-3"
                        />
                        <p className="text-sm text-default-500">No tasks due today</p>
                    </div>
                ) : (
                    tasks.map((task, index) => (
                        <Card data-widget-card=""
                            key={task._id || index}
                            className="border border-default-100"
                        >
                            <CardBody className="p-3">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="min-w-0 flex-1">
                                        <Link href={`/dashboard/projects/my-tasks?task=${encodeURIComponent(task._id)}`}
                                            className="text-sm font-semibold text-default-900 break-words hover:underline">
                                            {task.taskNumber != null && `#${task.taskNumber} · `}{task.title}
                                        </Link>
                                        <div className="flex flex-wrap items-center gap-2 mt-1">
                                            {task.priority && (
                                                <Chip size="sm" color={getPriorityColor(task.priority)} variant="flat">
                                                    {task.priority}
                                                </Chip>
                                            )}
                                            <span className="text-xs text-default-500">
                                                {task.progress ?? (task.status === 'completed' ? 100 : 0)}% complete
                                            </span>
                                        </div>
                                    </div>
                                    <Chip size="sm" color={getStatusColor(task.status)} variant="flat" className="ml-2">
                                        {task.status?.replace(/[-_]/g, ' ')}
                                    </Chip>
                                </div>
                            </CardBody>
                        </Card>
                    ))
                )}
            </ScrollShadow>
        </div>
    )
}
