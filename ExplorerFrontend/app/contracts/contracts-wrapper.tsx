'use client';

import type { ListedContract } from '../lib/listResponses';

import dynamic from 'next/dynamic';
import { Suspense } from 'react';

const ContractsClient = dynamic(() => import('./contracts-client'), {
  ssr: false,
});

interface ContractsWrapperProps {
  initialData: ListedContract[];
  totalContracts: number;
}

export default function ContractsWrapper({
  initialData,
  totalContracts,
}: ContractsWrapperProps): JSX.Element {
  return (
    <Suspense
      fallback={
        <div role="status" aria-label="Loading contracts" className="p-4 space-y-4">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-16 skeleton" />
          ))}
        </div>
      }
    >
      <ContractsClient initialData={initialData} totalContracts={totalContracts} />
    </Suspense>
  );
}
