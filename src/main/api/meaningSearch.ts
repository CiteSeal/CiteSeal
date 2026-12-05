import type { Api, MeaningSearchState } from '../../shared/types';
import { MEANING_MODEL } from '../meaningModel';
import { downloadSpeechModel, modelBytes, speechModelPresent } from '../speechModel';
import type { ApiContext } from './context';

/** Search by meaning, set on this computer: whether it is on, how far its documents have got, turning it on and off. */
export function meaningSearchMethods(
  ctx: Pick<ApiContext, 'deps' | 'store' | 'audit' | 'db'> & {
    storage: Pick<ApiContext['storage'], 'meaning'>;
    access: Pick<ApiContext['access'], 'me'>;
  },
): Pick<Api, 'meaningSearch' | 'setMeaningSearch'> {
  const { deps, store, audit, db } = ctx;
  const { meaning } = ctx.storage;
  const { me } = ctx.access;
  let downloading: Promise<void> | null = null;

  const state = (): MeaningSearchState => {
    const s = meaning.status();
    return {
      available: Boolean(deps.meaning),
      on: db.settings.meaningSearch === true,
      modelReady: Boolean(deps.meaning) && speechModelPresent(deps.meaning!.modelDir, MEANING_MODEL),
      model: MEANING_MODEL.label,
      bytes: modelBytes(MEANING_MODEL),
      documents: s.documents,
      total: s.total,
      passages: s.passages,
      working: s.working,
    };
  };

  return {
    async meaningSearch() {
      me();
      return state();
    },

    async setMeaningSearch(on) {
      const member = me();
      if (!deps.meaning) throw new Error('Search by meaning cannot be used in this session.');
      if (on && !speechModelPresent(deps.meaning.modelDir, MEANING_MODEL)) {
        // Two screens asking at once share the one download.
        downloading ??= downloadSpeechModel(deps.meaning.modelDir, {
          model: MEANING_MODEL,
          fetch: deps.meaning.fetch ?? ((url, init) => fetch(url, init)),
          onProgress: (done, total) =>
            deps.emit({ chatId: 'meaning-model', type: 'progress', done, total, step: 'Downloading the search model' }),
        })
          .then(() => {
            audit.append({
              actor: member.id,
              projectId: null,
              action: 'search.model_download',
              detail: {
                model: MEANING_MODEL.label,
                source: `huggingface.co/${MEANING_MODEL.repo}`,
                revision: MEANING_MODEL.revision,
                bytes: modelBytes(MEANING_MODEL),
                files: MEANING_MODEL.files.map((f) => ({ path: f.path, sha256: f.sha256 })),
              },
            });
          })
          .finally(() => {
            downloading = null;
          });
        await downloading;
      }
      if ((db.settings.meaningSearch === true) === on) return state();
      db.settings.meaningSearch = on;
      store.save();
      audit.append({
        actor: member.id,
        projectId: null,
        action: on ? 'search.meaning_on' : 'search.meaning_off',
        detail: {},
      });
      if (on) meaning.kick();
      else meaning.clear();
      return state();
    },
  };
}
