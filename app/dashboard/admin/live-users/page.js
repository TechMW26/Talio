'use client'
import { useCompanyTimezone } from '@/contexts/CompanyTimezoneContext'
import SectionPicker from '@/components/mobile/SectionPicker'
import CompactSection from '@/components/mobile/CompactSection'
import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { SummaryCard } from '@/components/ui/fernly'
import { Surface } from '@/components/ui/fernly'
import { Tabs, Tab } from '@/components/ui/fernly'


import { Heading1, NativeButton, NativeInput, NativeSelect, Heading3 } from '@/components/ui/fernly/native'
import { useState, useMemo, useEffect, useRef } from 'react'
import { Button, Skeleton } from '@/components/ui/fernly'
import { useSocket } from '@/contexts/SocketContext'
import toast from '@/utils/toast'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import useApiMutation from '@/hooks/useApiMutation'
import { DataErrorState } from '@/components/ui/ErrorBoundary'
import BackgroundRefreshIndicator from '@/components/ui/BackgroundRefreshIndicator'
import { hasActiveGroupSearch, isDepartmentGroupExpanded } from '@/lib/departmentGroupSearch'
import {
  HiOutlineComputerDesktop,
  HiOutlineDevicePhoneMobile,
  HiOutlineGlobeAlt,
  HiOutlineSignal,
  HiOutlineUserGroup,
  HiOutlineCheckCircle,
  HiOutlineClock,
  HiOutlineArrowPath,
  HiOutlineMagnifyingGlass,
  HiOutlineBuildingOffice2,
  HiOutlineChevronDown,
  HiOutlineChevronUp,
  HiOutlineExclamationCircle
} from 'react-icons/hi2'

const deviceIcons = { desktop: HiOutlineComputerDesktop, mobile: HiOutlineDevicePhoneMobile, web: HiOutlineGlobeAlt }
const localTime = (date, timeZone) => new Date(date).toLocaleTimeString([], { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit' })
const matchesDevice = (user, filter) => !filter || (filter === 'offline'
  ? !user.devices.length : user.devices.some(d => d.type === filter))

function OnlineDevices({ devices }) {
  const companyZone = useCompanyTimezone()
  if (!devices.length) return <p className="mt-1 text-xs text-gray-500">No recent signal</p>
  return (
    <ul aria-label="Online devices" className="mt-1.5 flex flex-wrap gap-1.5">
      {devices.map(({ type, label, lastSeen }, i) => {
        const Icon = deviceIcons[type] || HiOutlineSignal
        return (
          <li key={i} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-300">
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {label}
            <time dateTime={lastSeen} className="font-normal tabular-nums opacity-80" title="Last signal">
              <span className="sr-only">Last signal </span>{localTime(lastSeen, companyZone)}
            </time>
          </li>
        )
      })}
    </ul>
  )
}

export default function LiveUsersPage() {
  const companyZone = useCompanyTimezone()
  const { isConnected, onPresenceUpdate } = useSocket()
  const [activeTab, setActiveTab] = useState('activeNow')
  const [deviceFilter, setDeviceFilter] = useState('')
  const changeTab = tab => {
    if (tab === 'activeNow' && deviceFilter === 'offline') setDeviceFilter('')
    setActiveTab(tab)
  }
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedDepartment, setSelectedDepartment] = useState('')
  const [expandedDepartments, setExpandedDepartments] = useState({})
  const [selectedUsers, setSelectedUsers] = useState([])

  // SWR: event-driven live users data. Realtime presence events replace the
  // old 30-second polling loop that refetched the full employee population.
  const { data: result, error, isLoading, isValidating, mutate: refresh } = useAuthedSWR(
    '/api/admin/live-users',
    { refreshInterval: 0 }
  )
  // Heartbeat expiry does not emit a socket event. Only refresh the small
  // device snapshot while this page is visible, not the employee directory.
  const deviceRefreshMs = 30000
  const { data: snapshot, error: deviceError, mutate: refreshDevices } = useAuthedSWR(
    result?.data ? '/api/admin/live-users?devices=1' : null,
    { refreshInterval: deviceRefreshMs, revalidateOnFocus: true, revalidateOnMount: false, shouldRetryOnError: true, errorRetryCount: 2 }
  )
  const presenceRefreshTimerRef = useRef(null)

  useEffect(() => {
    if (!isConnected || !onPresenceUpdate) return undefined

    const unsubscribe = onPresenceUpdate(() => {
      if (presenceRefreshTimerRef.current) return
      presenceRefreshTimerRef.current = setTimeout(() => {
        presenceRefreshTimerRef.current = null
        refreshDevices()
      }, 1500)
    })

    return () => {
      unsubscribe?.()
      if (presenceRefreshTimerRef.current) clearTimeout(presenceRefreshTimerRef.current)
      presenceRefreshTimerRef.current = null
    }
  }, [isConnected, onPresenceUpdate, refreshDevices])

  // Derive data from SWR response
  const data = useMemo(() => {
    if (!result?.data && !result?.summary) return null
    const apiData = result.data || result
    const latest = snapshot?.timestamp > result.timestamp ? snapshot : null
    const online = new Map((latest?.data?.online || []).map(item => [item.userId, item]))
    const allUsers = (apiData.users?.all || []).map(user => {
      const match = online.get(user.userId)
      const devices = latest ? (match?.employeeId === user.employeeId ? match.devices : []) : (user.devices || [])
      return { ...user, devices, isActiveNow: devices.length > 0 }
    })
    const byId = new Map(allUsers.map(user => [user.userId, user]))
    const hydrate = rows => (rows || []).map(row => byId.get(row.userId)).filter(Boolean)
    const activeUsers = allUsers.filter(user => user.isActiveNow)
    return {
      summary: { ...apiData.summary, activeNow: activeUsers.length },
      checkedInToday: hydrate(apiData.users?.checkedInToday),
      loggedInToday: hydrate(apiData.users?.loggedInToday),
      activeUsers, allUsers,
      deviceCount: activeUsers.reduce((count, user) => count + user.devices.length, 0),
      asOf: latest?.timestamp || result.timestamp,
      byDepartment: (apiData.byDepartment || []).map(group => ({ ...group, users: hydrate(group.users) })),
      departments: apiData.departments || [],
    }
  }, [result, snapshot])

  const permissions = useMemo(() => {
    if (!result?.data && !result?.summary) return { canRefresh: false, viewScope: 'all', userRole: 'employee' }
    const apiData = result.data || result
    return apiData.permissions || { canRefresh: false, viewScope: 'all', userRole: 'employee' }
  }, [result])

  // Mutation: broadcast refresh
  const broadcastMutation = useApiMutation({
    method: 'POST',
    onSuccess: (data) => {
      toast.success(data?.message || 'Data sync request sent successfully')
      setSelectedUsers([])
    },
    onError: (msg) => toast.error(msg || 'Failed to send data sync request'),
  })

  const handleRefresh = () => {
    refresh()
    if (deviceError) refreshDevices()
  }

  const handleBroadcastRefresh = async (target, targetId = null) => {
    if (!permissions.canRefresh) {
      toast.error('You do not have permission to send data sync requests')
      return
    }

    const body = { target }

    if (target === 'department' && targetId) {
      body.departmentId = targetId
    } else if (target === 'user' && targetId) {
      body.userId = targetId
    } else if (target === 'selected' && selectedUsers.length > 0) {
      body.target = 'user'
      body.userIds = selectedUsers
    }

    broadcastMutation.execute('/api/admin/broadcast-refresh', body)
  }

  const toggleUserSelection = (userId) => {
    if (!permissions.canRefresh) return
    setSelectedUsers(prev =>
      prev.includes(userId)
        ? prev.filter(id => id !== userId)
        : [...prev, userId]
    )
  }

  const toggleDepartmentExpand = (deptId) => {
    if (hasActiveGroupSearch(searchQuery)) return
    setExpandedDepartments(prev => ({
      ...prev,
      [deptId]: !prev[deptId]
    }))
  }

  const getFilteredUsers = () => {
    if (!data) return []

    let users = []
    switch (activeTab) {
      case 'checkedIn':
        users = data.checkedInToday || []
        break
      case 'loggedIn':
        users = data.loggedInToday || []
        break
      case 'activeNow':
        users = data.activeUsers || []
        break
      case 'all':
        users = data.allUsers || []
        break
      default:
        users = []
    }

    if (searchQuery) {
      const query = searchQuery.toLowerCase()
      users = users.filter(user =>
        user.fullName?.toLowerCase().includes(query) ||
        user.email?.toLowerCase().includes(query) ||
        user.departmentName?.toLowerCase().includes(query)
      )
    }

    if (selectedDepartment) {
      users = users.filter(user => user.departmentId === selectedDepartment)
    }

    return users.filter(user => matchesDevice(user, deviceFilter))
  }

  const getDepartments = () => {
    if (!data?.byDepartment) return []
    return data.byDepartment
  }

  const filteredUsers = getFilteredUsers()
  const departments = getDepartments()
  const visibleDepartments = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase()
    if (!normalizedSearch && !deviceFilter) return departments

    return departments
      .map(department => {
        const departmentMatches = department.name?.toLowerCase().includes(normalizedSearch)
        const users = departmentMatches
          ? (department.users || [])
          : (department.users || []).filter(user => [
              user.fullName,
              user.email,
              user.employeeCode,
              user.designation,
              user.departmentName,
            ].some(value => value?.toLowerCase().includes(normalizedSearch)))
        return { ...department, users: users.filter(user => matchesDevice(user, deviceFilter)) }
      })
      .filter(department => department.users.length > 0)
  }, [departments, searchQuery, deviceFilter])

  // Stats for cards
  const stats = [
    {
      label: 'Clocked In Today',
      value: data?.summary?.checkedInToday || 0,
      icon: HiOutlineCheckCircle,
      color: 'green'
    },
    {
      label: 'Logged In Today',
      value: data?.summary?.loggedInToday || 0,
      icon: HiOutlineClock,
      color: 'blue'
    },
    {
      label: 'Active Now',
      value: data?.summary?.activeNow || 0,
      icon: HiOutlineSignal,
      color: 'amber'
    },
    {
      label: 'Total Employees',
      value: data?.summary?.totalUsers || 0,
      icon: HiOutlineUserGroup,
      color: 'purple'
    }
  ]

  const tabs = [
    { id: 'checkedIn', label: 'Clocked In', count: data?.summary?.checkedInToday || 0 },
    { id: 'loggedIn', label: 'Logged In', count: data?.summary?.loggedInToday || 0 },
    { id: 'activeNow', label: 'Active Now', count: data?.summary?.activeNow || 0 },
    { id: 'all', label: 'All Users', count: data?.summary?.totalUsers || 0 },
    { id: 'byDepartment', label: 'By Department', count: departments.length }
  ]

  if (isLoading) {
    return (
      <div className="page-container">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div>
            <Skeleton className="h-8 w-48 rounded-lg mb-2" />
            <Skeleton className="h-4 w-72 rounded-lg" />
          </div>
          <div className="flex items-center gap-3">
            <Skeleton className="h-9 w-28 rounded-full" />
            <Skeleton className="h-10 w-28 rounded-lg" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {[1, 2, 3, 4].map(i => (
            <Surface key={i} className="bg-white rounded-xl shadow-sm p-4 border border-gray-100">
              <div className="flex items-center gap-4">
                <Skeleton className="w-12 h-12 rounded-lg" />
                <div>
                  <Skeleton className="h-7 w-12 rounded-lg mb-1" />
                  <Skeleton className="h-4 w-24 rounded-lg" />
                </div>
              </div>
            </Surface>
          ))}
        </div>
        <Skeleton className="h-12 w-full rounded-xl mb-6" />
        <Surface className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
          {[1, 2, 3, 4, 5].map(i => (
            <div key={i} className="flex items-center justify-between p-4 border-b border-gray-100">
              <div className="flex items-center gap-3">
                <Skeleton className="h-10 w-10 rounded-full" />
                <div>
                  <Skeleton className="h-4 w-32 rounded-lg mb-1" />
                  <Skeleton className="h-3 w-48 rounded-lg" />
                </div>
              </div>
              <Skeleton className="h-6 w-20 rounded-full" />
            </div>
          ))}
        </Surface>
      </div>
    )
  }

  if (error || deviceError) {
    return (
      <div className="page-container">
        <DataErrorState error={error || deviceError} onRetry={handleRefresh} title="Unable to refresh live users" />
      </div>
    )
  }

  return (
    <div className="page-container">
      <BackgroundRefreshIndicator isValidating={isValidating} />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <Heading1 className="text-2xl font-bold text-gray-800">Live Users</Heading1>
          <p className="mt-1 text-sm text-gray-600">
            {data?.deviceCount || 0} {data?.deviceCount === 1 ? 'device' : 'devices'} online · Signals in the last 2 minutes
            {data?.asOf && ' · Updated ' + localTime(data.asOf, companyZone)}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {/* Connection Status */}
          <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm ${isConnected ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'
            }`}>
            <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-green-500 animate-pulse' : 'bg-amber-500'}`}></span>
            {isConnected ? 'Live' : 'Polling'}
          </div>
          {/* Refresh Button */}
          <NativeButton
            onClick={handleRefresh}
            disabled={isValidating}
            className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 rounded-lg text-gray-700 hover:bg-gray-50 transition-colors"
          >
            <HiOutlineArrowPath className={`h-5 w-5 ${isValidating ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </NativeButton>
          {/* Broadcast All Button - Admin Only */}
          {permissions.canRefresh && (
            <Button
              onPress={() => handleBroadcastRefresh('all')}
              isDisabled={broadcastMutation.isLoading}
              color="primary"
              startContent={<HiOutlineSignal className="h-5 w-5" />}
            >
              <span className="hidden sm:inline">Sync All Users</span>
            </Button>
          )}
        </div>
      </div>

      {/* Stats Cards */}
      <CompactSection tablet title="Activity totals">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {stats.map((stat, index) => {
          const Icon = stat.icon
          const colorClasses = {
            green: 'bg-green-100 text-green-600',
            blue: 'bg-blue-100 text-blue-600',
            amber: 'bg-amber-100 text-amber-600',
            purple: 'bg-purple-100 text-purple-600'
          }
          return (
            <SummaryCard key={index} label={<>{stat.label}</>} value={<>{stat.value}</>} />
          )
        })}
      </div>
      </CompactSection>

      {/* Filters Section */}
      <Surface data-dashboard-filters className="bg-white rounded-xl shadow-sm p-4 border border-gray-100 mb-6">
        <div data-phone-filters="" className="flex flex-col lg:flex-row lg:flex-wrap gap-4">
          {/* Search */}
          <div className="input-with-icon flex-1">
            <HiOutlineMagnifyingGlass className="input-icon w-5 h-5" />
            <NativeInput
              type="text"
              aria-label="Search by name, email or department"
              placeholder="Name, email or department"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="input input-search"
            />
          </div>
          <NativeSelect aria-label="Filter by device" value={deviceFilter} onChange={e => {
            setDeviceFilter(e.target.value)
            if (e.target.value === 'offline' && activeTab === 'activeNow') setActiveTab('all')
          }} className="rounded-lg border border-gray-200 bg-white px-4 py-2">
            <option value="">All devices</option>
            <option value="desktop">Desktop app</option>
            <option value="mobile">Mobile</option>
            <option value="web">Web browser</option>
            <option value="offline">No recent signal</option>
          </NativeSelect>
          {/* Department Filter */}
          {activeTab !== 'byDepartment' && (
            <NativeSelect
              aria-label="Filter by department"
              value={selectedDepartment}
              onChange={(e) => setSelectedDepartment(e.target.value)}
              className="px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white"
            >
              <option value="">All Departments</option>
              {departments.map(dept => (
                <option key={dept.id} value={dept.id}>
                  {dept.name} ({dept.users?.length || 0})
                </option>
              ))}
            </NativeSelect>
          )}
          {/* Selected Users Actions - Admin Only */}
          {permissions.canRefresh && selectedUsers.length > 0 && (
            <Button
              onPress={() => handleBroadcastRefresh('selected')}
              isDisabled={broadcastMutation.isLoading}
              color="primary"
              startContent={<HiOutlineSignal className="h-5 w-5" />}
            >
              Refresh Selected ({selectedUsers.length})
            </Button>
          )}
        </div>
      </Surface>

      {/* Tabs */}
      <Surface className="bg-white rounded-xl shadow-sm border border-gray-100 mb-6 overflow-hidden">
        <SectionPicker label="Live user views" options={tabs} value={activeTab} onChange={changeTab}>
          <Tabs aria-label="Live user views" selectedKey={activeTab} onSelectionChange={changeTab} className="w-full p-2">{tabs.map(tab => <Tab key={tab.id} title={<span className="flex items-center gap-2">{tab.label}<span className="text-xs">{tab.count}</span></span>} />)}</Tabs>
        </SectionPicker>
      </Surface>

      {/* Content */}
      {activeTab === 'byDepartment' ? (
        /* By Department View */
        <div className="space-y-3 pb-3">
          {visibleDepartments.length === 0 ? (
            <Surface className="bg-white rounded-xl shadow-sm p-8 border border-gray-100 text-center">
              <HiOutlineBuildingOffice2 className="h-12 w-12 text-gray-400 mx-auto mb-4" />
              <Heading3 className="text-lg font-medium text-gray-800 mb-2">
                {hasActiveGroupSearch(searchQuery) ? 'No matching employees' : 'No Departments Found'}
              </Heading3>
              <p className="text-gray-600">
                {hasActiveGroupSearch(searchQuery) ? 'Try another name, email, role, or department.' : 'No department data available.'}
              </p>
            </Surface>
          ) : (
            visibleDepartments.map(dept => {
              const isExpanded = isDepartmentGroupExpanded({
                searchQuery,
                expandedDepartments,
                departmentId: dept.id,
              })
              return (
                <Surface key={dept.id} className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                {/* Department Header */}
                <div
                  onClick={() => toggleDepartmentExpand(dept.id)}
                  className="flex items-center justify-between min-h-11 gap-3 cursor-pointer hover:bg-gray-50 transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <div>
                      <Heading3 className="font-medium text-gray-800">{dept.name}</Heading3>
                      <p className="text-sm text-gray-600">{dept.users?.length || 0} users</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {permissions.canRefresh && (
                      <NativeButton
                        onClick={(e) => {
                          e.stopPropagation()
                          handleBroadcastRefresh('department', dept.id)
                        }}
                        disabled={broadcastMutation.isLoading}
                        className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                      >
                        Refresh Dept
                      </NativeButton>
                    )}
                    {isExpanded ? (
                      <HiOutlineChevronUp className="h-5 w-5 text-gray-400" />
                    ) : (
                      <HiOutlineChevronDown className="h-5 w-5 text-gray-400" />
                    )}
                  </div>
                </div>
                {/* Department Users */}
                {isExpanded && (
                  <div className="mt-3 border-t border-gray-100">
                    {dept.users?.length === 0 ? (
                      <div className="p-4 text-center text-gray-600">No users in this department</div>
                    ) : (
                      <div data-record-list="" className="divide-y divide-gray-100">
                        {dept.users?.map(user => (
                          <div key={user.id} data-selected={selectedUsers.includes(user.userId)} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 hover:bg-gray-50">
                            <div className="flex min-w-0 items-center gap-3">
                              {permissions.canRefresh && (
                                <NativeInput
                                  type="checkbox"
                                  checked={selectedUsers.includes(user.userId)}
                                  onChange={() => toggleUserSelection(user.userId)}
                                  className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                />
                              )}
                              <div className="shrink-0 h-10 w-10 rounded-full bg-gray-200 flex items-center justify-center overflow-hidden">
                                <ProfileAvatar person={user} />
                              </div>
                              <div className="min-w-0 break-words">
                                <p className="font-medium text-gray-800">{user.fullName}</p>
                                <p className="text-sm text-gray-600">{user.email}</p>
                                <OnlineDevices devices={user.devices} />
                              </div>
                            </div>
                            <div className="flex items-center gap-3">
                              <div className="flex items-center gap-2">
                                {user.isCheckedIn && !user.checkOutTime && (
                                  <span className="px-2 py-1 text-xs bg-green-100 text-green-700 rounded-full">Clocked In</span>
                                )}
                              </div>
                              {permissions.canRefresh && (
                                <NativeButton
                                  onClick={() => handleBroadcastRefresh('user', user.userId)}
                                  disabled={broadcastMutation.isLoading}
                                  className="p-2 text-gray-600 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                  title="Refresh this user"
                                >
                                  <HiOutlineArrowPath className="h-5 w-5" />
                                </NativeButton>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                </Surface>
              )
            })
          )}
        </div>
      ) : (
        /* User List View */
        <Surface className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          {filteredUsers.length === 0 ? (
            <div className="p-8 text-center">
              <HiOutlineUserGroup className="h-12 w-12 text-gray-400 mx-auto mb-4" />
              <Heading3 className="text-lg font-medium text-gray-800 mb-2">No Users Found</Heading3>
              <p className="text-gray-600">
                {searchQuery || selectedDepartment || deviceFilter
                  ? 'Try adjusting your filters.'
                  : 'No users match the current criteria.'}
              </p>
            </div>
          ) : (
            <div data-record-list="" className="divide-y divide-gray-100">
              {filteredUsers.map(user => (
                <div key={user.id} data-selected={selectedUsers.includes(user.userId)} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 hover:bg-gray-50 transition-colors">
                  <div className="flex min-w-0 items-center gap-3">
                    {permissions.canRefresh && (
                      <NativeInput
                        type="checkbox"
                        checked={selectedUsers.includes(user.userId)}
                        onChange={() => toggleUserSelection(user.userId)}
                        className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                    )}
                    <div className="shrink-0 h-10 w-10 rounded-full bg-gray-200 flex items-center justify-center overflow-hidden">
                      <ProfileAvatar person={user} />
                    </div>
                    <div className="min-w-0 break-words">
                      <p className="font-medium text-gray-800">{user.fullName}</p>
                      <p className="text-sm text-gray-600">{user.email}</p>
                      <OnlineDevices devices={user.devices} />
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="hidden md:block">
                      <p className="text-sm text-gray-600">{user.departmentName || 'No Department'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {user.isCheckedIn && !user.checkOutTime && (
                        <span className="px-2 py-1 text-xs bg-green-100 text-green-700 rounded-full">Clocked In</span>
                      )}
                    </div>
                    {permissions.canRefresh && (
                      <NativeButton
                        onClick={() => handleBroadcastRefresh('user', user.userId)}
                        disabled={broadcastMutation.isLoading}
                        className="p-2 text-gray-600 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                        title="Refresh this user"
                      >
                        <HiOutlineArrowPath className="h-5 w-5" />
                      </NativeButton>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Surface>
      )}
    </div>
  )
}
