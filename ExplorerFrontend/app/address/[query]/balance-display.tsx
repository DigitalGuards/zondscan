'use client';

import { formatAmount } from '../../lib/helpers';
import { STAKING_QUANTA } from '../../lib/constants';
import type { BalanceDisplayProps } from '@/app/types';
import Badge from '../../components/Badge';

export default function BalanceDisplay({ balance }: BalanceDisplayProps): JSX.Element {
  const [formattedBalance, unit] = formatAmount(balance);

  return (
    <div className="kpi-tile relative overflow-hidden p-4 md:p-5">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h2 className="kpi-label">Balance</h2>
        {balance > STAKING_QUANTA && (
          <Badge variant="quantum" dot>Qualified for Staking</Badge>
        )}
      </div>
      <div className="flex items-baseline flex-wrap gap-2">
        <span className="kpi-value break-all">{formattedBalance}</span>
        <span className="text-xs sm:text-sm font-medium text-text-muted">{unit}</span>
      </div>
    </div>
  );
}
