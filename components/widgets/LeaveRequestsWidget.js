'use client'

import widgetStyles from './WidgetDesign.module.css'

import { useRouter } from 'next/navigation'
import { FaCheck, FaTimes } from 'react-icons/fa'
import { Card, CardBody, Button, Chip, Avatar, ScrollShadow } from '@/components/ui/fernly'
import useAuthedSWR from '@/hooks/useAuthedSWR'

export default function LeaveRequestsWidget({
  leaveRequests: suppliedRequests,
  onApprove,
  onReject
}) {
  const router = useRouter()
  const { data, error, isValidating, mutate } = useAuthedSWR(
    suppliedRequests === undefined ? '/api/dashboard/leave-requests' : null
  )
  const remote = suppliedRequests === undefined
  const valid = Array.isArray(data?.data) && data.success !== false
  const leaveRequests = remote ? (valid && ![401, 403].includes(error?.status) ? data.data : []) : suppliedRequests ?? []
  const loading = remote && !valid && (isValidating || (!data && !error))
  const failed = remote && !loading && (error || !valid)

  const getStatusColor = (status) => {
    switch (status) {
      case 'pending': return 'warning'
      case 'approved': return 'success'
      case 'rejected': return 'danger'
      default: return 'default'
    }
  }

  return (
    <div className={`${widgetStyles.surface} ${widgetStyles.leaveRequests} flex-1 flex flex-col h-full`}>
      <div className="flex items-center justify-between mb-4">
        <h3 className={`${widgetStyles.title} text-base sm:text-lg font-bold text-default-900`}>Leave Requests</h3>
        <Button
          variant="light"
          color="primary"
          size="sm"
          onPress={() => router.push(data?.view === 'recent' && suppliedRequests === undefined
            ? '/dashboard/leave/approvals?status=all'
            : '/dashboard/leave/approvals')}
        >
          View All
        </Button>
      </div>

      {data?.view === 'recent' && suppliedRequests === undefined && leaveRequests.length > 0 && (
        <p className="text-xs text-default-500 mb-3">Recent requests · no pending approvals</p>
      )}

      <ScrollShadow data-widget-list="" className="space-y-2 flex-1 min-h-0 overflow-y-auto">
        {failed && (
          <div role="alert" className="flex items-center justify-between gap-3 text-sm text-default-500 py-3">
            <p>{leaveRequests.length ? 'Couldn’t refresh leave requests.' : 'Unable to load leave requests.'}</p>
            <Button size="sm" variant="flat" isDisabled={isValidating} onPress={() => mutate()}>Retry</Button>
          </div>
        )}
        {loading ? (
          <p role="status" className="text-sm text-default-500 py-6">Loading leave requests…</p>
        ) : leaveRequests.length === 0 && !failed ? (
          <div className="flex flex-col items-center justify-center text-center py-6 flex-1">
            <img
              src="/assets/Leave-Request.png"
              alt="No leave requests"
              className="w-24 h-24 object-contain mb-3"
            />
            <p className="text-sm text-default-500">No leave requests found</p>
          </div>
        ) : (
          leaveRequests.slice(0, 5).map((request) => (
            <Card data-widget-card="" key={request._id} className="border border-default-100">
              <CardBody className="p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <Avatar
                      name={`${request.employee?.firstName?.charAt(0) || ''}${request.employee?.lastName?.charAt(0) || ''}`}
                      size="sm"
                      className="bg-primary-100 text-primary-600"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-default-900 truncate">
                        {request.employee?.firstName} {request.employee?.lastName}
                      </p>
                      <p className="text-xs text-default-500">
                        {request.requestLabel || request.leaveType?.name || 'Leave'}
                        {request.numberOfDays != null && ` · ${request.numberOfDays} ${Number(request.numberOfDays) === 1 ? 'day' : 'days'}`}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                    <Chip size="sm" color={getStatusColor(request.status)} variant="flat">
                      {request.status}
                    </Chip>

                    {request.status === 'pending' && onApprove && onReject && (
                      <div className="flex gap-1">
                        <Button
                          isIconOnly
                          size="sm"
                          color="success"
                          variant="flat"
                          onPress={() => onApprove(request._id)}
                          aria-label="Approve"
                        >
                          <FaCheck className="w-3 h-3" />
                        </Button>
                        <Button
                          isIconOnly
                          size="sm"
                          color="danger"
                          variant="flat"
                          onPress={() => onReject(request._id)}
                          aria-label="Reject"
                        >
                          <FaTimes className="w-3 h-3" />
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </CardBody>
            </Card>
          ))
        )}
      </ScrollShadow>
    </div>
  )
}
