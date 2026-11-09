// Types of what `astral-test` prints: `list --json` and the NDJSON events of
// `run --reporter json` (schemaVersion 1). Mirrors crates/astral-test/src/
// events.rs and list.rs; see docs/Astral_Test_Runner.md. Additive fields keep
// the schema version, so every field we do not strictly need is optional.

export const SUPPORTED_SCHEMA_VERSION = 1;

// ---------------------------------------------------------------- list --json

export interface ListedEnv {
  name: string;
  baseUrl: string;
  protected: boolean;
}

export interface ListedCollection {
  id: string;
  name: string;
  /** Saved test ids, in run order. */
  tests: string[];
}

export interface ListedTest {
  id: string;
  name: string;
  ticket?: string | null;
  /** A config env name or a base URL. */
  env?: string | null;
  credentials?: string[];
  readOnly: boolean;
  record?: string | null;
  /** Absolute path of the `.astral.js` file. */
  file: string;
  steps?: string[];
  collections?: string[];
  warnings?: string[];
}

export interface Listing {
  schemaVersion: number;
  project: { root: string; name: string };
  defaultEnv?: string | null;
  envs: ListedEnv[];
  collections: ListedCollection[];
  tests: ListedTest[];
  invalid?: { file: string; error: string }[];
  configWarnings?: string[];
}

// --------------------------------------------------------------- NDJSON events

export type TestStatus = 'passed' | 'failed' | 'skipped' | 'error';
export type StepStatus = 'passed' | 'failed';
export type FailureKind = 'assertion' | 'action' | 'script' | 'timeout' | 'config' | 'engine' | 'stopped';

export interface Envelope {
  schemaVersion: number;
  ts: number;
}

export interface RunStartEvent extends Envelope {
  type: 'run_start';
  runner?: { name: string; version: string };
  project?: { root: string; name: string };
  env?: { name: string; baseUrl: string; protected: boolean };
  engine?: { kind: string; product: string; launched: boolean; binary?: string; startMs: number; screenshots: boolean };
  tests: string[];
  out?: string;
}

export interface TestStartEvent extends Envelope {
  type: 'test_start';
  testId: string;
  name: string;
  file?: string;
  ticket?: string;
  index?: number;
  total?: number;
}

export interface StepStartEvent extends Envelope {
  type: 'step_start';
  testId: string;
  step: number;
  name: string;
}

export interface StepEndEvent extends Envelope {
  type: 'step_end';
  testId: string;
  step: number;
  name: string;
  status: StepStatus;
  durationMs: number;
  error?: string;
}

export interface Failure {
  kind: FailureKind;
  message: string;
  step?: number;
  stepName?: string;
  assertion?: string;
  expected?: string;
  actual?: string;
  target?: string;
  url?: string;
  title?: string;
  domExcerpt?: string;
  console?: { level: string; text: string; source?: string }[];
  errors?: { kind: string; message: string; count: number; at?: string }[];
  failingRequests?: { method: string; url: string; status?: number }[];
  screenshot?: string;
  domSnapshot?: string;
  hint?: string;
}

export interface StepBrief {
  step: number;
  name: string;
  status: StepStatus;
  durationMs: number;
  error?: string;
}

export interface TestEndEvent extends Envelope {
  type: 'test_end';
  testId: string;
  name: string;
  status: TestStatus;
  durationMs: number;
  steps: StepBrief[];
  failure?: Failure;
  skipReason?: string;
  reportDir?: string;
  reportJson?: string;
  reportHtml?: string;
  warnings?: string[];
}

export interface RunEndEvent extends Envelope {
  type: 'run_end';
  status: 'passed' | 'failed' | 'error';
  exitCode: number;
  totals: { tests: number; passed: number; failed: number; skipped: number; errors: number };
  durationMs: number;
  out?: string;
  junit?: string;
  error?: { kind: 'usage' | 'config' | 'engine'; message: string; hint?: string };
}

export type RunEvent = RunStartEvent | TestStartEvent | StepStartEvent | StepEndEvent | TestEndEvent | RunEndEvent;
