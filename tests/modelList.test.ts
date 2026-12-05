import { describe, expect, it } from 'vitest';
import { modelLabel, modelOffered, offeredModels } from '../src/shared/providers';
import { parseSetup } from '../src/main/workspaceProvider';

const FETCHED = ['deepseek-v4.1-flash-1017', 'deepseek-v4.1-pro', 'deepseek-v3'];
const base = { model: 'deepseek-v4.1-pro' };

describe("a setup's model list", () => {
  it('offers only its own model and the allowed ones, as written, without the provider list', () => {
    const p = { ...base, modelList: { mode: 'allowed' as const, models: ['deepseek-v4.1-flash-1017', 'not-listed'] } };
    expect(offeredModels(p, [])).toEqual(['deepseek-v4.1-pro', 'deepseek-v4.1-flash-1017', 'not-listed']);
    expect(offeredModels(p, FETCHED)).toEqual(['deepseek-v4.1-pro', 'deepseek-v4.1-flash-1017', 'not-listed']);
    expect(modelOffered(p, 'deepseek-v3')).toBe(false);
    expect(modelOffered(p, 'deepseek-v4.1-flash-1017')).toBe(true);
  });

  it('offers everything the provider lists except the removed ones, and its own model even if removed', () => {
    const p = { ...base, modelList: { mode: 'removed' as const, models: ['deepseek-v3', 'deepseek-v4.1-pro'] } };
    expect(offeredModels(p, FETCHED)).toEqual(['deepseek-v4.1-pro', 'deepseek-v4.1-flash-1017']);
    expect(modelOffered(p, 'deepseek-v3')).toBe(false);
    expect(modelOffered(p, 'deepseek-v4.1-pro')).toBe(true);
  });

  it('leaves a profile without one as it was: everything its provider lists', () => {
    expect(offeredModels(base, FETCHED)).toEqual(['deepseek-v4.1-pro', 'deepseek-v4.1-flash-1017', 'deepseek-v3']);
    expect(modelOffered(base, 'anything')).toBe(true);
  });

  it('shows a model under the name given to it, and under its id otherwise', () => {
    const p = { modelAliases: { 'deepseek-v4.1-flash-1017': 'DeepSeek (fast)' } };
    expect(modelLabel(p, 'deepseek-v4.1-flash-1017')).toBe('DeepSeek (fast)');
    expect(modelLabel(p, 'deepseek-v3')).toBe('deepseek-v3');
    expect(modelLabel(p, 'constructor')).toBe('constructor');
    expect(modelLabel(undefined, 'm')).toBe('m');
  });
});

describe('a stored setup', () => {
  const setup = (profile: object) =>
    JSON.stringify({
      v: 1,
      profile: { name: 'Firm', kind: 'anthropic', model: 'm', dataPolicy: '', ...profile },
      apiKey: null,
    });

  it('keeps its model list and names, tidied', () => {
    const { profile } = parseSetup(
      setup({
        modelList: { mode: 'removed', models: [' a ', 'a', '', 'b'] },
        modelAliases: { ' a ': ' Fast ', b: '  ' },
      }),
    );
    expect(profile.modelList).toEqual({ mode: 'removed', models: ['a', 'b'] });
    expect(profile.modelAliases).toEqual({ a: 'Fast' });
  });

  it('drops an empty list of allowed models, and keeps an empty list of removed ones', () => {
    expect(parseSetup(setup({ modelList: { mode: 'allowed', models: [] } })).profile.modelList).toBeUndefined();
    expect(parseSetup(setup({ modelList: { mode: 'removed', models: [] } })).profile.modelList).toEqual({
      mode: 'removed',
      models: [],
    });
    expect(parseSetup(setup({})).profile).not.toHaveProperty('modelAliases');
  });

  it('is refused when its list or names are not in a form this app knows', () => {
    expect(() => parseSetup(setup({ modelList: { mode: 'only', models: [] } }))).toThrow(/not in a form/);
    expect(() => parseSetup(setup({ modelList: ['a'] }))).toThrow(/not in a form/);
    expect(() => parseSetup(setup({ modelAliases: { a: 1 } }))).toThrow(/not in a form/);
  });
});
