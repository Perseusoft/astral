import { describe, expect, it } from 'vitest';
import { updatedMessageKey } from './agent-files';
import en from '../i18n/en';
import es from '../i18n/es';

describe('agent files notices (#167)', () => {
  it('picks the sentence by what changed', () => {
    expect(updatedMessageKey({ skills: true, instructions: false })).toBe('agent_files.updated.skills');
    expect(updatedMessageKey({ skills: false, instructions: true })).toBe('agent_files.updated.instructions');
    expect(updatedMessageKey({ skills: true, instructions: true })).toBe('agent_files.updated.both');
  });

  it('has every notice string in English and Spanish, with the version placeholder', () => {
    for (const key of [
      'agent_files.updated.skills', 'agent_files.updated.instructions', 'agent_files.updated.both', 'agent_files.updated.failed',
      'agent_files.updated.title', 'agent_files.outdated.title', 'agent_files.outdated.body', 'agent_files.outdated.update',
      'agent_files.outdated.busy', 'agent_files.outdated.failed', 'agent_files.dismiss',
      'devmcp.auto_update_agent_files.title', 'devmcp.auto_update_agent_files.desc',
    ]) {
      expect((en as Record<string, string>)[key], `en ${key}`).toBeTruthy();
      expect((es as Record<string, string>)[key], `es ${key}`).toBeTruthy();
    }
    expect(en['agent_files.updated.skills']).toContain('{version}');
    expect(es['agent_files.updated.skills']).toContain('{version}');
  });
});
