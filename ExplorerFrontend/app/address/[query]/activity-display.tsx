'use client';
import InterfaceText from '../../components/InterfaceText';

import TimeDisplay from '../../components/TimeDisplay';
import type { ActivityDisplayProps } from '@/app/types';

export default function ActivityDisplay({ firstSeen, lastSeen }: ActivityDisplayProps): JSX.Element {
  return (
    <div className="kpi-tile relative overflow-hidden p-4 md:p-5">
      <h2 className="kpi-label mb-2.5"><InterfaceText text="Activity" /></h2>
      {(!firstSeen && !lastSeen) ? (
        <p className="text-sm text-text-muted">No transactions were signed from this wallet yet.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:gap-4">
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-text-muted mb-1"><InterfaceText text="First Activity" /></div>
            <div className="text-sm font-mono text-text-primary"><TimeDisplay timestamp={firstSeen} dateOnly /></div>
          </div>
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-text-muted mb-1"><InterfaceText text="Last Activity" /></div>
            <div className="text-sm font-mono text-text-primary"><TimeDisplay timestamp={lastSeen} dateOnly /></div>
          </div>
        </div>
      )}
    </div>
  );
}
