'use client'
import { useCompanyTimezone } from '@/contexts/CompanyTimezoneContext'
import RecordIdentity from '@/components/profile/RecordIdentity'
import { NativeTable } from '@/components/ui/fernly'
import { Surface } from '@/components/ui/fernly'


import { Heading1, NativeButton } from '@/components/ui/fernly/native'
import { useState } from 'react'
import { Skeleton } from '@/components/ui/fernly'
import { FaEye, FaEyeSlash, FaCopy } from 'react-icons/fa'
import toast from '@/utils/toast'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import { getRoleDisplayLabel } from '@/hooks/useRoles'
import { DataErrorState } from '@/components/ui/ErrorBoundary'
import BackgroundRefreshIndicator from '@/components/ui/BackgroundRefreshIndicator'

export default function UsersPage() {
  const companyZone = useCompanyTimezone()
  const [showPasswords, setShowPasswords] = useState({})

  // --- SWR data fetching ---
  const { data: usersRes, error, isLoading, isValidating, mutate: refreshUsers } = useAuthedSWR('/api/users')
  const users = usersRes?.data || []

  const togglePasswordVisibility = (userId) => {
    setShowPasswords(prev => ({
      ...prev,
      [userId]: !prev[userId]
    }))
  }

  const copyPassword = (password) => {
    navigator.clipboard.writeText(password)
    toast.success('Password copied to clipboard!')
  }

  if (isLoading) {
    return (
      <div className="p-6">
        <div className="mb-6">
          <Skeleton className="h-8 w-48 rounded-lg mb-2" />
          <Skeleton className="h-4 w-72 rounded-lg" />
        </div>
        <Surface className="bg-white rounded-lg shadow-md p-4 space-y-4">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="flex items-center gap-4 py-2">
              <Skeleton className="w-10 h-10 rounded-full" />
              <Skeleton className="h-4 w-1/5 rounded-lg" />
              <Skeleton className="h-4 w-1/4 rounded-lg" />
              <Skeleton className="h-4 w-20 rounded-lg" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
          ))}
        </Surface>
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-6">
        <DataErrorState message="Failed to load users" onRetry={() => refreshUsers()} />
      </div>
    )
  }

  return (
    <div className="p-6">
      {/* Header */}
      <div className="mb-6">
        <Heading1 className="text-3xl font-bold text-gray-800">Users Management</Heading1>
        <p className="text-gray-600 mt-1 flex items-center gap-2">
          View all users and their login credentials
          <BackgroundRefreshIndicator isValidating={isValidating && !isLoading} position="inline" />
        </p>
      </div>

      {/* Users Table */}
      <Surface className="bg-white rounded-lg shadow-md overflow-hidden">

        <div className="overflow-x-auto">
          <NativeTable data-compact-records="" className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Employee
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Email
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Password
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Role
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Status
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Face data
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Last login
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {users.map((user) => (
                <tr key={user._id} className="hover:bg-gray-50">
                  <td data-field="Employee" className="px-6 py-4 whitespace-nowrap">
                    <RecordIdentity person={user} detail={user.employeeId?.employeeCode || 'N/A'}>
                      {user.employeeId ? `${user.employeeId.firstName} ${user.employeeId.lastName}` : 'No Employee Data'}
                    </RecordIdentity>
                  </td>
                  <td data-field="Email" className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                    {user.email}
                  </td>
                  <td data-field="Password" className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center space-x-2">
                      <span className="text-sm font-mono bg-gray-100 px-2 py-1 rounded">
                        {showPasswords[user._id] ? user.password : '••••••••'}
                      </span>
                      <NativeButton
                        onClick={() => togglePasswordVisibility(user._id)}
                        className="text-gray-500 hover:text-gray-700"
                        title={showPasswords[user._id] ? 'Hide password' : 'Show password'}
                      >
                        {showPasswords[user._id] ? <FaEyeSlash /> : <FaEye />}
                      </NativeButton>
                      <NativeButton
                        onClick={() => copyPassword(user.password)}
                        className="text-blue-500 hover:text-blue-700"
                        title="Copy password"
                      >
                        <FaCopy />
                      </NativeButton>
                    </div>
                  </td>
                  <td data-field="Role" className="px-6 py-4 whitespace-nowrap">
                    <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${user.role === 'admin' ? 'bg-purple-100 text-purple-800' :
                      user.role === 'hr' ? 'bg-blue-100 text-blue-800' :
                        user.role === 'manager' ? 'bg-green-100 text-green-800' :
                          'bg-gray-100 text-gray-800'
                      }`}>
                      {getRoleDisplayLabel(user.role)}
                    </span>
                  </td>
                  <td data-field="Status" className="px-6 py-4 whitespace-nowrap">
                    <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${user.isActive ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                      }`}>
                      {user.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td data-field="Face data" className="px-6 py-4 whitespace-nowrap">
                    <span className={`inline-flex rounded-full px-2 py-1 text-xs font-semibold ${user.faceDataStatus === 'complete'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300'}`}>
                      {user.faceDataStatus === 'complete' ? 'Complete' : 'Incomplete'}
                    </span>
                  </td>
                  <td data-field="Last login" className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    {user.lastLogin ?
                      new Date(user.lastLogin).toLocaleDateString(undefined, { timeZone: companyZone }) :
                      'Never'
                    }
                  </td>
                </tr>
              ))}
            </tbody>
          </NativeTable>
        </div>
      </Surface>


    </div>
  )
}
