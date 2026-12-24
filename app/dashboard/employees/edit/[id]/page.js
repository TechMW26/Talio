'use client'
import FormSections from '@/components/mobile/FormSections'
import { DesktopRuleField } from '@/components/employees/DesktopClockControls'
import { Surface } from '@/components/ui/fernly'


import { Heading1, Heading2, NativeInput, NativeTextarea, NativeButton, Heading3 } from '@/components/ui/fernly/native'
import BackIcon from '@/components/ui/BackIcon'

import { useState, useEffect, useRef, useMemo } from 'react'
import { useParams, useRouter } from 'next/navigation'
import toast from '@/utils/toast'
import { FaSave, FaChevronDown, FaTimes, FaExclamationTriangle } from 'react-icons/fa'
import { Card, CardBody, Button, Skeleton, Select, SelectItem } from '@/components/ui/fernly'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import useApiMutation from '@/hooks/useApiMutation'
import LoadingButton from '@/components/ui/LoadingButton'
import useRoles from '@/hooks/useRoles'
import { recalcSalary } from '@/utils/salaryRecalc'
import { formatEmployeeAddress } from '@/lib/employeeAddress'

export default function EditEmployeePage() {
  const params = useParams()
  const router = useRouter()
  const [accessDenied, setAccessDenied] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [showDeptDropdown, setShowDeptDropdown] = useState(false)
  const deptDropdownRef = useRef(null)

  // --- SWR: Dropdown data ---
  const { data: deptRes } = useAuthedSWR(accessDenied ? null : '/api/departments')
  const departments = deptRes?.data || []

  const { data: desigRes } = useAuthedSWR(accessDenied ? null : '/api/designations')
  const designations = desigRes?.data || []

  const { data: compRes } = useAuthedSWR(accessDenied ? null : '/api/companies')
  const companies = compRes?.data || []

  const { data: assignRes } = useAuthedSWR(accessDenied ? null : '/api/employees?all=true&status=active&limit=500&sortBy=firstName&sortOrder=asc')
  const assignmentEmployees = assignRes?.data || []

  const { roles: availableRoles, loading: rolesLoading } = useRoles()

  // --- SWR: Employee data ---
  const { data: empRes, isLoading: loading } = useAuthedSWR(
    accessDenied ? null : `/api/employees/${params.id}`
  )

  // --- Submit mutation ---
  const submitMutation = useApiMutation({
    method: 'PUT',
    invalidateKeys: [`/api/employees/${params.id}`],
    onSuccess: (response) => {
      try {
        const storedUser = JSON.parse(localStorage.getItem('user') || 'null')
        const storedEmployeeId =
          storedUser?.employeeId?._id ||
          storedUser?.employeeId?.id ||
          storedUser?.employeeId ||
          null

        if (storedUser && storedEmployeeId && String(storedEmployeeId) === String(params.id)) {
          localStorage.setItem(
            'user',
            JSON.stringify({
              ...storedUser,
              role: response?.data?.userId?.role || formData.systemRole,
              roleId: response?.data?.userId?.roleId || storedUser.roleId || null,
              permissionsCache: null,
              cacheUpdatedAt: null,
            })
          )
        }
      } catch (error) {
        console.warn('[Edit Employee] Failed to sync local user role after update:', error)
      }

      toast.success('Employee updated successfully!')
      router.push('/dashboard/employees')
    },
    onError: (msg) => toast.error(msg || 'Failed to update employee'),
  })

  const presetDesignationTitles = [
    'Director', 'CEO', 'CTO', 'CMO', 'CFO', 'COO', 'CHRO', 'CIO', 'CISO',
    'Assistant Director', 'Senior Manager', 'Manager', 'Assistant Manager', 'Team Lead', 'Senior Executive', 'Executive'
  ]

  // Static levels list (1-9, top = Director).
  const levels = [
    { level: 1, levelName: 'Entry Level' },
    { level: 2, levelName: 'Mid Level' },
    { level: 3, levelName: 'Senior' },
    { level: 4, levelName: 'Team Lead' },
    { level: 5, levelName: 'Assistant Manager' },
    { level: 6, levelName: 'Manager' },
    { level: 7, levelName: 'C-Suite' },
    { level: 8, levelName: 'Assistant Director' },
    { level: 9, levelName: 'Director' },
  ]

  const allDesignationOptions = useMemo(() => {
    const existingTitles = new Set((designations || []).map((d) => (d.title || '').trim().toLowerCase()))
    const presets = presetDesignationTitles
      .filter((t) => !existingTitles.has(t.toLowerCase()))
      .map((title) => ({ _id: `preset:${title}`, title, _preset: true }))
    return [...(designations || []), ...presets]
  }, [designations])

  const managerCandidates = useMemo(
    () => (assignmentEmployees || []).filter((e) => String(e._id) !== String(params.id)).filter((e) => Number(e.designationLevel || e.designation?.level || 0) >= 5),
    [assignmentEmployees, params.id]
  )
  const teamLeadCandidates = useMemo(
    () => (assignmentEmployees || []).filter((e) => String(e._id) !== String(params.id)).filter((e) => Number(e.designationLevel || e.designation?.level || 0) >= 4),
    [assignmentEmployees, params.id]
  )
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    dateOfBirth: '',
    gender: '',
    address: '',
    departments: [],
    department: '',
    company: '',
    designation: '',
    designationLevel: '',
    designationLevelName: '',
    designationTitle: '',
    assignedManager: '',
    assignedTeamLead: '',
    reportsTo: '',
    dateOfJoining: '',
    employmentType: '',
    workLocation: '',
    status: 'active',
    // Salary fields
    salary: {
      ctc: '',
      grossSalary: '',
      basic: '',
      hra: '',
      conveyance: '',
      medical: '',
      special: '',
      allowances: '',
      deductions: '',
      currency: 'INR',
    },
    // System Role (User account role)
    systemRole: 'employee',
    // Statutory fields
    statutory: {
      pfEnrolled: false,
      esiEnrolled: false,
      pfNumber: '',
      esiNumber: '',
      uanNumber: '',
      panNumber: '',
    },
    // Corporate Health Insurance
    healthInsurance: {
      enrolled: false,
      policyNumber: '',
      provider: '',
    },
  })

  // "Reports To" choices follow the strict hierarchy (see add page for details).
  const reportsToCandidates = useMemo(() => {
    const lvl = Number(formData.designationLevel || 0)
    let allowed
    if (lvl === 8) allowed = new Set([9])
    else if (lvl === 7) allowed = new Set([8, 9])
    else allowed = new Set([7, 8, 9])
    return (assignmentEmployees || [])
      .filter((e) => String(e._id) !== String(params.id))
      .filter((e) => {
        const lv = Number(e.designationLevel || e.designation?.level || 0)
        return allowed.has(lv)
      })
  }, [assignmentEmployees, params.id, formData.designationLevel])

  useEffect(() => {
    // Check access control
    const userData = localStorage.getItem('user')
    if (userData) {
      const parsedUser = JSON.parse(userData)
      setIsAdmin(parsedUser.role === 'admin')
      const allowedRoles = ['admin', 'hr']
      if (!allowedRoles.includes(parsedUser.role)) {
        setAccessDenied(true)
        return
      }
    }
  }, [params.id])

  // Populate form when employee data loads
  useEffect(() => {
    if (!empRes?.data) return
    const emp = empRes.data

    // Get departments as array of IDs (ensure string format for comparison)
    const deptIds = emp.departments?.map(d => {
      if (typeof d === 'object' && d !== null) {
        return d._id?.toString() || d.toString()
      }
      return d?.toString() || d
    }).filter(Boolean) || []

    const primaryDept = emp.department?._id?.toString() || emp.department?.toString() || (deptIds.length > 0 ? deptIds[0] : '')

    setFormData({
      firstName: emp.firstName || '',
      lastName: emp.lastName || '',
      email: emp.email || '',
      phone: emp.phone || '',
      dateOfBirth: emp.dateOfBirth ? new Date(emp.dateOfBirth).toISOString().split('T')[0] : '',
      gender: emp.gender || '',
      address: formatEmployeeAddress(emp.address),
      departments: deptIds.length > 0 ? deptIds : (primaryDept ? [primaryDept] : []),
      department: primaryDept,
      company: emp.company?._id?.toString() || emp.company?.toString() || '',
      designation: emp.designation?._id?.toString() || emp.designation?.toString() || '',
      designationLevel: emp.designationLevel || emp.designation?.level || 1,
      designationLevelName: emp.designationLevelName || emp.designation?.levelName || '',
      designationTitle: '',
      assignedManager: emp.assignedManager?._id?.toString() || emp.assignedManager?.toString() || '',
      assignedTeamLead: emp.assignedTeamLead?._id?.toString() || emp.assignedTeamLead?.toString() || '',
      reportsTo: emp.reportsTo?._id?.toString() || emp.reportsTo?.toString() || '',
      dateOfJoining: emp.dateOfJoining ? new Date(emp.dateOfJoining).toISOString().split('T')[0] : '',
      employmentType: emp.employmentType || '',
      workLocation: emp.workLocation || '',
      status: emp.status || 'active',
      // System Role from linked user account
      systemRole: emp.userId?.role || 'employee',
      // Salary fields
      salary: {
        ctc: emp.salary?.ctc || '',
        grossSalary: emp.salary?.grossSalary || '',
        basic: emp.salary?.basic || '',
        hra: emp.salary?.hra || '',
        conveyance: emp.salary?.conveyance || '',
        medical: emp.salary?.medical || '',
        special: emp.salary?.special || '',
        allowances: emp.salary?.allowances || '',
        deductions: emp.salary?.deductions || '',
        currency: emp.salary?.currency || 'INR',
      },
      // Statutory fields  
      statutory: {
        pfEnrolled: emp.statutory?.pfEnrolled || false,
        esiEnrolled: emp.statutory?.esiEnrolled || false,
        pfNumber: emp.statutory?.pfNumber || '',
        esiNumber: emp.statutory?.esiNumber || '',
        uanNumber: emp.statutory?.uanNumber || '',
        panNumber: emp.statutory?.panNumber || '',
      },
      // Corporate Health Insurance
      healthInsurance: {
        enrolled: emp.healthInsurance?.enrolled || false,
        policyNumber: emp.healthInsurance?.policyNumber || '',
        provider: emp.healthInsurance?.provider || '',
      },
    })
  }, [empRes])

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (deptDropdownRef.current && !deptDropdownRef.current.contains(event.target)) {
        setShowDeptDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const inferLevelFromTitle = (title = '') => {
    const t = title.toLowerCase().trim()
    if (!t) return 2
    if (/(intern|trainee|apprentice|\bjunior\b|\bjr\b)/.test(t)) return 1
    if (/(asst\.?|assistant)\s*director/.test(t)) return 8
    if (/\bdirector\b/.test(t)) return 9
    if (/(ceo|cto|cmo|cfo|coo|chro|cio|ciso|chief)/.test(t)) return 7
    if (/(senior\s*manager|sr\.?\s*manager|head|principal)/.test(t)) return 6
    if (/(asst\.?|assistant)\s*manager/.test(t)) return 5
    if (/(manager|architect)/.test(t)) return 6
    if (/(team\s*lead|tech\s*lead|\blead\b|supervisor)/.test(t)) return 4
    if (/(senior|sr\.?)/.test(t)) return 3
    return 2
  }

  const selectedLevel = Number(formData.designationLevel || 0)
  const allowManagerAssignment = selectedLevel > 0 && selectedLevel <= 6
  const allowTeamLeadAssignment = selectedLevel > 0 && selectedLevel <= 3
  const canAssignReportsTo = selectedLevel > 0 && selectedLevel <= 8

  const handleSubmit = async (e) => {
    e.preventDefault()
    // The system role is resolved against the employee's company, so both are required.
    if (!formData.company) {
      toast.error('Please select a company')
      return
    }
    if (!formData.systemRole) {
      toast.error('Please select a system role')
      return
    }
    const payload = { ...formData }

    if (String(payload.designation || '').startsWith('preset:')) {
      const title = String(payload.designation).replace('preset:', '')
      const inferred = inferLevelFromTitle(title)
      payload.designationTitle = title
      payload.designation = ''
      payload.designationLevel = payload.designationLevel || inferred
      payload.designationLevelName = payload.designationLevelName || (levels.find((l) => l.level === Number(payload.designationLevel))?.levelName || '')
    }

    if (!allowManagerAssignment) payload.assignedManager = ''
    if (!allowTeamLeadAssignment) payload.assignedTeamLead = ''
    if (!canAssignReportsTo) payload.reportsTo = ''

    await submitMutation.execute(`/api/employees/${params.id}`, payload)
  }

  // Access denied screen for non-admin/non-hr users
  if (accessDenied) {
    return (
      <div className="p-6">
        <div className="flex flex-col items-center justify-center min-h-[60vh]">
          <div className="bg-danger-50 rounded-full p-6 mb-6">
            <FaExclamationTriangle className="w-16 h-16 text-danger" />
          </div>
          <Heading1 className="text-2xl font-bold text-default-800 mb-2">Access Denied</Heading1>
          <p className="text-default-500 text-center max-w-md mb-6">
            You don&apos;t have permission to edit employees.
            This page is restricted to Admin and HR users only.
          </p>
          <Button
            color="primary"
            onPress={() => router.push('/dashboard')}
          >
            Go to Dashboard
          </Button>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="p-6">
        <Card shadow="sm">
          <CardBody className="p-8">
            <div className="space-y-6">
              <Skeleton className="w-1/3 h-8 rounded-lg" />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Skeleton className="h-12 rounded-lg" />
                <Skeleton className="h-12 rounded-lg" />
                <Skeleton className="h-12 rounded-lg" />
                <Skeleton className="h-12 rounded-lg" />
              </div>
              <Skeleton className="w-1/4 h-8 rounded-lg" />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Skeleton className="h-12 rounded-lg" />
                <Skeleton className="h-12 rounded-lg" />
              </div>
            </div>
          </CardBody>
        </Card>
      </div>
    )
  }

  return (
    <div data-mira-record={empRes?.data?._id} className="p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <Heading1 className="text-3xl font-bold text-default-800">Edit Employee</Heading1>
        </div>
        <Button
          variant="bordered"
          onPress={() => router.push('/dashboard/employees')}
          startContent={<BackIcon />}
        >
          Back
        </Button>
      </div>

      {/* Form */}
      <Card shadow="sm">
        <CardBody className="p-6">
          <form onSubmit={handleSubmit}>
            {/* Personal Information */}
            <FormSections labels={["Personal", "Employment", "Salary"]} />
            <div data-form-section="0" tabIndex={-1} className="mb-8">
              <Heading2 className="text-xl font-bold text-default-800 mb-4">Personal Information</Heading2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    First Name *
                  </label>
                  <NativeInput
                    type="text"
                    required
                    value={formData.firstName}
                    onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                    className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Last Name *
                  </label>
                  <NativeInput
                    type="text"
                    required
                    value={formData.lastName}
                    onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                    className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Email *
                  </label>
                  <NativeInput
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Phone
                  </label>
                  <NativeInput
                    type="tel"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Date of Birth
                  </label>
                  <NativeInput
                    type="date"
                    value={formData.dateOfBirth}
                    onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
                    className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Gender
                  </label>
                  <Select
                    selectedKeys={formData.gender ? new Set([String(formData.gender)]) : new Set()}
                    onSelectionChange={(keys) => {
                      if (keys === 'all') return
                      const value = Array.from(keys)[0] || ''
                      setFormData((prev) => ({ ...prev, gender: String(value) }))
                    }}
                    aria-label="Gender"
                    placeholder="Select Gender"
                    classNames={{ trigger: "bg-white" }}
                  >
                    <SelectItem key="male">Male</SelectItem>
                    <SelectItem key="female">Female</SelectItem>
                    <SelectItem key="other">Other</SelectItem>
                  </Select>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Address
                  </label>
                  <NativeTextarea mira={false}
                    rows="2"
                    value={formData.address}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                </div>
              </div>
            </div>

            {/* Employment Information */}
            <div data-form-section="1" tabIndex={-1} className="mb-8">
              <Heading2 className="text-xl font-bold text-default-800 mb-4">Employment Information</Heading2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Department - Multi-select */}
                <div className="md:col-span-2" ref={deptDropdownRef}>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Departments <span className="text-default-400 text-xs">(can select multiple)</span>
                  </label>

                  {/* Selected Departments Tags */}
                  {formData.departments && formData.departments.length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-2">
                      {formData.departments.map(deptId => {
                        const deptIdStr = deptId?.toString() || deptId
                        const dept = departments.find(d => (d._id?.toString() || d._id) === deptIdStr)
                        return dept ? (
                          <span
                            key={deptIdStr}
                            className="inline-flex items-center gap-1 px-3 py-1 bg-primary-100 text-primary rounded-full text-sm"
                          >
                            {dept.name}
                            <NativeButton
                              type="button"
                              onClick={() => {
                                const newDepts = formData.departments.filter(id => (id?.toString() || id) !== deptIdStr)
                                setFormData({
                                  ...formData,
                                  departments: newDepts,
                                  department: newDepts.length > 0 ? newDepts[0] : '',
                                })
                              }}
                              className="ml-1 text-primary hover:text-primary-700"
                            >
                              <FaTimes className="w-3 h-3" />
                            </NativeButton>
                          </span>
                        ) : null
                      })}
                    </div>
                  )}

                  {/* Dropdown Button */}
                  <div className="relative">
                    <NativeButton data-dropdown-trigger aria-expanded={showDeptDropdown}
                      type="button"
                      onClick={() => setShowDeptDropdown(!showDeptDropdown)}
                      className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent text-left flex items-center justify-between bg-white"
                    >
                      <span className={formData.departments?.length > 0 ? 'text-default-700' : 'text-default-400'}>
                        {formData.departments?.length > 0
                          ? `${formData.departments.length} department(s) selected`
                          : 'Select Departments'}
                      </span>
                      <FaChevronDown className={`text-default-400 transition-transform ${showDeptDropdown ? 'rotate-180' : ''}`} />
                    </NativeButton>

                    {/* Dropdown List */}
                    {showDeptDropdown && (
                      <Surface data-dropdown-panel className="talio-popup-panel absolute z-50 w-full mt-1 bg-white border border-default-300 rounded-lg shadow-lg max-h-60 overflow-y-auto">
                        {departments.length === 0 ? (
                          <div className="px-4 py-2 text-default-500 text-sm">No departments available</div>
                        ) : (
                          departments.map(dept => {
                            const deptId = dept._id?.toString() || dept._id
                            const isChecked = formData.departments?.some(d => d?.toString() === deptId) || false
                            return (
                              <label
                                key={dept._id}
                                className="flex items-center px-4 py-2 hover:bg-default-50 cursor-pointer"
                              >
                                <NativeInput
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => {
                                    const currentDepts = formData.departments || []
                                    let newDepts
                                    if (currentDepts.some(d => d?.toString() === deptId)) {
                                      newDepts = currentDepts.filter(id => id?.toString() !== deptId)
                                    } else {
                                      newDepts = [...currentDepts, deptId]
                                    }
                                    console.log('Department toggled:', deptId, 'New departments:', newDepts)
                                    setFormData({
                                      ...formData,
                                      departments: newDepts,
                                      department: newDepts.length > 0 ? newDepts[0] : '',
                                    })
                                  }}
                                  className="w-4 h-4 text-primary border-default-300 rounded focus:ring-primary"
                                />
                                <span className="ml-3 text-default-700">{dept.name}</span>
                                {dept.code && (
                                  <span className="ml-2 text-xs text-default-400">({dept.code})</span>
                                )}
                              </label>
                            )
                          })
                        )}
                      </Surface>
                    )}
                  </div>
                </div>

                {/* Company */}
                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Company *
                  </label>
                  <Select
                    isRequired
                    selectedKeys={formData.company ? new Set([String(formData.company)]) : new Set()}
                    onSelectionChange={(keys) => {
                      if (keys === 'all') return
                      const value = Array.from(keys)[0] || ''
                      setFormData((prev) => ({ ...prev, company: String(value) }))
                    }}
                    aria-label="Company"
                    placeholder="Select Company"
                    classNames={{ trigger: "bg-white" }}
                  >
                    {companies.map((company) => (
                      <SelectItem key={String(company._id)} textValue={`${company.name} (${company.code})`}>
                        {company.name} ({company.code})
                      </SelectItem>
                    ))}
                  </Select>
                  <p className="text-xs text-default-500 mt-1">
                    Company assignments and the system role are linked — pick the employee&apos;s company to save a role.
                  </p>
                </div>

                {/* Designation & Level - Side by Side */}
                {isAdmin && <DesktopRuleField key={params.id} employeeId={params.id} />}
                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Designation *
                  </label>
                  <Select
                    isRequired
                    selectedKeys={formData.designation ? new Set([String(formData.designation)]) : new Set()}
                    onSelectionChange={(keys) => {
                      const selectedId = Array.from(keys)[0] || ''
                      const selected = allDesignationOptions.find((d) => String(d._id) === String(selectedId))
                      const level = Number(selected?.level || selected?.designationLevel || 0)
                      setFormData((prev) => ({
                        ...prev,
                        designation: String(selectedId),
                        designationTitle: selected?._preset ? selected.title : '',
                        designationLevel: level || prev.designationLevel,
                        designationLevelName: selected?.levelName || prev.designationLevelName,
                      }))
                    }}
                    aria-label="Designation"
                    placeholder="Select Designation"
                    classNames={{ trigger: "bg-white" }}
                  >
                    {allDesignationOptions.map((desig) => (
                      <SelectItem key={String(desig._id)} textValue={desig._preset ? `${desig.title} (new)` : desig.title}>
                        {desig.title}{desig._preset ? ' (new)' : ''}
                      </SelectItem>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Level
                  </label>
                  <Select
                    selectedKeys={formData.designationLevel ? new Set([String(formData.designationLevel)]) : new Set()}
                    onSelectionChange={(keys) => {
                      if (keys === 'all') return
                      const value = Array.from(keys)[0] || ''
                      const selectedLevel = levels.find(l => l.level === parseInt(value))
                      setFormData((prev) => ({
                        ...prev,
                        designationLevel: value,
                        designationLevelName: selectedLevel?.levelName || '',
                      }))
                    }}
                    aria-label="Level"
                    placeholder="Select Level"
                    classNames={{ trigger: "bg-white" }}
                  >
                    {levels.map((level) => (
                      <SelectItem key={String(level.level)} textValue={level.levelName}>
                        {level.levelName}
                      </SelectItem>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Date of Joining *
                  </label>
                  <NativeInput
                    type="date"
                    required
                    value={formData.dateOfJoining}
                    onChange={(e) => setFormData({ ...formData, dateOfJoining: e.target.value })}
                    className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Employment Type
                  </label>
                  <Select
                    selectedKeys={formData.employmentType ? new Set([String(formData.employmentType)]) : new Set()}
                    onSelectionChange={(keys) => {
                      if (keys === 'all') return
                      const value = Array.from(keys)[0] || ''
                      setFormData((prev) => ({ ...prev, employmentType: String(value) }))
                    }}
                    aria-label="Employment Type"
                    placeholder="Select Type"
                    classNames={{ trigger: "bg-white" }}
                  >
                    <SelectItem key="full-time">Full Time</SelectItem>
                    <SelectItem key="part-time">Part Time</SelectItem>
                    <SelectItem key="contract">Contract</SelectItem>
                    <SelectItem key="intern">Intern</SelectItem>
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Work Location
                  </label>
                  <NativeInput
                    type="text"
                    value={formData.workLocation}
                    onChange={(e) => setFormData({ ...formData, workLocation: e.target.value })}
                    className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Status *
                  </label>
                  <Select
                    isRequired
                    selectedKeys={formData.status ? new Set([String(formData.status)]) : new Set()}
                    onSelectionChange={(keys) => {
                      if (keys === 'all') return
                      const value = Array.from(keys)[0] || ''
                      setFormData((prev) => ({ ...prev, status: String(value) }))
                    }}
                    aria-label="Status"
                    classNames={{ trigger: "bg-white" }}
                  >
                    <SelectItem key="active">Active</SelectItem>
                    <SelectItem key="inactive">Inactive</SelectItem>
                    <SelectItem key="terminated">Terminated</SelectItem>
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    System Role
                    <span className="text-xs text-default-400 ml-2">(Access level)</span>
                  </label>
                  <Select
                    name="systemRole"
                    selectedKeys={formData.systemRole ? new Set([String(formData.systemRole)]) : new Set()}
                    onSelectionChange={(keys) => {
                      if (keys === 'all') return
                      const selectedRole = Array.from(keys)[0]
                      setFormData((prev) => ({
                        ...prev,
                        systemRole: selectedRole ? String(selectedRole) : '',
                      }))
                    }}
                    aria-label="System Role"
                    placeholder="Select Role"
                    isLoading={rolesLoading}
                    items={availableRoles}
                    className="text-default-900"
                    classNames={{
                      trigger: "bg-white border border-default-300 text-default-900 data-[hover=true]:border-default-400",
                      value: "text-default-900",
                      innerWrapper: "text-default-900",
                      selectorIcon: "text-default-600",
                      listbox: "text-default-900",
                      popoverContent: "bg-white text-default-900"
                    }}
                  >
                    {(role) => (
                      <SelectItem key={String(role.name)} textValue={role.displayLabel || role.name}>{role.displayLabel}</SelectItem>
                    )}
                  </Select>
                  <p className="text-xs text-default-500 mt-1">
                    Controls what features this user can access in the system
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Assigned Manager
                  </label>
                  <Select
                    name="assignedManager"
                    selectedKeys={formData.assignedManager ? new Set([String(formData.assignedManager)]) : new Set()}
                    onSelectionChange={(keys) => {
                      if (keys === 'all') return
                      const value = Array.from(keys)[0] || ''
                      setFormData((prev) => ({ ...prev, assignedManager: String(value) }))
                    }}
                    isDisabled={!allowManagerAssignment}
                    aria-label="Assigned Manager"
                    placeholder={allowManagerAssignment ? 'Select Manager' : 'Not required for selected role level'}
                    classNames={{ trigger: "bg-white" }}
                  >
                    {managerCandidates.map((emp) => (
                      <SelectItem key={String(emp._id)} textValue={`${`${emp.firstName || ''} ${emp.lastName || ''}`.trim()} (${emp.employeeCode || 'EMP'})`}>{`${emp.firstName || ''} ${emp.lastName || ''}`.trim()} ({emp.employeeCode || 'EMP'})</SelectItem>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Assigned Team Lead (optional)
                  </label>
                  <Select
                    name="assignedTeamLead"
                    selectedKeys={formData.assignedTeamLead ? new Set([String(formData.assignedTeamLead)]) : new Set()}
                    onSelectionChange={(keys) => {
                      if (keys === 'all') return
                      const value = Array.from(keys)[0] || ''
                      setFormData((prev) => ({ ...prev, assignedTeamLead: String(value) }))
                    }}
                    isDisabled={!allowTeamLeadAssignment}
                    aria-label="Assigned Team Lead"
                    description="Leave empty when the employee reports directly to their assigned manager."
                    placeholder={allowTeamLeadAssignment ? 'Select Team Lead' : 'Not required for selected role level'}
                    classNames={{ trigger: "bg-white" }}
                  >
                    {teamLeadCandidates.map((emp) => (
                      <SelectItem key={String(emp._id)} textValue={`${`${emp.firstName || ''} ${emp.lastName || ''}`.trim()} (${emp.employeeCode || 'EMP'})`}>{`${emp.firstName || ''} ${emp.lastName || ''}`.trim()} ({emp.employeeCode || 'EMP'})</SelectItem>
                    ))}
                  </Select>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Executive escalation
                  </label>
                  <Select
                    name="reportsTo"
                    selectedKeys={formData.reportsTo ? new Set([String(formData.reportsTo)]) : new Set()}
                    onSelectionChange={(keys) => {
                      if (keys === 'all') return
                      const value = Array.from(keys)[0] || ''
                      setFormData((prev) => ({ ...prev, reportsTo: String(value) }))
                    }}
                    isDisabled={!canAssignReportsTo}
                    aria-label="Reports To"
                    description="Optional when a manager or team lead is assigned. This is not the direct manager field."
                    placeholder={canAssignReportsTo ? (selectedLevel === 8 ? 'Select Director' : selectedLevel === 7 ? 'Select Assistant Director or Director' : 'Select Director, Assistant Director, or C-Suite') : 'Directors do not report to anyone'}
                    classNames={{ trigger: "bg-white" }}
                  >
                    {reportsToCandidates.map((emp) => {
                      const lvl = Number(emp.designationLevel || emp.designation?.level || 0)
                      const lvlLabel = lvl === 9 ? 'Director' : lvl === 8 ? 'Asst. Director' : 'C-Suite'
                      const label = `${`${emp.firstName || ''} ${emp.lastName || ''}`.trim()} \u2014 ${lvlLabel} (${emp.employeeCode || 'EMP'})`
                      return (
                        <SelectItem key={String(emp._id)} textValue={label}>{label}</SelectItem>
                      )
                    })}
                  </Select>
                  <p className="text-xs text-default-500 mt-1">
                    {selectedLevel === 8
                      ? 'Assistant Directors report only to a Director.'
                      : selectedLevel === 7
                        ? 'C-Suite reports only to an Assistant Director or Director.'
                        : 'Required for everyone except Directors. Choose from Director, Assistant Director, or C-Suite.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Salary & Statutory Details */}
            <div data-form-section="2" tabIndex={-1} className="mb-8">
              <Heading2 className="text-xl font-bold text-default-800 mb-4">Salary & Statutory Details</Heading2>

              {/* Salary Fields */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    CTC (Cost to Company)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-default-500">₹</span>
                    <NativeInput
                      type="number"
                      value={formData.salary.ctc}
                      onChange={(e) => setFormData(prev => ({ ...prev, salary: recalcSalary(prev.salary, 'ctc', e.target.value) }))}
                      placeholder="Annual CTC"
                      className="w-full pl-8 pr-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Gross Salary (Monthly)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-default-500">₹</span>
                    <NativeInput
                      type="number"
                      value={formData.salary.grossSalary}
                      onChange={(e) => setFormData(prev => ({ ...prev, salary: recalcSalary(prev.salary, 'grossSalary', e.target.value) }))}
                      placeholder="Monthly gross salary"
                      className="w-full pl-8 pr-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Basic Salary
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-default-500">₹</span>
                    <NativeInput
                      type="number"
                      value={formData.salary.basic}
                      onChange={(e) => setFormData(prev => ({ ...prev, salary: recalcSalary(prev.salary, 'basic', e.target.value) }))}
                      placeholder="Basic salary"
                      className="w-full pl-8 pr-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    HRA
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-default-500">₹</span>
                    <NativeInput
                      type="number"
                      value={formData.salary.hra}
                      onChange={(e) => setFormData(prev => ({ ...prev, salary: recalcSalary(prev.salary, 'hra', e.target.value) }))}
                      placeholder="House rent allowance"
                      className="w-full pl-8 pr-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Conveyance
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-default-500">₹</span>
                    <NativeInput
                      type="number"
                      value={formData.salary.conveyance}
                      onChange={(e) => setFormData(prev => ({ ...prev, salary: recalcSalary(prev.salary, 'conveyance', e.target.value) }))}
                      placeholder="Conveyance allowance"
                      className="w-full pl-8 pr-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Medical Allowance
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-default-500">₹</span>
                    <NativeInput
                      type="number"
                      value={formData.salary.medical}
                      onChange={(e) => setFormData(prev => ({ ...prev, salary: recalcSalary(prev.salary, 'medical', e.target.value) }))}
                      placeholder="Medical allowance"
                      className="w-full pl-8 pr-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    Special Allowance
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-default-500">₹</span>
                    <NativeInput
                      type="number"
                      value={formData.salary.special}
                      onChange={(e) => setFormData(prev => ({ ...prev, salary: recalcSalary(prev.salary, 'special', e.target.value) }))}
                      placeholder="Special allowance"
                      className="w-full pl-8 pr-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                    />
                  </div>
                </div>
              </div>

              {/* Statutory Details */}
              <Heading3 className="text-lg font-semibold text-default-700 mb-3">Statutory Compliance</Heading3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-4">
                {/* PF Enrollment */}
                <Surface className="bg-default-50 p-4 rounded-lg">
                  <div className="flex items-center justify-between mb-3">
                    <label className="text-sm font-medium text-default-700">PF Enrolled</label>
                    <NativeButton
                      type="button"
                      onClick={() => setFormData({ ...formData, statutory: { ...formData.statutory, pfEnrolled: !formData.statutory.pfEnrolled } })}
                      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 ${formData.statutory.pfEnrolled ? 'bg-green-500' : 'bg-red-400'}`}
                    >
                      <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${formData.statutory.pfEnrolled ? 'translate-x-5' : 'translate-x-0'}`} />
                    </NativeButton>
                  </div>
                  {formData.statutory.pfEnrolled && (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs text-default-600 mb-1">PF Number</label>
                        <NativeInput
                          type="text"
                          value={formData.statutory.pfNumber}
                          onChange={(e) => setFormData({ ...formData, statutory: { ...formData.statutory, pfNumber: e.target.value } })}
                          placeholder="e.g., ABCDE1234567000123"
                          className="w-full px-3 py-2 text-sm border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-default-600 mb-1">UAN Number</label>
                        <NativeInput
                          type="text"
                          value={formData.statutory.uanNumber}
                          onChange={(e) => setFormData({ ...formData, statutory: { ...formData.statutory, uanNumber: e.target.value } })}
                          placeholder="e.g., 100012345678"
                          className="w-full px-3 py-2 text-sm border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                        />
                      </div>
                    </div>
                  )}
                </Surface>

                {/* ESI Enrollment */}
                <Surface className="bg-default-50 p-4 rounded-lg">
                  <div className="flex items-center justify-between mb-3">
                    <label className="text-sm font-medium text-default-700">ESI Enrolled</label>
                    <NativeButton
                      type="button"
                      onClick={() => setFormData({ ...formData, statutory: { ...formData.statutory, esiEnrolled: !formData.statutory.esiEnrolled } })}
                      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 ${formData.statutory.esiEnrolled ? 'bg-green-500' : 'bg-red-400'}`}
                    >
                      <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${formData.statutory.esiEnrolled ? 'translate-x-5' : 'translate-x-0'}`} />
                    </NativeButton>
                  </div>
                  {formData.statutory.esiEnrolled && (
                    <div>
                      <label className="block text-xs text-default-600 mb-1">ESI Number</label>
                      <NativeInput
                        type="text"
                        value={formData.statutory.esiNumber}
                        onChange={(e) => setFormData({ ...formData, statutory: { ...formData.statutory, esiNumber: e.target.value } })}
                        placeholder="e.g., 1234567890"
                        className="w-full px-3 py-2 text-sm border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                      />
                    </div>
                  )}
                </Surface>
              </div>

              {/* PAN Number */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-default-700 mb-2">
                    PAN Number
                  </label>
                  <NativeInput
                    type="text"
                    value={formData.statutory.panNumber}
                    onChange={(e) => setFormData({ ...formData, statutory: { ...formData.statutory, panNumber: e.target.value.toUpperCase() } })}
                    placeholder="e.g., ABCDE1234F"
                    maxLength={10}
                    className="w-full px-4 py-2 border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent uppercase"
                  />
                </div>
              </div>

              {/* Corporate Health Insurance */}
              <Surface className="mt-4 p-4 bg-default-50 rounded-lg border border-default-200">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-default-700 flex items-center gap-2">
                    🏥 Corporate Health Insurance
                  </label>
                  <div className="flex items-center gap-4">
                    <NativeButton
                      type="button"
                      onClick={() => setFormData({ ...formData, healthInsurance: { ...formData.healthInsurance, enrolled: !formData.healthInsurance.enrolled } })}
                      style={{ backgroundColor: formData.healthInsurance.enrolled ? '#22c55e' : '#f87171' }}
                      className="relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none"
                    >
                      <span
                        style={{ transform: formData.healthInsurance.enrolled ? 'translateX(20px)' : 'translateX(0)' }}
                        className="pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out"
                      />
                    </NativeButton>
                    <span className="text-sm text-default-600">{formData.healthInsurance.enrolled ? 'Enrolled' : 'Not Enrolled'}</span>
                  </div>
                </div>
                {formData.healthInsurance.enrolled && (
                  <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-default-600 mb-1">Policy Provider</label>
                      <NativeInput
                        type="text"
                        value={formData.healthInsurance.provider || ''}
                        onChange={(e) => setFormData({ ...formData, healthInsurance: { ...formData.healthInsurance, provider: e.target.value } })}
                        placeholder="e.g., ICICI Lombard, Star Health"
                        className="w-full px-3 py-2 text-sm border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-default-600 mb-1">Policy Number</label>
                      <NativeInput
                        type="text"
                        value={formData.healthInsurance.policyNumber}
                        onChange={(e) => setFormData({ ...formData, healthInsurance: { ...formData.healthInsurance, policyNumber: e.target.value } })}
                        placeholder="Enter policy number"
                        className="w-full px-3 py-2 text-sm border border-default-300 rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
                      />
                    </div>
                  </div>
                )}
              </Surface>
            </div>

            {/* Submit Button */}
            <div className="flex justify-end space-x-4">
              <Button
                variant="bordered"
                onPress={() => router.push('/dashboard/employees')}
                isDisabled={submitMutation.isLoading}
              >
                Cancel
              </Button>
              <LoadingButton
                type="submit"
                color="primary"
                isLoading={submitMutation.isLoading}
                loadingText="Updating..."
                startContent={<FaSave />}
              >
                Update Employee
              </LoadingButton>
            </div>
          </form>
        </CardBody>
      </Card>
    </div>
  )
}

