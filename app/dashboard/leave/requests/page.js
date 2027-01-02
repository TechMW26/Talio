'use client'
import CompactSection from '@/components/mobile/CompactSection'
import useDashboardViewport from '@/hooks/useDashboardViewport'
import { PhoneLeaveCard, PhoneRequestTotals } from '@/components/leave/PhoneLeave'
import { NativeTable } from '@/components/ui/fernly'
import { SummaryCard } from '@/components/ui/fernly'
import { Tabs, Tab } from '@/components/ui/fernly'


import { Heading1, Heading3, NativeButton, Heading2 } from '@/components/ui/fernly/native'
import { useState, useMemo } from 'react'
import { Modal as Modal } from '@/components/ui/fernly'
import { Card, CardBody, CardHeader, Button, Chip, Skeleton, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/fernly'
import toast from '@/utils/toast'
import { FaCalendarAlt, FaClock, FaCheck, FaTimes, FaEye, FaFilter } from 'react-icons/fa'
import { getCurrentUser, getEmployeeId } from '@/utils/userHelper'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { DataErrorState } from '@/components/ui/ErrorBoundary'
import BackgroundRefreshIndicator from '@/components/ui/BackgroundRefreshIndicator'
import { canEmployeeCancelLeave } from '@/lib/leaveCancel'

export default function LeaveRequestsPage() {
  const phone = useDashboardViewport() === 'phone'
  const [filter, setFilter] = useState('all')
  const [selectedLeave, setSelectedLeave] = useState(null)
  const [showModal, setShowModal] = useState(false)

  const { user, employeeId } = useMemo(() => {
    const parsedUser = getCurrentUser()
    return { user: parsedUser, employeeId: parsedUser ? getEmployeeId(parsedUser) : null }
  }, [])

  // --- SWR data fetching ---
  const { data: leavesRes, error, isLoading, isValidating, mutate: refreshLeaves } = useAuthedSWR(
    employeeId ? `/api/leave?employeeId=${employeeId}` : null
  )
  const leaves = leavesRes?.data || []

  // Cancel own leave (pending, or approved and not started yet)
  const [cancelTarget, setCancelTarget] = useState(null)
  const [cancelling, setCancelling] = useState(false)
  const confirmCancel = async () => {
    if (!cancelTarget?._id) return
    setCancelling(true)
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(`/api/leave/${cancelTarget._id}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${token}` } })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.success === false) throw new Error(data.message || 'Failed to cancel leave request')
      toast.success('Leave request cancelled')
      setCancelTarget(null)
      setShowModal(false)
      setSelectedLeave(null)
      await refreshLeaves()
    } catch (err) {
      toast.error(err.message || 'Failed to cancel leave request')
    } finally {
      setCancelling(false)
    }
  }

  const getStatusColor = (status) => {
    switch (status) {
      case 'approved': return 'success'
      case 'rejected': return 'danger'
      case 'pending': return 'warning'
      case 'cancelled': return 'default'
      default: return 'default'
    }
  }

  const filteredLeaves = leaves.filter(leave => {
    if (filter === 'all') return true
    return leave.status === filter
  })

  const formatDate = (date) => {
    return new Date(date).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    })
  }

  const calculateDuration = (startDate, endDate) => {
    const start = new Date(startDate)
    const end = new Date(endDate)
    const diffTime = Math.abs(end - start)
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1
    return diffDays
  }

  if (error) {
    return (
      <div className="p-6">
        <DataErrorState message="Failed to load leave requests" onRetry={() => refreshLeaves()} />
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="p-6 pb-24 md:pb-6 space-y-6">
        <Skeleton className="h-10 w-1/3 rounded-lg" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24 rounded-lg" />)}
        </div>
        <Skeleton className="h-64 rounded-lg" />
      </div>
    )
  }

  return (
    <div className="p-6 pb-24 md:pb-6">
      {/* Header */}
      <div className="flex justify-between items-center mb-6">
        <div>
          <Heading1 className="text-3xl font-bold text-default-800">My Leave Requests</Heading1>
          <BackgroundRefreshIndicator isValidating={isValidating && !isLoading} position="inline" />
        </div>
      </div>

      {phone ? <>
        <PhoneRequestTotals leaves={leaves} filter={filter} onFilter={setFilter} />
        {!filteredLeaves.length && <p role="status">No leave requests found</p>}
        {filteredLeaves.map(leave => <PhoneLeaveCard key={leave._id} leave={leave} formatDate={formatDate}
          duration={leave.numberOfDays ?? (leave.startDate && leave.endDate ? calculateDuration(leave.startDate, leave.endDate) : null)}
          onView={() => { setSelectedLeave(leave); setShowModal(true) }}
          onCancel={canEmployeeCancelLeave(leave) ? () => setCancelTarget(leave) : undefined} />)}
      </> : <>
      {/* Stats Cards */}
      <CompactSection tablet title="Request totals">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-6">
        {[
          { title: 'Total Requests', value: leaves.length, color: 'primary', icon: FaCalendarAlt },
          { title: 'Pending', value: leaves.filter(l => l.status === 'pending').length, color: 'warning', icon: FaClock },
          { title: 'Approved', value: leaves.filter(l => l.status === 'approved').length, color: 'success', icon: FaCheck },
          { title: 'Rejected', value: leaves.filter(l => l.status === 'rejected').length, color: 'danger', icon: FaTimes },
        ].map((stat, index) => (
          <SummaryCard key={index} shadow="sm" label={<>{stat.title}</>} value={<>{stat.value}</>} />
        ))}
      </div>
      </CompactSection>

      {/* Filter Tabs */}
      <Card data-dashboard-filters shadow="sm" className="mb-6">
        <CardBody className="p-0">
          <div className="border-b border-default-200">
            <Tabs aria-label="Leave request status" selectedKey={filter} onSelectionChange={setFilter} className="w-full p-2">{[{ key: 'all', label: 'All Requests', count: leaves.length }, { key: 'pending', label: 'Pending', count: leaves.filter(l => l.status === 'pending').length }, { key: 'approved', label: 'Approved', count: leaves.filter(l => l.status === 'approved').length }, { key: 'rejected', label: 'Rejected', count: leaves.filter(l => l.status === 'rejected').length }].map(tab => <Tab key={tab.key} title={tab.label + ' (' + tab.count + ')'} />)}</Tabs>
          </div>
        </CardBody>
      </Card>

      {/* Leave Requests List */}
      <Card shadow="sm">
        <CardBody className="p-0">
          {filteredLeaves.length === 0 ? (
            <div className="p-8 text-center text-default-500">
              <FaCalendarAlt className="w-12 h-12 mx-auto mb-4 text-default-300" />
              <p>No leave requests found</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <NativeTable data-compact-records="" className="min-w-full divide-y divide-default-200">
                <thead className="bg-default-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                      Leave Type
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                      Duration
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                      Dates
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                      Status
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                      Applied Date
                    </th>
<th data-sticky-actions="true" className="px-6 py-3 text-left text-xs font-medium text-default-500 uppercase tracking-wider">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-content1 divide-y divide-default-200">
                  {filteredLeaves.map((leave) => (
                    <tr key={leave._id} className="hover:bg-default-50">
                      <td data-field="Leave Type" className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm font-medium text-default-800">
                          {leave?.leaveType?.name || leave?.leaveTypeName || leave?.requestLabel || leave?.leaveTypeCode || 'Leave'}
                        </div>
                      </td>
                      <td data-field="Duration" className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm text-default-800">
                          {leave?.startDate && leave?.endDate ?
                            `${calculateDuration(leave.startDate, leave.endDate)} day${calculateDuration(leave.startDate, leave.endDate) > 1 ? 's' : ''}`
                            : 'N/A'
                          }
                        </div>
                      </td>
                      <td data-field="Dates" className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm text-default-800">
                          {leave?.startDate && leave?.endDate ?
                            `${formatDate(leave.startDate)} - ${formatDate(leave.endDate)}`
                            : 'N/A'
                          }
                        </div>
                      </td>
                      <td data-field="Status" className="px-6 py-4 whitespace-nowrap">
                        <Chip size="sm" variant="flat" color={getStatusColor(leave?.status || 'pending')}>
                          {leave?.status ? leave.status.charAt(0).toUpperCase() + leave.status.slice(1) : 'Pending'}
                        </Chip>
                      </td>
                      <td data-field="Applied Date" className="px-6 py-4 whitespace-nowrap text-sm text-default-500">
                        {leave?.appliedDate ? formatDate(leave.appliedDate) : 'N/A'}
                      </td>
                      <td data-field="Actions" className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                        <Button
                          size="sm"
                          variant="light"
                          color="primary"
                          startContent={<FaEye className="w-4 h-4" />}
                          onPress={() => {
                            setSelectedLeave(leave)
                            setShowModal(true)
                          }}
                        >
                          View
                        </Button>
                        {canEmployeeCancelLeave(leave) && (
                          <Button size="sm" variant="light" color="danger" className="ml-1" onPress={() => setCancelTarget(leave)}>
                            Cancel
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </NativeTable>
            </div>
          )}
        </CardBody>
      </Card>
      </>}

      {/* Leave Details Modal */}
      <Modal isOpen={showModal && !!selectedLeave} onOpenChange={(open) => !open && setShowModal(false)} size="2xl">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader className="flex justify-between items-center">
                <Heading2 className="text-xl font-bold text-default-800">Leave Request Details</Heading2>
              </ModalHeader>
              <ModalBody>
                <div className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <label className="block text-sm font-medium text-default-500 mb-2">Leave Type</label>
                      <p className="text-default-800">{selectedLeave?.leaveType?.name || selectedLeave?.leaveTypeName || selectedLeave?.requestLabel || selectedLeave?.leaveTypeCode || 'Leave'}</p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-default-500 mb-2">Status</label>
                      <Chip variant="flat" color={getStatusColor(selectedLeave?.status || 'pending')}>
                        {selectedLeave?.status ? selectedLeave.status.charAt(0).toUpperCase() + selectedLeave.status.slice(1) : 'Pending'}
                      </Chip>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-default-500 mb-2">Start Date</label>
                      <p className="text-default-800">{selectedLeave?.startDate ? formatDate(selectedLeave.startDate) : 'N/A'}</p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-default-500 mb-2">End Date</label>
                      <p className="text-default-800">{selectedLeave?.endDate ? formatDate(selectedLeave.endDate) : 'N/A'}</p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-default-500 mb-2">Duration</label>
                      <p className="text-default-800">{selectedLeave?.startDate && selectedLeave?.endDate ? calculateDuration(selectedLeave.startDate, selectedLeave.endDate) : 0} day(s)</p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-default-500 mb-2">Applied Date</label>
                      <p className="text-default-800">{selectedLeave?.appliedDate ? formatDate(selectedLeave.appliedDate) : 'N/A'}</p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-default-500 mb-2">Reason</label>
                    <p className="text-default-800 bg-default-50 p-3 rounded-lg">{selectedLeave?.reason || 'No reason provided'}</p>
                  </div>

                  {selectedLeave?.status === 'approved' && selectedLeave?.approvedBy && (
                    <div>
                      <label className="block text-sm font-medium text-default-500 mb-2">Approved By</label>
                      <p className="text-default-800">{selectedLeave.approvedBy?.firstName} {selectedLeave.approvedBy?.lastName}</p>
                      {selectedLeave?.approvedDate && (
                        <p className="text-sm text-default-500">on {formatDate(selectedLeave.approvedDate)}</p>
                      )}
                    </div>
                  )}

                  {selectedLeave?.status === 'rejected' && selectedLeave?.rejectionReason && (
                    <div>
                      <label className="block text-sm font-medium text-default-500 mb-2">Rejection Reason</label>
                      <p className="text-danger bg-danger-50 p-3 rounded-lg">{selectedLeave.rejectionReason}</p>
                    </div>
                  )}
                </div>
              </ModalBody>
              <ModalFooter>
                {canEmployeeCancelLeave(selectedLeave) && (
                  <Button color="danger" variant="flat" onPress={() => setCancelTarget(selectedLeave)}>
                    Cancel Leave
                  </Button>
                )}
                <Button variant="flat" onPress={onClose}>
                  Close
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
      {/* Cancel Leave Confirmation */}
      <Modal isOpen={Boolean(cancelTarget)} onOpenChange={(open) => { if (!open && !cancelling) setCancelTarget(null) }} size="sm">
        <ModalContent>
          {(onClose) => (
            <>
              <ModalHeader className="flex flex-col gap-1">
                <Heading2 className="text-lg font-bold text-default-800">Cancel this leave?</Heading2>
              </ModalHeader>
              <ModalBody>
                <p className="text-sm text-default-600">
                  {cancelTarget?.leaveType?.name || cancelTarget?.leaveTypeName || cancelTarget?.requestLabel || 'Leave'}: {cancelTarget?.startDate ? formatDate(cancelTarget.startDate) : ''} to {cancelTarget?.endDate ? formatDate(cancelTarget.endDate) : ''}.
                  The days will go back to your leave balance.
                </p>
              </ModalBody>
              <ModalFooter>
                <Button variant="flat" onPress={onClose} isDisabled={cancelling}>Keep Leave</Button>
                <Button color="danger" onPress={confirmCancel} isLoading={cancelling}>Yes, Cancel</Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
    </div>
  )
}
