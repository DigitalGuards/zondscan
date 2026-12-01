'use client';

import { isArray, isOneOf, isRecord } from '../lib/guards';

import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent, SyntheticEvent } from 'react';
import axios, { AxiosError } from 'axios';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import config from '../../config';
import {
  classifyVerificationJobArtifact,
  type VerificationJobArtifactInput,
  type VerificationJobPayload,
  type VerificationJobResult,
  type VerificationJobTarget,
} from '../lib/verificationJobArtifact';
import {
  parseStandardJsonInput,
  primarySourceCandidates,
  standardJsonFormFields,
  type StandardJsonInput,
} from './standardJsonInput';
import { buildVerifyRequestBody } from './verifyRequest';

interface CompilerBuild {
  buildId: string;
  language: string;
  default?: boolean;
}

interface CompilerInfo {
  language: string;
  buildId: string;
  default?: string;
  compilers?: CompilerBuild[];
}

interface VerifyEnqueueResponse {
  jobId: string;
  status: string;
  address: string;
  alreadyVerified?: boolean;
}

interface VerificationJob extends VerificationJobArtifactInput {
  jobId: string;
  status: 'pending' | 'compiling' | 'success' | 'failed';
  error?: string;
  address: string;
  target?: VerificationJobTarget;
  payload?: VerificationJobPayload;
  result?: VerificationJobResult;
}

const JOB_STATUSES = ['pending', 'compiling', 'success', 'failed'] as const;

function parseCompilerInfo(raw: unknown): CompilerInfo | null {
  if (!isRecord(raw) || typeof raw.language !== 'string' || typeof raw.buildId !== 'string') {
    return null;
  }
  const compilers: CompilerBuild[] | undefined = isArray(raw.compilers)
    ? raw.compilers.flatMap((item) =>
        isRecord(item) && typeof item.buildId === 'string' && typeof item.language === 'string'
          ? [
              {
                buildId: item.buildId,
                language: item.language,
                default: typeof item.default === 'boolean' ? item.default : undefined,
              },
            ]
          : []
      )
    : undefined;
  return {
    language: raw.language,
    buildId: raw.buildId,
    default: typeof raw.default === 'string' ? raw.default : undefined,
    compilers,
  };
}

function parseVerificationJob(raw: unknown): VerificationJob | null {
  if (
    !isRecord(raw) ||
    typeof raw.jobId !== 'string' ||
    !isOneOf(raw.status, JOB_STATUSES) ||
    typeof raw.address !== 'string'
  ) {
    return null;
  }
  return {
    jobId: raw.jobId,
    status: raw.status,
    error: typeof raw.error === 'string' ? raw.error : undefined,
    address: raw.address,
    target: isRecord(raw.target) ? raw.target : undefined,
    payload: isRecord(raw.payload) ? raw.payload : undefined,
    result: isRecord(raw.result) ? raw.result : undefined,
  };
}

function parseVerifyEnqueueResponse(raw: unknown): VerifyEnqueueResponse | null {
  if (!isRecord(raw) || typeof raw.address !== 'string') return null;
  return {
    jobId: typeof raw.jobId === 'string' ? raw.jobId : '',
    status: typeof raw.status === 'string' ? raw.status : 'pending',
    address: raw.address,
    alreadyVerified: typeof raw.alreadyVerified === 'boolean' ? raw.alreadyVerified : undefined,
  };
}

const COMMON_LICENSES = [
  'MIT',
  'GPL-3.0',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Unlicense',
  'No license',
];

/**
 * Client-side verify-contract form. Posts to /contract/verify and polls
 * /contract/verify/:jobId until terminal. The compiler-version selector is
 * populated from /contract/compiler-info; the user picks which configured
 * Hyperion build to compile against (defaulting to the backend's default
 * build). The byte-match only succeeds against the exact build the contract
 * was deployed with, so offering the real list is what lets authors verify.
 */
export default function VerifyContractClient(): JSX.Element {
  const searchParams = useSearchParams();
  const prefillAddress = searchParams.get('address') ?? '';

  const [address, setAddress] = useState(prefillAddress);
  const [contractName, setContractName] = useState('');
  const [sourceCode, setSourceCode] = useState('');
  const [primarySourcePath, setPrimarySourcePath] = useState('');
  const [importsText, setImportsText] = useState('');
  const [optimizerEnabled, setOptimizerEnabled] = useState(false);
  const [optimizerRuns, setOptimizerRuns] = useState(200);
  const [viaIR, setViaIR] = useState(false);
  const [evmVersion, setEvmVersion] = useState('');
  const [constructorArgs, setConstructorArgs] = useState('');
  const [license, setLicense] = useState('MIT');

  const [standardJson, setStandardJson] = useState<StandardJsonInput | null>(null);
  const [standardJsonError, setStandardJsonError] = useState<string | null>(null);
  const [standardJsonPrimary, setStandardJsonPrimary] = useState('');

  const [compilerInfo, setCompilerInfo] = useState<CompilerInfo | null>(null);
  const [compilerErr, setCompilerErr] = useState<string | null>(null);
  const [selectedBuild, setSelectedBuild] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [job, setJob] = useState<VerificationJob | null>(null);
  const [alreadyVerified, setAlreadyVerified] = useState<string | null>(null);

  // Fetch the available compiler builds once on mount and preselect the
  // backend's default. If the backend doesn't expose them (503), surface
  // that as a banner, submitting in that state will just 503 from the
  // backend.
  useEffect(() => {
    let cancelled = false;
    axios
      .get<unknown>(`${config.handlerUrl}/contract/compiler-info`)
      .then((r) => {
        if (cancelled) return;
        const parsed = parseCompilerInfo(r.data);
        if (!parsed) {
          setCompilerErr('Invalid compiler info response');
          return;
        }
        setCompilerInfo(parsed);
        setSelectedBuild(parsed.default || parsed.buildId || '');
      })
      .catch((e: unknown) => {
        if (!cancelled) setCompilerErr(extractAxiosError(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Available builds, tolerant of an older single-build backend that only
  // returns { language, buildId } (no `compilers` array).
  const compilerBuilds: CompilerBuild[] = useMemo(() => {
    if (!compilerInfo) return [];
    if (compilerInfo.compilers && compilerInfo.compilers.length > 0) {
      return compilerInfo.compilers;
    }
    return [{ buildId: compilerInfo.buildId, language: compilerInfo.language, default: true }];
  }, [compilerInfo]);

  const isTerminal = job?.status === 'success' || job?.status === 'failed';
  const jobArtifactStatus = job ? classifyVerificationJobArtifact(job) : null;
  const trustedSuccess = job?.status === 'success' && jobArtifactStatus === 'digest-backed';
  const invalidSuccess = job?.status === 'success' && jobArtifactStatus !== 'digest-backed';

  // Poll the job to terminal. Depend on the stable jobId (not the whole
  // job object) so setJob() inside the poller doesn't restart the timer
  //, without this the effective cadence drifts between 1.5–3s as the
  // interval re-arms after every response.
  const jobId = job?.jobId;
  useEffect(() => {
    if (!jobId || isTerminal) return;
    const controller = new AbortController();
    const id = setInterval(() => {
      void (async () => {
        try {
          const r = await axios.get<unknown>(`${config.handlerUrl}/contract/verify/${jobId}`, {
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          const parsed = parseVerificationJob(r.data);
          if (parsed) setJob(parsed);
        } catch (e) {
          if (controller.signal.aborted) return;
          setJob((j) => (j ? { ...j, status: 'failed', error: extractAxiosError(e) } : j));
        }
      })();
    }, 1500);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [jobId, isTerminal]);

  // Fill the source and compiler fields from one primary source of a loaded
  // standard JSON input. Every other source becomes an import under its own
  // path, so the tree the backend compiles matches the deployer's build.
  const applyStandardJsonPrimary = (input: StandardJsonInput, path: string) => {
    setStandardJsonPrimary(path);
    const fields = standardJsonFormFields(input, path);
    if (!fields) return;
    setSourceCode(fields.sourceCode);
    setPrimarySourcePath(fields.primarySourcePath);
    setImportsText(
      Object.keys(fields.imports).length > 0 ? JSON.stringify(fields.imports, null, 2) : ''
    );
    if (!contractName.trim() && fields.contractNameSuggestion) {
      setContractName(fields.contractNameSuggestion);
    }
  };

  const handleStandardJsonFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setStandardJsonError(null);
    setStandardJson(null);
    setStandardJsonPrimary('');
    if (!file) return;

    let text: string;
    try {
      text = await file.text();
    } catch (e) {
      setStandardJsonError('Could not read the file: ' + (e instanceof Error ? e.message : String(e)));
      return;
    }
    const result = parseStandardJsonInput(text);
    if (!result.ok) {
      setStandardJsonError(result.error);
      return;
    }
    setStandardJson(result.input);
    setOptimizerEnabled(result.input.optimizerEnabled);
    setOptimizerRuns(result.input.optimizerRuns);
    setViaIR(result.input.viaIR);
    const candidates = primarySourceCandidates(result.input);
    if (candidates.length === 1) {
      applyStandardJsonPrimary(result.input, candidates[0]);
    }
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError(null);
    setAlreadyVerified(null);
    setJob(null);

    const request = buildVerifyRequestBody({
      address,
      contractName,
      sourceCode,
      primarySourcePath,
      importsText,
      selectedBuild,
      optimizerEnabled,
      optimizerRuns,
      viaIR,
      evmVersion,
      constructorArgs,
      license,
    });
    if (!request.ok) {
      setSubmitError(request.error);
      return;
    }

    setSubmitting(true);
    try {
      const resp = await axios.post<unknown>(
        `${config.handlerUrl}/contract/verify`,
        request.body
      );
      const parsed = parseVerifyEnqueueResponse(resp.data);
      if (!parsed) {
        setSubmitError('Unexpected verification response');
        return;
      }
      if (parsed.alreadyVerified) {
        setAlreadyVerified(parsed.address);
      } else {
        setJob({ jobId: parsed.jobId, status: 'pending', address: parsed.address });
      }
    } catch (e) {
      setSubmitError(extractAxiosError(e));
    } finally {
      setSubmitting(false);
    }
  };

  const compilerBanner = useMemo(() => {
    if (compilerErr) {
      return (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 text-red-300 text-xs md:text-sm p-3">
          Verification is not available right now (compiler-info: {compilerErr}).
        </div>
      );
    }
    return null;
  }, [compilerErr]);

  return (
    <div className="space-y-3 md:space-y-4">
      {compilerBanner}

      {alreadyVerified && (
        <div className="rounded-lg border border-green-500/40 bg-green-500/10 text-green-300 text-xs md:text-sm p-3">
          This contract is already verified.{' '}
          <Link href={`/address/${alreadyVerified}`} className="underline">
            Go to address page →
          </Link>
        </div>
      )}

      {job && (
        <div
          className={`rounded-lg border p-3 text-xs md:text-sm ${
            trustedSuccess
              ? 'border-green-500/40 bg-green-500/10 text-green-300'
              : invalidSuccess
                ? 'border-red-500/40 bg-red-500/10 text-red-300'
                : job.status === 'failed'
                  ? 'border-red-500/40 bg-red-500/10 text-red-300'
                  : 'border-border bg-card-gradient text-text-secondary'
          }`}
        >
          <div className="font-medium">
            {job.status === 'pending' && 'Queued…'}
            {job.status === 'compiling' && 'Compiling + matching bytecode…'}
            {trustedSuccess && 'Verified ✓'}
            {invalidSuccess && 'Verification result integrity check failed'}
            {job.status === 'failed' && 'Verification failed'}
          </div>
          {trustedSuccess && (
            <div className="mt-1">
              <Link href={`/address/${job.address}`} className="underline">
                View verified contract →
              </Link>
            </div>
          )}
          {invalidSuccess && (
            <p className="mt-1">
              The successful job response fails the deployment-bound artifact integrity check.
              Refresh after the backend record is repaired.
            </p>
          )}
          {trustedSuccess && typeof job.result?.artifactDigest === 'string' && (
            <div className="mt-2 break-all font-mono text-[11px] opacity-80">
              Artifact: {job.result.artifactDigest}
            </div>
          )}
          {job.error && (
            <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-[11px] opacity-80">
              {job.error}
            </pre>
          )}
        </div>
      )}

      {submitError && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 text-red-300 text-xs md:text-sm p-3">
          {submitError}
        </div>
      )}

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-3 md:space-y-4"
      >
        {compilerBuilds.length > 0 && (
          <Field
            label="Compiler"
            hint="Pick the Hyperion build your contract was compiled with - the byte-match only succeeds against that exact build."
          >
            {compilerBuilds.length === 1 ? (
              <div className="form-input font-mono text-xs break-all bg-transparent">
                {compilerBuilds[0].language} {compilerBuilds[0].buildId}
              </div>
            ) : (
              <select
                value={selectedBuild}
                onChange={(e) => { setSelectedBuild(e.target.value); }}
                disabled={submitting}
                className="form-input font-mono text-xs"
              >
                {compilerBuilds.map((b) => (
                  <option key={b.buildId} value={b.buildId}>
                    {b.language} {b.buildId}
                    {b.default ? ' (default)' : ''}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}

        <Field
          label="Standard JSON input (optional)"
          hint="Load the JSON file your deploy script passed to hypc --standard-json. Its source paths, optimizer settings, and viaIR flag fill the form below."
        >
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleStandardJsonFile(e)}
            disabled={submitting}
            aria-label="Standard JSON input file"
            className="form-input text-xs"
          />
          {standardJsonError && (
            <div role="alert" className="mt-2 text-xs text-red-300">
              {standardJsonError}
            </div>
          )}
          {standardJson && (
            <div className="mt-2 space-y-2">
              <label className="block text-xs text-text-secondary">
                Primary source
                <select
                  value={standardJsonPrimary}
                  onChange={(e) => {
                    applyStandardJsonPrimary(standardJson, e.target.value);
                  }}
                  disabled={submitting}
                  className="form-input font-mono text-xs mt-1"
                >
                  <option value="" disabled>
                    Choose the file that declares the contract
                  </option>
                  {primarySourceCandidates(standardJson).map((path) => (
                    <option key={path} value={path}>
                      {path}
                    </option>
                  ))}
                </select>
              </label>
              <div className="text-[11px] text-text-muted">
                {Object.keys(standardJson.sources).length} source files loaded.
              </div>
              {standardJson.warnings.length > 0 && (
                <ul className="list-disc pl-4 text-[11px] text-warning">
                  {standardJson.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Field>

        <Field label="Contract address (Q…)">
          <input
            required
            value={address}
            onChange={(e) => { setAddress(e.target.value); }}
            placeholder="Q…"
            className="form-input font-mono"
          />
        </Field>

        <Field label="Contract name" hint="Must match a contract declared in the source.">
          <input
            required
            value={contractName}
            onChange={(e) => { setContractName(e.target.value); }}
            placeholder="e.g. SimpleERC721"
            className="form-input"
          />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
          <Field label="Optimizer">
            <label className="flex items-center gap-2 text-sm text-text-primary">
              <input
                type="checkbox"
                checked={optimizerEnabled}
                onChange={(e) => { setOptimizerEnabled(e.target.checked); }}
                className="form-checkbox"
              />
              Enabled
            </label>
          </Field>
          <Field label="Via IR">
            <label className="flex items-center gap-2 text-sm text-text-primary">
              <input
                type="checkbox"
                checked={viaIR}
                onChange={(e) => {
                  setViaIR(e.target.checked);
                }}
                className="form-checkbox"
              />
              Compile via IR
            </label>
          </Field>
          <Field label="Optimizer runs">
            <input
              type="number"
              min={0}
              value={optimizerRuns}
              onChange={(e) => { setOptimizerRuns(Number(e.target.value)); }}
              disabled={!optimizerEnabled}
              className="form-input"
            />
          </Field>
          <Field label="License">
            <select
              value={license}
              onChange={(e) => { setLicense(e.target.value); }}
              className="form-input"
            >
              {COMMON_LICENSES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="EVM version (optional)">
          <input
            value={evmVersion}
            onChange={(e) => { setEvmVersion(e.target.value); }}
            placeholder="e.g. shanghai"
            className="form-input"
          />
        </Field>

        <Field
          label="Primary source path (optional)"
          hint="Repo-relative path the contract was compiled under, e.g. contracts/core/MyContract.hyp. Leave empty to compile it as <Contract name>.hyp at the root."
        >
          <input
            value={primarySourcePath}
            onChange={(e) => {
              setPrimarySourcePath(e.target.value);
            }}
            placeholder="contracts/core/MyContract.hyp"
            className="form-input font-mono text-xs"
          />
        </Field>

        <Field
          label="Source code (primary file)"
          hint="The .hyp file that declares the contract. Every other file goes in the Imports field below."
        >
          <textarea
            required
            value={sourceCode}
            onChange={(e) => { setSourceCode(e.target.value); }}
            rows={14}
            placeholder="// SPDX-License-Identifier: MIT&#10;pragma hyperion ^0.0.2;&#10;contract MyContract { … }"
            className="form-input font-mono text-xs"
          />
        </Field>

        <Field
          label="Imports (optional)"
          hint='JSON object mapping each repo-relative source path to its contents, in the same tree as the primary source path. Example: {"contracts/lib/Context.hyp": "...source..."}'
        >
          <textarea
            value={importsText}
            onChange={(e) => { setImportsText(e.target.value); }}
            rows={6}
            placeholder='{"Context.hyp": "// SPDX-License-Identifier: MIT&#10;pragma hyperion ^0.0.2;&#10;abstract contract Context { … }"}'
            className="form-input font-mono text-xs"
          />
        </Field>

        <Field label="Constructor arguments (optional)" hint="Hex-encoded ABI tuple for reference.">
          <input
            value={constructorArgs}
            onChange={(e) => { setConstructorArgs(e.target.value); }}
            placeholder="0x…"
            className="form-input font-mono text-xs"
          />
        </Field>

        <button
          type="submit"
          disabled={submitting || job?.status === 'pending' || job?.status === 'compiling'}
          className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-accent text-background text-sm font-medium hover:bg-accent-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting ? 'Submitting…' : 'Verify & Publish'}
        </button>
      </form>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-xs md:text-sm text-text-secondary mb-1">{label}</div>
      {children}
      {hint && <div className="text-[11px] text-text-muted mt-1">{hint}</div>}
    </div>
  );
}

function extractAxiosError(e: unknown): string {
  if (e instanceof AxiosError) {
    const d: unknown = e.response?.data;
    if (isRecord(d)) {
      if (typeof d.error === 'string' && d.error) return d.error;
      if (typeof d.message === 'string' && d.message) return d.message;
    }
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}
