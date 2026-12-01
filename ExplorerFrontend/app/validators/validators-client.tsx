'use client';

import { isArray, isRecord, InvalidInputError } from '../lib/guards';

import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import config from '../../config';
import type { EpochInfo } from '../types';
import EpochInfoPanel from './components/EpochInfoPanel';
import ValidatorStatsCards from './components/ValidatorStatsCards';
import ValidatorStatusChart from './components/ValidatorStatusChart';
import ValidatorHistoryChart from './components/ValidatorHistoryChart';
import ValidatorTable from './components/ValidatorTable';
import SyncCommitteeCard from './components/SyncCommitteeCard';
import BeaconActivityPanel from './components/BeaconActivityPanel';

interface Validator {
  index: string;
  publicKeyHex: string;
  withdrawalCredentialsHex?: string;
  status: string;
  beaconStatus?: string;
  age: number;
  stakedAmount: string;
  balance?: string;
  inactivityScore?: number;
  isActive: boolean;
}

interface ValidatorWire {
  index: string;
  address?: string | null;
  withdrawalCredentialsHex?: string;
  status: string;
  beaconStatus?: string;
  age: number;
  stakedAmount: string;
  balance?: string;
  inactivityScore?: number;
  isActive: boolean;
}

function isValidatorWire(value: unknown): value is ValidatorWire {
  return (
    isRecord(value) &&
    typeof value.index === 'string' &&
    (value.address === undefined || value.address === null || typeof value.address === 'string') &&
    (value.withdrawalCredentialsHex === undefined ||
      typeof value.withdrawalCredentialsHex === 'string') &&
    typeof value.status === 'string' &&
    (value.beaconStatus === undefined || typeof value.beaconStatus === 'string') &&
    typeof value.age === 'number' &&
    typeof value.stakedAmount === 'string' &&
    (value.balance === undefined || typeof value.balance === 'string') &&
    (value.inactivityScore === undefined || typeof value.inactivityScore === 'number') &&
    typeof value.isActive === 'boolean'
  );
}

interface ValidatorStats {
  totalValidators: number;
  activeCount: number;
  pendingCount: number;
  exitedCount: number;
  slashedCount: number;
  totalStaked: string;
  currentEpoch: string;
}

interface HistoryRecord {
  epoch: string;
  timestamp: number;
  validatorsCount: number;
  activeCount: number;
  totalStaked: string;
}

function isEpochInfo(value: unknown): value is EpochInfo {
  return (
    isRecord(value) &&
    typeof value.headEpoch === 'string' &&
    typeof value.headSlot === 'string' &&
    typeof value.finalizedEpoch === 'string' &&
    typeof value.justifiedEpoch === 'string' &&
    typeof value.slotInEpoch === 'number' &&
    typeof value.timeToNextEpoch === 'number' &&
    typeof value.updatedAt === 'number'
  );
}

function isValidatorStats(value: unknown): value is ValidatorStats {
  return (
    isRecord(value) &&
    typeof value.totalValidators === 'number' &&
    typeof value.activeCount === 'number' &&
    typeof value.pendingCount === 'number' &&
    typeof value.exitedCount === 'number' &&
    typeof value.slashedCount === 'number' &&
    typeof value.totalStaked === 'string' &&
    typeof value.currentEpoch === 'string'
  );
}

function parseHistoryRecords(value: unknown): HistoryRecord[] {
  if (!isRecord(value) || !isArray(value.history)) return [];
  const rows: HistoryRecord[] = [];
  for (const item of value.history) {
    if (
      !isRecord(item) ||
      typeof item.epoch !== 'string' ||
      typeof item.timestamp !== 'number' ||
      typeof item.validatorsCount !== 'number' ||
      typeof item.activeCount !== 'number' ||
      typeof item.totalStaked !== 'string'
    ) {
      continue;
    }
    rows.push({
      epoch: item.epoch,
      timestamp: item.timestamp,
      validatorsCount: item.validatorsCount,
      activeCount: item.activeCount,
      totalStaked: item.totalStaked,
    });
  }
  return rows;
}

// Custom hook for responsive chart dimensions matching page-content (max-w-screen-2xl).
function useViewport() {
  const [viewport, setViewport] = useState({
    width: 1000,
    isMobile: false,
    chartWidth: 460,
    fullChartWidth: 960,
  });

  useEffect(() => {
    const updateViewport = () => {
      const winW = window.innerWidth;
      const isMobile = winW < 640;
      const isLg = winW >= 1024;
      const contentW = Math.min(winW, 1536);
      const pagePad = isLg ? 64 : 32;
      const cardPad = 32;
      const scrollbar = 16;
      const inner = contentW - pagePad - cardPad - scrollbar;
      const fullChartWidth = Math.max(Math.min(inner, 1360), 300);
      const sideBySide = isLg ? (inner - 24) / 2 : inner;
      const chartWidth = Math.max(Math.min(sideBySide, 640), 280);

      setViewport({ width: contentW, isMobile, chartWidth, fullChartWidth });
    };

    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => { window.removeEventListener('resize', updateViewport); };
  }, []);

  return viewport;
}

export default function ValidatorsWrapper(): JSX.Element {
  const [validators, setValidators] = useState<Validator[]>([]);
  const [epochInfo, setEpochInfo] = useState<EpochInfo | null>(null);
  const [stats, setStats] = useState<ValidatorStats | null>(null);
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Use viewport hook for responsive dimensions (SSR-safe)
  const { isMobile, chartWidth, fullChartWidth } = useViewport();

  const fetchData = useCallback(async () => {
    try {
      // Fetch all data in parallel
      const [validatorsRes, epochRes, statsRes, historyRes] = await Promise.all([
        axios.get<unknown>(`${config.handlerUrl}/validators`).catch((err: unknown) => {
          console.error('Failed to fetch validators:', err);
          return { data: { validators: [] } };
        }),
        axios.get<unknown>(`${config.handlerUrl}/epoch`).catch((err: unknown) => {
          console.error('Failed to fetch epoch:', err);
          return { data: null };
        }),
        axios.get<unknown>(`${config.handlerUrl}/validators/stats`).catch((err: unknown) => {
          console.error('Failed to fetch validator stats:', err);
          return { data: null };
        }),
        axios
          .get<unknown>(`${config.handlerUrl}/validators/history?limit=100`)
          .catch((err: unknown) => {
            console.error('Failed to fetch validator history:', err);
            return { data: { history: [] } };
          }),
      ]);

      // The API's `address` field carries the validator's raw ML-DSA-87
      // public key hex, not an account address. Surface it as publicKeyHex
      // (no Q prefix) and pass withdrawalCredentialsHex through when the
      // backend provides it (absent on older cached responses).
      const validatorData = validatorsRes.data;
      if (
        !isRecord(validatorData) ||
        !isArray(validatorData.validators) ||
        !validatorData.validators.every(isValidatorWire)
      ) {
        throw new InvalidInputError('Invalid validators response');
      }
      const processedValidators = validatorData.validators.map((v) => ({
        ...v,
        publicKeyHex: v.address ?? '',
      }));

      setValidators(processedValidators);
      setEpochInfo(isEpochInfo(epochRes.data) ? epochRes.data : null);
      setStats(isValidatorStats(statsRes.data) ? statsRes.data : null);
      setHistory(parseHistoryRecords(historyRes.data));
      setError(null);
    } catch (err) {
      console.error('Error fetching validator data:', err);
      setError('Failed to load validator data. Please try again later.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Defer the initial call so its inner setState() lands outside the
    // synchronous effect body (set-state-in-effect rule).
    const initial = setTimeout(() => {
      void fetchData();
    }, 0);
    const interval = setInterval(() => {
      void fetchData();
    }, 60000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [fetchData]);

  if (error && !validators.length) {
    return (
      <div className="page-content py-4 sm:py-6 lg:py-8 overflow-x-hidden">
        <div className="bg-red-900/20 border border-red-800 rounded-xl p-6 text-center">
          <h2 className="text-xl font-semibold text-error mb-2">Error</h2>
          <p className="text-text-secondary">{error}</p>
          <button
            onClick={() => {
              void fetchData();
            }}
            className="mt-4 px-4 py-2 bg-surface-2 border border-border rounded-lg text-text-secondary hover:border-accent"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page-content py-4 sm:py-6 lg:py-8 overflow-x-hidden">
      {/* Page Header */}
      <div className="mb-6">
        <p className="eyebrow mb-1.5">Consensus Observatory</p>
        <h1 className="section-title mb-1.5">Validators &amp; Beacon Chain</h1>
        <p className="text-sm text-text-secondary">
          Live validator registry, sync committee participation, staking deposits, and consensus withdrawals
        </p>
      </div>

      {/* Epoch Info Panel */}
      <EpochInfoPanel epochInfo={epochInfo} loading={loading} />

      {/* Stats Cards */}
      <ValidatorStatsCards stats={stats} loading={loading} />

      {/* Sync Committee Overview */}
      <SyncCommitteeCard />

      {/* Beacon Chain Activity Feeds */}
      <BeaconActivityPanel />

      {/* Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 mb-6">
        {/* Status Distribution Chart */}
        <div className="card p-3 sm:p-4">
          <h3 className="text-base sm:font-display text-lg font-semibold text-text-primary mb-3 sm:mb-4">
            Status Distribution
          </h3>
          <div className="flex justify-center overflow-hidden">
            {loading ? (
              <div
                role="status"
                className="h-[250px] sm:h-[300px] flex items-center justify-center"
              >
                <div className="animate-pulse text-text-muted">Loading chart...</div>
              </div>
            ) : (
              <ValidatorStatusChart
                activeCount={stats?.activeCount || 0}
                pendingCount={stats?.pendingCount || 0}
                exitedCount={stats?.exitedCount || 0}
                slashedCount={stats?.slashedCount || 0}
                width={Math.min(chartWidth, 350)}
                height={isMobile ? 250 : 300}
              />
            )}
          </div>
        </div>

        {/* Total Staked Chart */}
        <div className="card p-3 sm:p-4 overflow-hidden">
          <h3 className="text-base sm:font-display text-lg font-semibold text-text-primary mb-3 sm:mb-4">
            Total Staked Over Time
          </h3>
          <div className="overflow-x-auto">
            {loading ? (
              <div
                role="status"
                className="h-[250px] sm:h-[300px] flex items-center justify-center"
              >
                <div className="animate-pulse text-text-muted">Loading chart...</div>
              </div>
            ) : (
              <ValidatorHistoryChart
                data={history}
                type="staked"
                width={Math.max(chartWidth - 24, 300)}
                height={isMobile ? 250 : 300}
              />
            )}
          </div>
        </div>
      </div>

      {/* Validator Count History */}
      <div className="card p-3 sm:p-4 mb-6 overflow-hidden">
        <h3 className="text-base sm:font-display text-lg font-semibold text-text-primary mb-3 sm:mb-4">
          Validator Count Over Time
        </h3>
        <div className="overflow-x-auto">
          {loading ? (
            <div role="status" className="h-[200px] sm:h-[250px] flex items-center justify-center">
              <div className="animate-pulse text-text-muted">Loading chart...</div>
            </div>
          ) : (
            <ValidatorHistoryChart
              data={history}
              type="count"
              width={fullChartWidth}
              height={isMobile ? 200 : 250}
            />
          )}
        </div>
      </div>

      {/* Validators Table */}
      <div className="mb-6">
        <h3 className="font-display text-lg font-semibold text-text-primary mb-4">
          All Validators
        </h3>
        <ValidatorTable validators={validators} loading={loading} timing={epochInfo} />
      </div>
    </div>
  );
}
