'use client'

import { NativeTable } from '@/components/ui/fernly'
import { useRouter } from 'next/navigation'

import { Heading1, Heading3, Heading2 } from '@/components/ui/fernly/native'
import { useState, useEffect, useMemo } from 'react'
import { Modal as Modal } from '@/components/ui/fernly'
import { Card, CardBody, CardHeader, Button, Chip, Skeleton, ModalContent, ModalHeader, ModalBody, ModalFooter, Input, Textarea, Select, SelectItem, Checkbox } from '@/components/ui/fernly'
import toast from '@/utils/toast'
import { useSocket, REALTIME_EVENTS } from '@/contexts/SocketContext'
import { FaPlus, FaCalendarAlt, FaCheckCircle, FaTimesCircle, FaClock } from 'react-icons/fa'
import { getCurrentUser, getEmployeeId } from '@/utils/userHelper'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { useAuthedSWRStatic } from '@/hooks/useAuthedSWR'
import useApiMutation from '@/hooks/useApiMutation'
import LoadingButton from '@/components/ui/LoadingButton'
import { DataErrorState } from '@/components/ui/ErrorBoundary'
import BackgroundRefreshIndicator from '@/components/ui/BackgroundRefreshIndicator'
import { normalizeLeaveBalances } from '@/lib/leaveData'
import useDashboardViewport from '@/hooks/useDashboardViewport'
import { PhoneLeaveBalances, PhoneLeaveCard } from '@/components/leave/PhoneLeave'
import phoneStyles from '@/components/leave/PhoneLeave.module.css'
import { canEmployeeCancelLeave } from '@/lib/leaveCancel'

// Skeleton for leave page
function LeaveSkeleton() {
  return (
    <div className="page-container pb-24 md:pb-6">
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <div>
            <Skeleton className="h-8 w-48 rounded-lg mb-2" />
            <Skeleton className="h-4 w-64 rounded-lg" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-10 w-28 rounded-lg" />
            <Skeleton className="h-10 w-28 rounded-lg" />
          </div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Card key={i} shadow="sm">
              <CardBody className="p-4">
                <Skeleton className="h-3 w-20 rounded mb-3" />
                <Skeleton className="h-8 w-12 rounded mb-2" />
                <Skeleton className="h-3 w-28 rounded" />
              </CardBody>
            </Card>
          ))}
        </div>
        <Card shadow="sm">
          <CardBody className="p-4">
            <Skeleton className="h-6 w-40 rounded-lg mb-4" />
            {[...Array(5)].map((_, i) => (
              <div key={i} className="flex gap-4 py-3 border-b border-default-100">
                <Skeleton className="h-4 flex-1 rounded" />
                <Skeleton className="h-4 w-24 rounded" />
                <Skeleton className="h-4 w-24 rounded" />
                <Skeleton className="h-4 w-16 rounded" />
                <Skeleton className="h-6 w-20 rounded-full" />
              </div>
            ))}
          </CardBody>
        </Card>
      </div>
    </div>
  )
}

export default function LeavePage() {
  const phone = useDashboardViewport() === 'phone'
  const router = useRouter()
  const [showModal, setShowModal] = useState(false)
  const [formData, setFormData] = useState({
    leaveType: '',
    startDate: '',
    endDate: '',
    reason: '',
    isHalfDay: false,
  })

  // Get user info
  const user = useMemo(() => getCurrentUser(), [])
  const employeeId = useMemo(() => user ? getEmployeeId(user) : null, [user])

  // --- SWR Data Fetching ---
  const { data: leavesRes, error: leavesError, isLoading: leavesLoading, isValidating: leavesValidating, mutate: refreshLeaves } = useAuthedSWR(
    employeeId ? `/api/leave?employeeId=${employeeId}` : null
  )
  const leaves = leavesRes?.data || []

  const { data: balanceRes, error: balanceError, isLoading: balanceLoading, mutate: refreshBalance } = useAuthedSWR(
    employeeId ? `/api/leave/balance?employeeId=${employeeId}&summary=1` : null
  )
  const leaveBalance = useMemo(
    () => normalizeLeaveBalances(balanceRes?.data || []),
    [balanceRes]
  )

  const { data: typesRes } = useAuthedSWRStatic('/api/leave/types')
  const leaveTypes = typesRes?.data || []

  const isLoading = leavesLoading || balanceLoading

  // --- Mutation ---
  const submitMutation = useApiMutation({
    invalidateKeys: [
      employeeId ? `/api/leave?employeeId=${employeeId}` : null,
      /^\/api\/leave\/balance/,
    ].filter(Boolean),
    onSuccess: () => {
      toast.success('Leave request submitted successfully')
      setShowModal(false)
      setFormData({ leaveType: '', startDate: '', endDate: '', reason: '', isHalfDay: false })
    },
    onError: (msg) => toast.error(msg || 'Failed to submit leave request'),
  })

  // Cancel own leave (pending, or approved and not started yet)
  const [cancelTarget, setCancelTarget] = useState(null)
  const cancelMutation = useApiMutation({
    method: 'DELETE',
    invalidateKeys: [
      employeeId ? `/api/leave?employeeId=${employeeId}` : null,
      /^\/api\/leave\/balance/,
    ].filter(Boolean),
    onSuccess: () => {
      toast.success('Leave request cancelled')
      setCancelTarget(null)
    },
    onError: (msg) => toast.error(msg || 'Failed to cancel leave request'),
  })
  const confirmCancel = async () => {
    if (!cancelTarget?._id) return
    await cancelMutation.execute(`/api/leave/${cancelTarget._id}`)
  }

  // Real-time updates
  const { socket, isConnected, onLeaveStatusUpdate, onLeaveRequest, subscribe } = useSocket()

  useEffect(() => {
    if (!socket || !isConnected || !employeeId) return

    const handleLeaveUpdate = () => {
      refreshLeaves()
      refreshBalance()
    }

    const unsub1 = onLeaveStatusUpdate?.(handleLeaveUpdate)
    const unsub2 = onLeaveRequest?.(handleLeaveUpdate)
    const unsub3 = subscribe?.(REALTIME_EVENTS.LEAVE_CANCELLED, handleLeaveUpdate)

    return () => {
      unsub1?.()
      unsub2?.()
      unsub3?.()
    }
  }, [socket, isConnected, employeeId, refreshLeaves, refreshBalance])

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target
    setFormData({
      ...formData,
      [name]: type === 'checkbox' ? checked : value,
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!user) return

    await submitMutation.execute('/api/leave', {
      ...formData,
      employee: employeeId,
    })
  }

  const formatDate = (dateString) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  }

  // Loading state
  if (isLoading) {
    return <LeaveSkeleton />
  }

  // Error state
  if (leavesError || balanceError) {
    return (
      <div className="page-container pb-24 md:pb-6">
        <DataErrorState
          title="Failed to load leave data"
          message={leavesError?.message || balanceError?.message}
          onRetry={() => { refreshLeaves(); refreshBalance() }}
        />
      </div>
    )
  }

  return (
    <div className="page-container pb-24 md:pb-6">
      {/* Header */}
      <div className="mb-4 sm:mb-6">
        <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-5 md:gap-3">
          <div>
            <div className="flex items-center gap-3">
              <Heading1 className="text-2xl sm:text-3xl font-bold text-default-800">Leave Management</Heading1>
              <BackgroundRefreshIndicator isValidating={leavesValidating} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2 sm:gap-3">
            <Button
              color="primary"
              onPress={() => router.push('/dashboard/leave/apply')}
              startContent={<FaPlus />}
              className="flex-1 md:flex-none font-semibold shadow-md phone-primary max-md:min-h-12"
            >
              Apply Leave
            </Button>
            <Button
              variant="flat"
              onPress={() => router.push('/dashboard/leave/requests')}
              startContent={<FaCalendarAlt />}
              className="flex-1 md:flex-none max-md:min-h-12 max-md:bg-[var(--phone-control)]"
            >
              My Requests
            </Button>
          </div>
        </div>
      </div>

      {phone ? <>
        <PhoneLeaveBalances balances={leaveBalance} />
        <section className={phoneStyles.requests}>
          <h2>My Leave Requests</h2>
          {!leaves.length && <p>No leave requests found</p>}
          {leaves.map(leave => <PhoneLeaveCard key={leave._id} leave={leave} formatDate={formatDate}
            onCancel={canEmployeeCancelLeave(leave) ? () => setCancelTarget(leave) : undefined} />)}
        </section>
      </> : <>
      {/* Leave Balance Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-4 sm:mb-6">
        {leaveBalance.map((balance) => (
          <Card key={balance._id} shadow="sm">
            <CardBody className="p-3 sm:p-4">
              <div className="flex items-center justify-between mb-2">
                <Heading3 className="text-xs sm:text-sm font-medium text-default-600 break-words">
                  {balance.leaveType?.name || 'Leave'}
                </Heading3>
              </div>
              <div className="text-2xl sm:text-3xl font-bold text-default-800 mb-1">
                {balance.available} <span className="text-xs font-normal text-default-500">available</span>
              </div>
              <p className="text-xs text-default-500">
                {balance.used} of {balance.total} used
              </p>
              {balance.pending > 0 && <p className="text-xs text-warning-600">{balance.pending} pending</p>}
            </CardBody>
          </Card>
        ))}
        {leaveBalance.length === 0 && (
          <Card shadow="sm" className="col-span-full">
            <CardBody className="p-4 text-sm text-default-500">No leave balance allocated</CardBody>
          </Card>
        )}
      </div>

      {/* Leave Requests */}
      <Card shadow="sm">
        <CardHeader className="border-b border-default-200 px-3 sm:px-4 py-3">
          <Heading2 className="text-lg sm:text-xl font-semibold text-default-800">My Leave Requests</Heading2>
        </CardHeader>
        <CardBody className="p-0">

          {/* Mobile Card View */}
          <div className="block lg:hidden">
            {leaves.length === 0 ? (
              <div className="p-6 text-center text-default-500">
                No leave requests found
              </div>
            ) : (
              <div className="divide-y divide-default-200">
                {leaves.map((leave) => (
                  <div key={leave._id} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                      <div>
                        <Heading3 className="font-semibold text-default-800">{leave.leaveType?.name || leave.leaveTypeName || leave.leaveTypeCode || leave.requestLabel || 'Leave'}</Heading3>
                        <p className="text-sm text-default-600">{leave.numberOfDays} {leave.isHalfDay ? '(Half Day)' : 'days'}</p>
                      </div>
                      <Chip
                        size="sm"
                        variant="flat"
                        color={leave.status === 'approved' ? 'success' : leave.status === 'rejected' ? 'danger' : 'warning'}
                        startContent={leave.status === 'approved' ? <FaCheckCircle className="text-xs" /> : leave.status === 'rejected' ? <FaTimesCircle className="text-xs" /> : <FaClock className="text-xs" />}
                      >
                        <span className="capitalize">{leave.status}</span>
                      </Chip>
                    </div>
                    <div className="space-y-1 text-sm">
                      <div className="flex justify-between">
                        <span className="text-default-500">Start:</span>
                        <span className="text-default-800">{formatDate(leave.startDate)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-default-500">End:</span>
                        <span className="text-default-800">{formatDate(leave.endDate)}</span>
                      </div>
                      <div className="mt-2">
                        <span className="text-default-500">Reason:</span>
                        <p className="text-default-800 mt-1">{leave.reason}</p>
                      </div>
                    </div>
                    {canEmployeeCancelLeave(leave) && (
                      <Button size="sm" color="danger" variant="flat" className="mt-3 w-full" onPress={() => setCancelTarget(leave)}>
                        Cancel Leave
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Desktop Table View */}
          <div className="hidden lg:block overflow-x-auto">
            <NativeTable data-compact-records="" className="w-full">
              <thead className="bg-default-50 border-b border-default-200">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                    Leave Type
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                    Start Date
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                    End Date
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                    Days
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                    Reason
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="bg-content1 divide-y divide-default-200">
                {leaves.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="px-4 py-4 text-center text-default-500">
                      No leave requests found
                    </td>
                  </tr>
                ) : (
                  leaves.map((leave) => (
                    <tr key={leave._id} className="hover:bg-default-50">
                      <td data-field="Leave Type" className="px-4 py-3 whitespace-nowrap text-sm text-default-800">
                        {leave.leaveType?.name || leave.leaveTypeName || leave.leaveTypeCode || leave.requestLabel || 'Leave'}
                      </td>
                      <td data-field="Start Date" className="px-4 py-3 whitespace-nowrap text-sm text-default-800">
                        {formatDate(leave.startDate)}
                      </td>
                      <td data-field="End Date" className="px-4 py-3 whitespace-nowrap text-sm text-default-800">
                        {formatDate(leave.endDate)}
                      </td>
                      <td data-field="Days" className="px-4 py-3 whitespace-nowrap text-sm text-default-800">
                        {leave.numberOfDays} {leave.isHalfDay ? '(Half Day)' : ''}
                      </td>
                      <td data-field="Reason" className="px-4 py-3 text-sm text-default-800 max-w-xs truncate">
                        {leave.reason}
                      </td>
                      <td data-field="Status" className="px-4 py-3 whitespace-nowrap">
                        <Chip
                          size="sm"
                          variant="flat"
                          color={leave.status === 'approved' ? 'success' : leave.status === 'rejected' ? 'danger' : 'warning'}
                          startContent={leave.status === 'approved' ? <FaCheckCircle className="text-xs" /> : leave.status === 'rejected' ? <FaTimesCircle className="text-xs" /> : <FaClock className="text-xs" />}
                        >
                          <span className="capitalize">{leave.status}</span>
                        </Chip>
                      </td>
                      <td data-field="Action" className="px-4 py-3 whitespace-nowrap">
                        {canEmployeeCancelLeave(leave) ? (
                          <Button size="sm" color="danger" variant="flat" onPress={() => setCancelTarget(leave)}>
                            Cancel
                          </Button>
                        ) : (
                          <span className="text-xs text-default-400">-</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </NativeTable>
          </div>
        </CardBody>
      </Card>
      </>}

      {/* Cancel Leave Confirmation */}
      <Modal isOpen={Boolean(cancelTarget)} onOpenChange={(open) => { if (!open) setCancelTarget(null) }} size="sm">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader className="flex flex-col gap-1">
                <Heading2 className="text-lg font-bold text-default-800">Cancel this leave?</Heading2>
              </ModalHeader>
              <ModalBody>
                <p className="text-sm text-default-600">
                  {cancelTarget?.leaveType?.name || cancelTarget?.leaveTypeName || 'Leave'}: {formatDate(cancelTarget?.startDate)} to {formatDate(cancelTarget?.endDate)} ({cancelTarget?.numberOfDays} {cancelTarget?.isHalfDay ? 'half day' : 'days'}).
                  The days will go back to your leave balance.
                </p>
              </ModalBody>
              <ModalFooter>
                <Button variant="flat" onPress={onClose} isDisabled={cancelMutation.isLoading}>Keep Leave</Button>
                <LoadingButton color="danger" onPress={confirmCancel} isLoading={cancelMutation.isLoading}>Yes, Cancel</LoadingButton>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>

      {/* Apply Leave Modal */}
      <Modal isOpen={showModal} onOpenChange={setShowModal} size="lg">
        <ModalContent>
          {(onClose) => (
            <form onSubmit={handleSubmit}>
              <ModalHeader className="flex flex-col gap-1">
                <Heading2 className="text-xl font-bold text-default-800">Apply for Leave</Heading2>
              </ModalHeader>
              <ModalBody>
                <div className="space-y-4">
                  <Select
                    label="Leave Type"
                    placeholder="Select Leave Type"
                    selectedKeys={formData.leaveType ? [formData.leaveType] : []}
                    onSelectionChange={(keys) => setFormData({ ...formData, leaveType: Array.from(keys)[0] })}
                    isRequired
                  >
                    {leaveTypes.map((type) => (
                      <SelectItem key={type._id}>
                        {type.name}
                      </SelectItem>
                    ))}
                  </Select>

                  <Input
                    type="date"
                    label="Start Date"
                    name="startDate"
                    value={formData.startDate}
                    onChange={handleChange}
                    isRequired
                  />

                  <Input
                    type="date"
                    label="End Date"
                    name="endDate"
                    value={formData.endDate}
                    onChange={handleChange}
                    isRequired
                  />

                  <Textarea
                    label="Reason"
                    name="reason"
                    value={formData.reason}
                    onChange={handleChange}
                    placeholder="Enter reason for leave"
                    minRows={3}
                    isRequired
                  />

                  <Checkbox
                    isSelected={formData.isHalfDay}
                    onValueChange={(checked) => setFormData({ ...formData, isHalfDay: checked })}
                  >
                    Half Day Leave
                  </Checkbox>
                </div>
              </ModalBody>
              <ModalFooter>
                <Button variant="flat" onPress={onClose} isDisabled={submitMutation.isLoading}>
                  Cancel
                </Button>
                <LoadingButton type="submit" color="primary" isLoading={submitMutation.isLoading} loadingText="Submitting...">
                  Submit
                </LoadingButton>
              </ModalFooter>
            </form>
          )}
        </ModalContent>
      </Modal>
    </div>
  )
}

