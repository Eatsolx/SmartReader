import { describe, it, expect } from 'vitest';
import { parseWorkspace, afterClosing } from '../../src/lib/state/workspace';
import type { DocumentTab } from '../../src/lib/state/workspace';

const tab = (key: string): DocumentTab => ({ key, name: `${key}.pdf`, fingerprint: key });
describe('document workspace recovery', () => {
  it('retains independent documents and the library location', () => {
    const state = parseWorkspace(
      JSON.stringify({ version: 1, active: 'library', tabs: [tab('native:abc'), tab('native:def')] }),
    );
    expect(state.active).toBe('library');
    expect(state.tabs).toHaveLength(2);
  });
  it('rejects path-shaped keys and corrupt or unsupported records', () => {
    expect(parseWorkspace('broken').tabs).toEqual([]);
    expect(parseWorkspace(JSON.stringify({ version: 9, tabs: [tab('native:abc')] })).tabs).toEqual([]);
    expect(
      parseWorkspace(
        JSON.stringify({ version: 1, active: '/etc/passwd', tabs: [tab('/etc/passwd'), tab('native:abc')] }),
      ).tabs.map((t) => t.key),
    ).toEqual(['native:abc']);
  });
  it('deduplicates identities, bounds recovery and does not confuse equal names', () => {
    const tabs = [tab('native:abc'), { ...tab('native:def'), name: 'native:abc.pdf' }, tab('native:abc')];
    expect(parseWorkspace(JSON.stringify({ version: 1, active: 'native:abc', tabs })).tabs).toHaveLength(2);
  });
  it('closing chooses an adjacent document or the library without deleting records', () => {
    const tabs = [tab('native:abc'), tab('native:def'), tab('native:ghi')];
    expect(afterClosing(tabs, 'native:def')).toBe('native:ghi');
    expect(afterClosing(tabs, 'native:ghi')).toBe('native:def');
    expect(afterClosing([tabs[0]], 'native:abc')).toBe('library');
    expect(tabs).toHaveLength(3);
  });
});
