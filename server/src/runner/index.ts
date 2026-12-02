import { CliRunner } from './cliRunner.ts';
import { MockRunner, type MockScript } from './mockRunner.ts';
import { SdkRunner } from './sdkRunner.ts';
import type { AgentRunner, RunnerKind } from './types.ts';

export function createRunners(mockScripts: Record<string, MockScript>): Record<RunnerKind, AgentRunner> {
  return { cli: new CliRunner(), sdk: new SdkRunner(), mock: new MockRunner(mockScripts) };
}
