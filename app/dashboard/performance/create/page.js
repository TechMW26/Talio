'use client'
import FormSections from '@/components/mobile/FormSections'
import { Surface } from '@/components/ui/fernly'


import { NativeButton, Heading1, Heading2, NativeInput, Heading3, NativeTextarea } from '@/components/ui/fernly/native'
import BackIcon from '@/components/ui/BackIcon'

import { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import toast from '@/utils/toast'
import { FaStar, FaSave } from 'react-icons/fa'
import { Select, SelectItem, Input, Button, Skeleton } from '@/components/ui/fernly'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import useApiMutation from '@/hooks/useApiMutation'
import LoadingButton from '@/components/ui/LoadingButton'

export default function CreatePerformanceReviewPage() {
  const router = useRouter()
  const [formData, setFormData] = useState({
    employee: '',
    reviewPeriod: {
      startDate: '',
      endDate: '',
    },
    ratings: {
      quality: 0,
      productivity: 0,
      communication: 0,
      teamwork: 0,
      initiative: 0,
    },
    strengths: '',
    areasOfImprovement: '',
    goals: '',
    comments: '',
  })

  // Fetch employees
  const { data: empRes, isLoading: loading } = useAuthedSWR('/api/employees?all=true&limit=1000&status=active')
  const employees = (empRes?.data || []).filter(emp => emp.status === 'active')

  const user = useMemo(() => {
    if (typeof window === 'undefined') return null
    const userData = localStorage.getItem('user')
    return userData ? JSON.parse(userData) : null
  }, [])

  const submitMutation = useApiMutation({
    method: 'POST',
    onSuccess: () => {
      toast.success('Performance review created successfully!')
      router.push('/dashboard/performance')
    },
    onError: (msg) => toast.error(msg || 'Failed to create review'),
  })

  const handleRatingChange = (category, value) => {
    setFormData({
      ...formData,
      ratings: {
        ...formData.ratings,
        [category]: value,
      },
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()

    const reviewData = {
      ...formData,
      reviewedBy: user?.employeeId?._id,
      reviewDate: new Date(),
    }

    submitMutation.execute('/api/performance', reviewData)
  }

  const RatingStars = ({ category, value }) => {
    return (
      <div data-rating-options="" role="group" aria-label={category} className="flex items-center space-x-2">
        {[1, 2, 3, 4, 5].map((star) => (
          <NativeButton
            key={star}
            aria-label={`${star} out of 5`}
            aria-pressed={star === value}
            type="button"
            onClick={() => handleRatingChange(category, star)}
            className="focus:outline-none"
          >
            <FaStar
              className={`text-2xl ${star <= value ? 'text-yellow-400' : 'text-gray-300'
                }`}
            />
          </NativeButton>
        ))}
        <span className="text-sm text-gray-600 ml-2">{value}/5</span>
      </div>
    )
  }

  return (
    <div className="p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <Heading1 className="text-3xl font-bold text-gray-800">Create Performance Review</Heading1>
          <p data-compact-caption="" className="text-gray-600 mt-1">Evaluate employee performance</p>
        </div>
        <NativeButton
          onClick={() => router.push('/dashboard/performance')}
          className="btn-secondary flex items-center space-x-2"
        >
          <BackIcon />
          <span>Back</span>
        </NativeButton>
      </div>

      {/* Form */}
      <Surface className="bg-white rounded-lg shadow-md p-6">
        <form onSubmit={handleSubmit}>
          {/* Employee Selection */}
          <FormSections labels={["Employee", "Ratings", "Feedback"]} />
          <div data-form-section="0" tabIndex={-1} className="mb-8">
            <Heading2 className="text-xl font-bold text-gray-800 mb-4">Employee Information</Heading2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <Select
                  label="Select Employee *"
                  isRequired
                  selectedKeys={formData.employee ? [formData.employee] : []}
                  onSelectionChange={(keys) => setFormData({ ...formData, employee: Array.from(keys)[0] || '' })}
                  placeholder="Select Employee"
                >
                  {employees.map((emp) => (
                    <SelectItem key={emp._id}>
                      {emp.firstName} {emp.lastName} - {emp.employeeCode}
                    </SelectItem>
                  ))}
                </Select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Review Period Start *
                </label>
                <NativeInput
                  type="date"
                  required
                  value={formData.reviewPeriod.startDate}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      reviewPeriod: { ...formData.reviewPeriod, startDate: e.target.value },
                    })
                  }
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Review Period End *
                </label>
                <NativeInput
                  type="date"
                  required
                  value={formData.reviewPeriod.endDate}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      reviewPeriod: { ...formData.reviewPeriod, endDate: e.target.value },
                    })
                  }
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                />
              </div>
            </div>
          </div>

          {/* Performance Ratings */}
          <div data-form-section="1" tabIndex={-1} className="mb-8">
            <Heading2 className="text-xl font-bold text-gray-800 mb-4">Performance Ratings</Heading2>
            <div className="space-y-4">
              <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                <div>
                  <Heading3 className="font-medium text-gray-800">Quality of Work</Heading3>
                  <p className="text-sm text-gray-600">Accuracy and thoroughness</p>
                </div>
                <RatingStars category="quality" value={formData.ratings.quality} />
              </div>

              <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                <div>
                  <Heading3 className="font-medium text-gray-800">Productivity</Heading3>
                  <p className="text-sm text-gray-600">Efficiency and output</p>
                </div>
                <RatingStars category="productivity" value={formData.ratings.productivity} />
              </div>

              <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                <div>
                  <Heading3 className="font-medium text-gray-800">Communication</Heading3>
                  <p className="text-sm text-gray-600">Clarity and effectiveness</p>
                </div>
                <RatingStars category="communication" value={formData.ratings.communication} />
              </div>

              <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                <div>
                  <Heading3 className="font-medium text-gray-800">Teamwork</Heading3>
                  <p className="text-sm text-gray-600">Collaboration and cooperation</p>
                </div>
                <RatingStars category="teamwork" value={formData.ratings.teamwork} />
              </div>

              <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                <div>
                  <Heading3 className="font-medium text-gray-800">Initiative</Heading3>
                  <p className="text-sm text-gray-600">Proactiveness and innovation</p>
                </div>
                <RatingStars category="initiative" value={formData.ratings.initiative} />
              </div>
            </div>
          </div>

          {/* Feedback */}
          <div data-form-section="2" tabIndex={-1} className="mb-8">
            <Heading2 className="text-xl font-bold text-gray-800 mb-4">Detailed Feedback</Heading2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Strengths
                </label>
                <NativeTextarea
                  rows="3"
                  value={formData.strengths}
                  onChange={(e) => setFormData({ ...formData, strengths: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                  placeholder="What are the employee's key strengths?"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Areas of Improvement
                </label>
                <NativeTextarea
                  rows="3"
                  value={formData.areasOfImprovement}
                  onChange={(e) =>
                    setFormData({ ...formData, areasOfImprovement: e.target.value })
                  }
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                  placeholder="What areas need improvement?"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Goals for Next Period
                </label>
                <NativeTextarea
                  rows="3"
                  value={formData.goals}
                  onChange={(e) => setFormData({ ...formData, goals: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                  placeholder="Set goals for the next review period"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Additional Comments
                </label>
                <NativeTextarea
                  rows="4"
                  value={formData.comments}
                  onChange={(e) => setFormData({ ...formData, comments: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                  placeholder="Any additional comments or observations"
                />
              </div>
            </div>
          </div>

          {/* Submit Button */}
          <div className="flex justify-end space-x-4">
            <Button
              type="button"
              onPress={() => router.push('/dashboard/performance')}
              variant="flat"
              isDisabled={submitMutation.isLoading}
            >
              Cancel
            </Button>
            <LoadingButton
              type="submit"
              isLoading={submitMutation.isLoading}
              loadingText="Creating..."
              startContent={<FaSave />}
            >
              Create Review
            </LoadingButton>
          </div>
        </form>
      </Surface>
    </div>
  )
}

