import { useQuery } from '@tanstack/react-query';
import { Building2, IndianRupee, Link2, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { formatCurrency, formatDate } from '../lib/utils';
import { Button, Badge, Card, PageHeader, StatCard, LoadingSpinner } from '../components/ui';

export function DealerPortalPage() {
  const q = useQuery({
    queryKey: ['dealer-portal'],
    queryFn: () => api.get<any>('/dealers/my-portal'),
  });

  if (q.isLoading) return <LoadingSpinner label="Loading dealer portal..." />;
  const d = q.data;

  if (!d?.dealer) {
    return (
      <Card className="p-8 max-w-md mx-auto mt-10 text-center space-y-2">
        <p className="font-bold text-ink">No Dealer Profile Linked</p>
        <p className="text-xs text-ink-muted">Ask the BILZET Super Admin to link your account to a dealer profile.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      <PageHeader
        title={`Dealer Portal — ${d.dealer.name}`}
        subtitle={`Code: ${d.dealer.code} • Region: ${d.dealer.region || 'All'} • Referral Code: ${d.dealer.referralCode}`}
        actions={<Button size="sm" variant="secondary" onClick={() => q.refetch()}><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button>}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Assigned Businesses" value={d.totals.assignedCount} icon={<Building2 className="w-5 h-5" />} tone="teal" />
        <StatCard label="Total Commission" value={formatCurrency(d.totals.totalCommission, '₹')} sub={`Rate: ${d.dealer.commissionPercent}%`} icon={<IndianRupee className="w-5 h-5" />} tone="indigo" />
        <StatCard label="Pending Payout" value={formatCurrency(d.totals.pendingCommission, '₹')} icon={<Link2 className="w-5 h-5" />} tone="amber" />
      </div>

      <Card className="overflow-hidden">
        <div className="p-4 border-b border-borderc font-bold text-sm">Assigned Businesses (Privacy-Scoped)</div>
        {!d.businesses.length ? (
          <p className="p-8 text-center text-xs text-ink-muted">No businesses assigned yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-surface-muted text-ink-muted border-b border-borderc">
                <tr>
                  <th className="text-left p-3">Business</th>
                  <th className="text-left p-3">Location</th>
                  <th className="text-left p-3">Plan</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-left p-3">Onboarded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc">
                {d.businesses.map((b: any) => (
                  <tr key={b.assignmentId}>
                    <td className="p-3 font-semibold">{b.tenant?.name || '-'}</td>
                    <td className="p-3 text-ink-muted">{[b.tenant?.city, b.tenant?.state].filter(Boolean).join(', ') || '-'}</td>
                    <td className="p-3"><Badge tone="teal">{b.tenant?.currentPlan?.name || 'Free'}</Badge></td>
                    <td className="p-3"><Badge tone={b.tenant?.isActive ? 'green' : 'red'}>{b.tenant?.subscriptionStatus || b.status}</Badge></td>
                    <td className="p-3 text-ink-muted">{formatDate(b.onboardedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="p-4 border-b border-borderc font-bold text-sm">Commission History</div>
        {!d.commissions.length ? (
          <p className="p-8 text-center text-xs text-ink-muted">No commissions recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-surface-muted text-ink-muted border-b border-borderc">
                <tr><th className="text-left p-3">Date</th><th className="text-right p-3">Base</th><th className="text-right p-3">Rate</th><th className="text-right p-3">Commission</th><th className="text-center p-3">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-borderc">
                {d.commissions.map((c: any) => (
                  <tr key={c.id}>
                    <td className="p-3 text-ink-muted">{formatDate(c.createdAt)}</td>
                    <td className="p-3 text-right tabular-nums">{formatCurrency(c.baseAmount, '₹')}</td>
                    <td className="p-3 text-right">{c.commissionPct}%</td>
                    <td className="p-3 text-right font-bold tabular-nums">{formatCurrency(c.amount, '₹')}</td>
                    <td className="p-3 text-center"><Badge tone={c.status === 'PAID' ? 'green' : 'amber'}>{c.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
