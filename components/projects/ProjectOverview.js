'use client'
import { useCompanyTimezone } from '@/contexts/CompanyTimezoneContext'

import ProfileAvatar from '@/components/profile/ProfileAvatar'
import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer
} from '@/components/charts/FernlyCharts'
import useAuthedSWR from '@/hooks/useAuthedSWR'
import ProjectDelivery from './ProjectDelivery'
import { FernlyGauge } from '@/components/charts/FernlyVisuals'
import {
  FaExclamationTriangle, FaCheckCircle,
  FaArrowUp, FaArrowDown, FaStar, FaTrophy, FaRedo,
  FaUserClock, FaUserCheck, FaExclamationCircle, FaArrowRight
} from 'react-icons/fa'
import { useTheme } from '@/contexts/ThemeContext'
import { projectInsightSummary } from '@/lib/projectInsightSummary'
import Loader from '@/components/ui/Loader'

function ProjectSnapshot({ analytics, retry, onRetry }) {
  const { summary, recommendations } = projectInsightSummary(analytics)
  return (
    <section className="space-y-4 py-4" aria-label="Project snapshot">
      <p role="status" className="text-sm text-default-500">
        {retry ? 'AI analysis unavailable. Showing project data.' : 'Analyzing project data…'}
      </p>
      <h3>{summary}</h3>
      <ul className="space-y-3 text-sm">
        {recommendations.map(action => <li key={action}>{action}</li>)}
      </ul>
      {retry && (
        <button type="button" onClick={onRetry} className="min-h-11 font-semibold text-primary-600 underline underline-offset-4">
          Retry AI analysis
        </button>
      )}
    </section>
  )
}

// Custom tooltip for charts
const ChartTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white rounded-lg shadow-xl px-4 py-3">
      <p className="text-sm font-semibold text-gray-900 mb-1">{label}</p>
      {payload.map((entry, i) => (
        <p key={i} className="text-sm font-medium" style={{ color: entry.color }}>
          {entry.name}: {entry.value}
        </p>
      ))}
    </div>
  )
}

export default function ProjectOverview({ projectId, activeSection = 'summary', onTaskClick, compact = false, onOpenInsights }) {
  const companyZone = useCompanyTimezone()
  const { theme } = useTheme()
  const { data: report, error, isLoading: loading, isValidating, mutate } = useAuthedSWR(
    `/api/projects/${projectId}/analytics`, { refreshInterval: 0, keepPreviousData: false, dedupingInterval: 0 }
  )
  const analytics = report?.data
  const version = report?.insightVersion
  const key = `${projectId}:${version || ''}`
  const [request, setRequest] = useState(null)
  const aiStatus = request?.key === key ? request.status : 'idle'
  const aiLoading = aiStatus === 'loading'
  const saved = report?.savedInsight
  const aiInsights = saved?.version === version ? saved?.insights : null
  const pendingAI = useRef(null)
  useEffect(() => () => {
    pendingAI.current?.abort()
    pendingAI.current = null
  }, [key])

  // The last authorized result renders immediately. Check for edits made
  // elsewhere when switching back to a previously opened report.
  const lastSection = useRef(activeSection)
  useEffect(() => {
    if (activeSection === 'ai' && lastSection.current !== 'ai' && version && aiInsights && !isValidating && !aiLoading) {
      mutate().catch(() => {}) // SWR exposes the error through the report.
    }
    lastSection.current = activeSection
  }, [activeSection, version, aiInsights, isValidating, aiLoading, mutate])

  // Theme-aware colors
  const colors = useMemo(() => ({
    primary: theme?.primary?.[500] || '#3B82F6',
    success: '#10B981',
    danger: '#EF4444',
  }), [theme])

  const fetchAIInsights = useCallback(async (refresh = false) => {
    if (pendingAI.current) return
    const controller = new AbortController()
    pendingAI.current = controller
    const timer = setTimeout(() => controller.abort(), 28000)
    const update = status => {
      if (pendingAI.current === controller) setRequest({ key, status })
    }
    update('loading')
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(`/api/projects/${projectId}/analytics`, {
        method: 'POST',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ version, refresh })
      })
      if (pendingAI.current !== controller) return
      if ([401, 403, 404].includes(response.status)) {
        update('denied')
        await mutate(current => current && ({ ...current, savedInsight: null }), { revalidate: false })
        return
      }
      if (response.status === 409) {
        // An edit landed between GET and POST. Re-read the new revision.
        await mutate()
        update('fallback')
        return
      }
      if (!response.ok) throw new Error('Insights request failed')
      const data = await response.json()
      if (pendingAI.current !== controller) return
      if (!data.success || data.source === 'rules' || !data.insights?.oneLineVerdict || data.version !== version) {
        update('fallback')
        return
      }
      // Update the existing in-memory report for instant tab switches and
      // remounts. Never put project data in persistent browser storage.
      await mutate(current => current?.insightVersion === version
        ? { ...current, savedInsight: data } : current, { revalidate: false })
      update('ready')
    } catch {
      update('fallback')
    } finally {
      clearTimeout(timer)
      if (pendingAI.current === controller) pendingAI.current = null
    }
  }, [projectId, key, version, mutate])

  useEffect(() => {
    if (activeSection !== 'ai' || !analytics || aiInsights || isValidating || error || aiStatus !== 'idle') return
    fetchAIInsights()
  }, [activeSection, analytics, aiInsights, isValidating, error, aiStatus, fetchAIInsights])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <Loader size="lg" />
          <p className="text-gray-700 font-medium mt-4">Loading project analytics...</p>
        </div>
      </div>
    )
  }

  const canShowSaved = activeSection === 'ai' && aiInsights && (!error?.status || error.status >= 500)
  if (error && !canShowSaved) {
    return (
      <div className="text-center py-12">
        <FaExclamationTriangle className="text-4xl text-red-500 mx-auto mb-4" />
        <p className="text-red-600 font-medium">{error.message || 'Failed to load analytics'}</p>
        <button
          onClick={() => mutate()}
          className="mt-4 px-6 py-2 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors"
        >
          Retry
        </button>
      </div>
    )
  }

  if (!analytics) return null

  const { memberAnalytics } = analytics

  const memberChartData = memberAnalytics.slice(0, 8).map((m) => ({
    name: `${m.member.firstName} ${m.member.lastName?.[0] || ''}.`,
    completed: m.stats.tasksCompleted,
    inProgress: m.stats.tasksInProgress,
    overdue: m.stats.tasksOverdue,
    productivity: m.stats.productivityScore
  }))

  return (
    <div className="project-insights">
      {(activeSection === 'summary' || activeSection === 'delivery') && (
        <ProjectDelivery projectId={projectId} report={report} onTaskClick={onTaskClick} compact={compact}
          onOpenInsights={compact && activeSection === 'summary' ? onOpenInsights : undefined} />
      )}

      {/* Team Analytics Section */}
      {activeSection === 'team' && !memberChartData.length && <p className="text-sm text-default-500">No team activity yet.</p>}
      {activeSection === 'team' && memberChartData.length > 0 && (
        <div className="space-y-6">
          {/* Member Performance Chart */}
          <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
            <h3 className="text-xl font-bold text-gray-900 mb-4">
              Team Task Distribution
            </h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={memberChartData} layout="vertical" margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" tick={{ fill: '#374151', fontWeight: 600 }} />
                  <YAxis dataKey="name" type="category" width={100} tick={{ fill: '#374151', fontWeight: 600, fontSize: 12 }} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontWeight: 600 }} />
                  <Bar dataKey="completed" name="Completed" fill={colors.success} stackId="a" />
                  <Bar dataKey="inProgress" name="In Progress" fill={colors.primary} stackId="a" />
                  <Bar dataKey="overdue" name="Overdue" fill={colors.danger} stackId="a" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Member Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {memberAnalytics.map((member, index) => (
              <div 
                key={member.member._id} 
                className="bg-white rounded-xl p-5 shadow-sm border border-gray-100 hover:shadow-md transition-shadow"
              >
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-14 h-14 rounded-full bg-blue-600 flex items-center justify-center text-white text-lg font-bold overflow-hidden">
                    <ProfileAvatar person={member.member} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-gray-900 truncate">
                      {member.member.firstName} {member.member.lastName}
                    </p>
                    <p className="text-sm text-gray-600 truncate">
                      {member.member.email}
                    </p>
                  </div>
                  {index < 3 && (
                    <div className={`p-2 rounded-full ${
                      index === 0 ? 'bg-yellow-400 text-yellow-900' :
                      index === 1 ? 'bg-gray-300 text-gray-700' :
                      'bg-orange-400 text-orange-900'
                    }`}>
                      <FaTrophy className="w-4 h-4" />
                    </div>
                  )}
                </div>

                {/* Productivity Score Bar */}
                <div className="mb-4">
                  <div className="flex justify-between text-sm mb-2">
                    <span className="font-semibold text-gray-700">Productivity Score</span>
                    <span className="font-black text-gray-900">{member.stats.productivityScore}%</span>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-3">
                    <div
                      className={`h-3 rounded-full transition-all ${
                        member.stats.productivityScore >= 80 ? 'bg-green-500' :
                        member.stats.productivityScore >= 60 ? 'bg-blue-500' :
                        member.stats.productivityScore >= 40 ? 'bg-amber-500' :
                        'bg-red-500'
                      }`}
                      style={{ width: `${member.stats.productivityScore}%` }}
                    />
                  </div>
                </div>

                {/* Stats Grid */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-green-50 rounded-lg p-2">
                    <p className="text-xl font-black text-green-600">{member.stats.tasksCompleted}</p>
                    <p className="text-xs font-semibold text-green-700">Done</p>
                  </div>
                  <div className="bg-blue-50 rounded-lg p-2">
                    <p className="text-xl font-black text-blue-600">{member.stats.tasksInProgress}</p>
                    <p className="text-xs font-semibold text-blue-700">Active</p>
                  </div>
                  <div className="bg-red-50 rounded-lg p-2">
                    <p className="text-xl font-black text-red-600">{member.stats.tasksOverdue}</p>
                    <p className="text-xs font-semibold text-red-700">Overdue</p>
                  </div>
                </div>

                {/* Completion Rate */}
                <div className="mt-4 pt-4 flex justify-between">
                  <span className="font-semibold text-gray-600">Completion Rate</span>
                  <span className="font-black text-gray-900">{member.stats.completionRate}%</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}


      {/* Smart Insights Section */}
      {activeSection === 'ai' && (
        <div className="space-y-6">
          {aiStatus === 'denied' ? (
            <p role="alert">Check your sign-in and project access, then reload this page.</p>
          ) : aiInsights ? (
            <>
              {aiStatus === 'fallback' && <p role="status">Refresh failed. Showing the previous analysis.</p>}
              {error && <p role="status">Could not check for changes. Showing the saved analysis.</p>}
              {aiLoading && <p role="status">Refreshing analysis…</p>}
              {saved.generatedAt && (
                <p className="text-xs text-default-500">
                  Analyzed <time dateTime={saved.generatedAt}>{new Date(saved.generatedAt).toLocaleString(undefined, { timeZone: companyZone })}</time>
                </p>
              )}
              {/* Health Score & Verdict */}
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                {/* Health Score Gauge */}
                <div className="bg-white rounded-xl p-5 shadow-sm border border-gray-100">
                  <div className="text-center">
                    <FernlyGauge value={aiInsights.healthScore || 0} label="Health Score" color="auto" showLegend={false} valueText={aiInsights.healthScore || 0} />
                    <p className={`text-xs font-semibold uppercase ${
                      aiInsights.healthStatus === 'good' ? 'text-green-600' :
                      aiInsights.healthStatus === 'warning' ? 'text-amber-600' :
                      'text-red-600'
                    }`}>{aiInsights.healthStatus || 'N/A'}</p>
                  </div>
                </div>

                {/* One Line Verdict */}
                <div className="lg:col-span-3 bg-gray-50 dark:bg-gray-800 rounded-xl p-5 shadow-sm border border-gray-200 dark:border-gray-700 flex items-center">
                  <div>
                    <p className="text-lg font-bold text-gray-900 dark:text-gray-100">{aiInsights.oneLineVerdict || 'Analysis complete'}</p>
                  </div>
                </div>
              </div>

              {/* Key Metrics Row */}
              {aiInsights.keyMetrics && aiInsights.keyMetrics.length > 0 && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {aiInsights.keyMetrics.slice(0, 4).map((metric, i) => (
                    <div key={i} className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-semibold text-gray-500 uppercase">{metric.label}</span>
                        {metric.trend === 'up' && <FaArrowUp className="text-green-500 text-xs" />}
                        {metric.trend === 'down' && <FaArrowDown className="text-red-500 text-xs" />}
                      </div>
                      <p className={`text-xl font-black ${
                        metric.status === 'good' ? 'text-green-600' :
                        metric.status === 'warning' ? 'text-amber-600' :
                        metric.status === 'critical' ? 'text-red-600' :
                        'text-gray-900'
                      }`}>{metric.value}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Immediate Actions */}
              {aiInsights.immediateActions && aiInsights.immediateActions.length > 0 && (
                <div className="bg-white rounded-xl p-5 shadow-sm border border-gray-100">
                  <div className="flex items-center gap-2 mb-4">
                    <h3 className="font-bold text-gray-900">Immediate Actions</h3>
                    <span className="ml-auto text-xs font-semibold px-2 py-1 bg-amber-100 text-amber-700 rounded-full">
                      {aiInsights.immediateActions.length} action{aiInsights.immediateActions.length > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {aiInsights.immediateActions.map((action, i) => (
                      <div key={i} className={`flex items-center gap-3 p-3 rounded-lg ${
                        action.impact === 'high' ? 'bg-red-50 border border-red-100' : 'bg-gray-50'
                      }`}>
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold ${
                          action.impact === 'high' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
                        }`}>{i + 1}</div>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-gray-900 text-sm">{action.action}</p>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-xs text-gray-500">→ {action.owner}</span>
                            <span className="text-xs font-semibold text-amber-600">{action.deadline}</span>
                          </div>
                        </div>
                        <FaArrowRight className="text-gray-400 text-xs" />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Two Column: Employee Insights & Quick Wins */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Employee Insights */}
                {aiInsights.employeeInsights && aiInsights.employeeInsights.length > 0 && (
                  <div className="bg-white rounded-xl p-5 shadow-sm border border-gray-100">
                    <div className="flex items-center gap-2 mb-4">
                      <h3 className="font-bold text-gray-900">Team Member Analysis</h3>
                    </div>
                    <div className="space-y-3">
                      {aiInsights.employeeInsights.map((emp, i) => (
                        <div key={i} className="flex items-start gap-3 p-3 bg-gray-50 rounded-lg">
                          <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                            emp.status === 'star' ? 'bg-yellow-100' :
                            emp.status === 'ontrack' ? 'bg-green-100' :
                            emp.status === 'attention' ? 'bg-amber-100' :
                            'bg-red-100'
                          }`}>
                            {emp.status === 'star' && <FaStar className="text-yellow-600 text-sm" />}
                            {emp.status === 'ontrack' && <FaUserCheck className="text-green-600 text-sm" />}
                            {emp.status === 'attention' && <FaExclamationCircle className="text-amber-600 text-sm" />}
                            {emp.status === 'overloaded' && <FaUserClock className="text-red-600 text-sm" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-bold text-gray-900 text-sm">{emp.name}</p>
                            <p className="text-xs text-gray-600 mt-0.5">{emp.insight}</p>
                            <p className="text-xs text-blue-600 font-medium mt-1">💡 {emp.suggestion}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Quick Wins */}
                {aiInsights.quickWins && aiInsights.quickWins.length > 0 && (
                  <div className="bg-white rounded-xl p-5 shadow-sm border border-gray-100">
                    <div className="flex items-center gap-2 mb-4">
                      <h3 className="font-bold text-gray-900">Quick Wins</h3>
                      <span className="text-xs text-gray-500 ml-1">Low effort, high impact</span>
                    </div>
                    <div className="space-y-2">
                      {aiInsights.quickWins.map((win, i) => (
                        <div key={i} className="flex items-center gap-3 p-3 bg-green-50 rounded-lg border border-green-100">
                          <FaCheckCircle className="text-green-500 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-gray-900 text-sm">{win.action}</p>
                            <p className="text-xs text-gray-500 mt-0.5">⏱ {win.timeToComplete}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Workload Distribution Chart */}
              {aiInsights.workloadDistribution && (
                <div className="bg-white rounded-xl p-5 shadow-sm border border-gray-100">
                  <div className="flex items-center gap-2 mb-4">
                    <h3 className="font-bold text-gray-900">Workload Distribution</h3>
                  </div>
                  <div className="grid grid-cols-3 gap-4">
                    <div className="text-center p-4 bg-red-50 rounded-xl border border-red-100">
                      <p className="text-xs font-bold text-red-700 uppercase mb-2">Overloaded</p>
                      <div className="space-y-1">
                        {(aiInsights.workloadDistribution.overloaded || []).map((name, i) => (
                          <p key={i} className="text-sm font-semibold text-gray-700">{name}</p>
                        ))}
                        {(!aiInsights.workloadDistribution.overloaded || aiInsights.workloadDistribution.overloaded.length === 0) && (
                          <p className="text-sm text-gray-400">None</p>
                        )}
                      </div>
                    </div>
                    <div className="text-center p-4 bg-green-50 rounded-xl border border-green-100">
                      <p className="text-xs font-bold text-green-700 uppercase mb-2">Balanced</p>
                      <div className="space-y-1">
                        {(aiInsights.workloadDistribution.balanced || []).map((name, i) => (
                          <p key={i} className="text-sm font-semibold text-gray-700">{name}</p>
                        ))}
                        {(!aiInsights.workloadDistribution.balanced || aiInsights.workloadDistribution.balanced.length === 0) && (
                          <p className="text-sm text-gray-400">None</p>
                        )}
                      </div>
                    </div>
                    <div className="text-center p-4 bg-blue-50 rounded-xl border border-blue-100">
                      <p className="text-xs font-bold text-blue-700 uppercase mb-2">No open tasks</p>
                      <div className="space-y-1">
                        {(aiInsights.workloadDistribution.underutilized || []).map((name, i) => (
                          <p key={i} className="text-sm font-semibold text-gray-700">{name}</p>
                        ))}
                        {(!aiInsights.workloadDistribution.underutilized || aiInsights.workloadDistribution.underutilized.length === 0) && (
                          <p className="text-sm text-gray-400">None</p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Weekly Focus & Risk Radar */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Weekly Focus */}
                {aiInsights.weeklyFocus && (
                  <div className="bg-white rounded-xl p-5 shadow-sm border border-gray-100">
                    <div className="flex items-center gap-2 mb-4">
                      <h3 className="font-bold text-gray-900">This Week&apos;s Focus</h3>
                    </div>
                    <div className="space-y-3">
                      <div className="flex items-start gap-3 p-3 bg-purple-50 rounded-lg border border-purple-100">
                        <span className="w-6 h-6 rounded-full bg-purple-500 text-white text-xs font-bold flex items-center justify-center flex-shrink-0">1</span>
                        <p className="text-sm font-semibold text-gray-900">{aiInsights.weeklyFocus.priority1}</p>
                      </div>
                      <div className="flex items-start gap-3 p-3 bg-gray-50 rounded-lg">
                        <span className="w-6 h-6 rounded-full bg-gray-400 text-white text-xs font-bold flex items-center justify-center flex-shrink-0">2</span>
                        <p className="text-sm font-medium text-gray-700">{aiInsights.weeklyFocus.priority2}</p>
                      </div>
                      <div className="flex items-start gap-3 p-3 bg-gray-50 rounded-lg">
                        <span className="w-6 h-6 rounded-full bg-gray-300 text-gray-600 text-xs font-bold flex items-center justify-center flex-shrink-0">3</span>
                        <p className="text-sm text-gray-600">{aiInsights.weeklyFocus.priority3}</p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Risk Radar */}
                {aiInsights.riskRadar && aiInsights.riskRadar.length > 0 && (
                  <div className="bg-white rounded-xl p-5 shadow-sm border border-gray-100">
                    <div className="flex items-center gap-2 mb-4">
                      <h3 className="font-bold text-gray-900">Risk Radar</h3>
                    </div>
                    <div className="space-y-3">
                      {aiInsights.riskRadar.map((risk, i) => (
                        <div key={i} className="p-3 bg-gray-50 rounded-lg">
                          <div className="flex items-center gap-2 mb-1">
                            <FaExclamationTriangle className={`text-sm ${
                              risk.probability === 'high' ? 'text-red-500' :
                              risk.probability === 'medium' ? 'text-amber-500' :
                              'text-gray-400'
                            }`} />
                            <p className="font-semibold text-gray-900 text-sm">{risk.risk}</p>
                          </div>
                          <div className="flex items-center gap-2 text-xs mb-1">
                            <span className={`px-1.5 py-0.5 rounded font-semibold ${
                              risk.probability === 'high' ? 'bg-red-100 text-red-700' :
                              risk.probability === 'medium' ? 'bg-amber-100 text-amber-700' :
                              'bg-gray-100 text-gray-600'
                            }`}>P: {risk.probability}</span>
                            <span className={`px-1.5 py-0.5 rounded font-semibold ${
                              risk.impact === 'high' ? 'bg-red-100 text-red-700' :
                              risk.impact === 'medium' ? 'bg-amber-100 text-amber-700' :
                              'bg-gray-100 text-gray-600'
                            }`}>I: {risk.impact}</span>
                          </div>
                          <p className="text-xs text-blue-600 font-medium">→ {risk.mitigation}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Blockers */}
              {aiInsights.blockers && aiInsights.blockers.length > 0 && (
                <div className="bg-white rounded-xl p-5 shadow-sm border border-red-100">
                  <div className="flex items-center gap-2 mb-4">
                    <h3 className="font-bold text-gray-900">Blockers & Bottlenecks</h3>
                    <span className="ml-auto text-xs font-semibold px-2 py-1 bg-red-100 text-red-700 rounded-full">
                      {aiInsights.blockers.length} issue{aiInsights.blockers.length > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="space-y-3">
                    {aiInsights.blockers.map((blocker, i) => (
                      <div key={i} className="flex items-start gap-3 p-3 bg-red-50 rounded-lg">
                        <FaExclamationCircle className="text-red-500 mt-0.5 flex-shrink-0" />
                        <div className="flex-1">
                          <p className="font-semibold text-gray-900 text-sm">{blocker.issue}</p>
                          <p className="text-xs text-gray-600 mt-0.5">Affects {blocker.affectedTasks} task{blocker.affectedTasks > 1 ? 's' : ''}</p>
                          <p className="text-xs text-green-600 font-medium mt-1">✓ Fix: {blocker.suggestedFix}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Projection Insight */}
              {aiInsights.projectionInsight && (
                <div className="bg-blue-50 dark:bg-blue-950/30 rounded-xl p-4 border border-blue-100 dark:border-blue-900">
                  <div className="flex items-center gap-3">
                    <p className="font-semibold text-gray-900 dark:text-gray-100">{aiInsights.projectionInsight}</p>
                  </div>
                </div>
              )}

              {/* Refresh Button */}
              <div className="flex justify-center">
                <button
                  onClick={() => fetchAIInsights(true)}
                  disabled={aiLoading}
                  className="flex items-center gap-2 px-6 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded-xl transition-colors"
                >
                  <FaRedo className={aiLoading ? 'animate-spin' : ''} />
                  Refresh Insights
                </button>
              </div>
            </>
          ) : (
            <ProjectSnapshot analytics={analytics} retry={aiStatus === 'fallback'}
              onRetry={() => fetchAIInsights(true)} />
          )}
        </div>
      )}
    </div>
  )
}
