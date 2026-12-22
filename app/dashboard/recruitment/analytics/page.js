'use client';
import { SummaryCard } from '@/components/ui/fernly'
import { Surface } from '@/components/ui/fernly'


import { Heading1, Heading3 } from '@/components/ui/fernly/native'
import BackIcon from '@/components/ui/BackIcon'

import { useRouter } from 'next/navigation';
import { Button, Chip, Card, CardBody, CardHeader, Skeleton } from '@/components/ui/fernly';
import useAuthedSWR from '@/hooks/useAuthedSWR';
import { DataErrorState } from '@/components/ui/ErrorBoundary';
import BackgroundRefreshIndicator from '@/components/ui/BackgroundRefreshIndicator';

const STAGE_COLOR = {
  applied: '#3B82F6', screening: '#8B5CF6', shortlisted: '#F59E0B',
  interview: '#2563EB', assessment: '#7C3AED', offer: '#10B981',
  hired: '#059669', rejected: '#EF4444', withdrawn: '#6B7280',
};

export default function RecruitmentAnalyticsPage() {
  const router = useRouter();
  const { data: res, error, isLoading, isValidating, mutate: refresh } = useAuthedSWR('/api/recruitment/analytics');
  const analytics = res?.data || null;

  if (isLoading) {
    return (
      <div className="page-container">
        <div className="space-y-4 sm:space-y-6">
          <Skeleton className="h-10 w-56 rounded-lg" />
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
            {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
            {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-56 rounded-xl" />)}
          </div>
          <Skeleton className="h-32 rounded-xl" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="page-container">
        <DataErrorState message="Failed to load analytics data" onRetry={() => refresh()} />
      </div>
    );
  }

  if (!analytics) {
    return (
      <div className="page-container">
        <Card shadow="sm">
          <CardBody className="p-8 sm:p-12 text-center">
            <Heading1 className="text-2xl font-bold text-default-800 mb-2">No Analytics Data</Heading1>
            <Button color="primary" onPress={() => router.push('/dashboard/recruitment')}>
              Back to Recruitment
            </Button>
          </CardBody>
        </Card>
      </div>
    );
  }

  const { pipeline, sources, departments, interviews: interviewStats } = analytics;
  const overview = analytics.overview || {};

  return (
    <div className="page-container">
      <div className="space-y-4 sm:space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Button isIconOnly aria-label="Back to recruitment" variant="light" size="sm" onPress={() => router.push('/dashboard/recruitment')}>
            <BackIcon className="w-4 h-4" />
          </Button>
          <div>
            <Heading1 className="text-2xl sm:text-3xl font-bold text-default-800">Recruitment Analytics</Heading1>
          </div>
          <BackgroundRefreshIndicator isValidating={isValidating && !isLoading} position="inline" />
        </div>

        {/* Key Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {[
            { label: 'Total jobs', value: overview.totalJobs },
            { label: 'Open jobs', value: overview.openJobs },
            { label: 'Candidates', value: overview.totalCandidates },
            { label: 'Hired', value: overview.hiredCount },
            { label: 'Application to hire', value: overview.conversionRate, unit: '%' },
            { label: 'Avg. time to hire', value: overview.avgTimeToHire, unit: 'd' },
            { label: 'Offer acceptance', value: overview.offerAcceptanceRate, unit: '%' },
          ].map(({ label, value, unit = '' }) => (
            <SummaryCard key={label} label={label} value={value == null ? '—' : value + unit} />
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          {/* Pipeline Breakdown */}
          <Card shadow="sm">
            <CardHeader className="border-b border-default-200 px-4 sm:px-5 py-3">
              <Heading3 className="text-base font-semibold text-default-800">Pipeline Breakdown</Heading3>
            </CardHeader>
            <CardBody className="p-4 sm:p-5">
              {pipeline?.length > 0 ? (
                <div className="space-y-3">
                  {pipeline.map((stage) => {
                    const total = pipeline.reduce((s, p) => s + p.count, 0) || 1;
                    const pct = Math.round((stage.count / total) * 100);
                    return (
                      <div key={stage._id} className="flex items-center gap-3">
                        <span className="w-24 text-sm text-default-600 capitalize">{stage._id}</span>
                        <div className="flex-1 h-6 bg-default-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: STAGE_COLOR[stage._id] || '#6B7280',
                              minWidth: stage.count > 0 ? '24px' : '0',
                            }}
                          />
                        </div>
                        <span className="text-sm font-medium text-default-800 w-10 text-right">{stage.count}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-default-400">No pipeline data yet</p>
              )}
            </CardBody>
          </Card>

          {/* Source Breakdown */}
          <Card shadow="sm">
            <CardHeader className="border-b border-default-200 px-4 sm:px-5 py-3">
              <Heading3 className="text-base font-semibold text-default-800">Candidate Sources</Heading3>
            </CardHeader>
            <CardBody className="p-4 sm:p-5">
              {sources?.length > 0 ? (
                <div className="space-y-3">
                  {sources.map((source) => (
                    <Surface key={source._id} className="flex items-center justify-between p-2.5 bg-default-50 rounded-lg">
                      <span className="text-sm text-default-700 capitalize">{source._id || 'Unknown'}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-default-800">{source.count}</span>
                        <span className="text-xs text-default-400">({source.hired || 0} hired)</span>
                      </div>
                    </Surface>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-default-400">No source data yet</p>
              )}
            </CardBody>
          </Card>

          {/* Department Hiring */}
          <Card shadow="sm">
            <CardHeader className="border-b border-default-200 px-4 sm:px-5 py-3">
              <Heading3 className="text-base font-semibold text-default-800">Hiring by Department</Heading3>
            </CardHeader>
            <CardBody className="p-4 sm:p-5">
              {departments?.length > 0 ? (
                <div className="space-y-3">
                  {departments.map((dept) => (
                    <Surface key={dept._id} className="flex items-center justify-between p-2.5 bg-default-50 rounded-lg">
                      <span className="text-sm text-default-700">{dept.departmentName || dept._id}</span>
                      <div className="flex items-center gap-3">
                        <Chip size="sm" variant="flat" color="primary">{dept.totalJobs} jobs</Chip>
                        <Chip size="sm" variant="flat" color="success">{dept.totalHired} hired</Chip>
                      </div>
                    </Surface>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-default-400">No department data yet</p>
              )}
            </CardBody>
          </Card>

          {/* Interview Stats */}
          <Card shadow="sm">
            <CardHeader className="border-b border-default-200 px-4 sm:px-5 py-3">
              <Heading3 className="text-base font-semibold text-default-800">Interviews</Heading3>
            </CardHeader>
            <CardBody className="p-4 sm:p-5">
              {interviewStats ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-2xl font-bold text-primary">{interviewStats.total || 0}</p>
                    <p className="text-xs text-default-500 mt-0.5">Total Interviews</p>
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-success">{interviewStats.completed || 0}</p>
                    <p className="text-xs text-default-500 mt-0.5">Completed</p>
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-warning">{interviewStats.scheduled || 0}</p>
                    <p className="text-xs text-default-500 mt-0.5">Scheduled</p>
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-secondary">
                      {interviewStats.avgRating ? interviewStats.avgRating.toFixed(1) : '-'}
                    </p>
                    <p className="text-xs text-default-500 mt-0.5">Avg Rating</p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-default-400">No interview data yet</p>
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
