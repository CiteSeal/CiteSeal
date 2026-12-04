import type { Api } from '../../shared/types';
import { accessOf, missingKey } from '../../shared/providers';
import { NO_PICTURES } from '../../shared/vision';
import { readPageLabels } from '../forensics/pageLabels';
import { createModelProvider, describeModelError, modelKeyName } from '../models';
import { clientInfo, type ApiContext } from './context';

/**
 * Having a model read the exhibit label on pages of a file that holds several documents, for the review that splits it.
 * What it reads is only returned: a person decides what to do with it.
 */
export function partLabelMethods(
  ctx: Pick<ApiContext, 'deps' | 'secrets' | 'audit' | 'evidence' | 'runs'> & {
    models: Pick<ApiContext['models'], 'learnVision' | 'publicIpFor' | 'profileById'>;
    access: Pick<ApiContext['access'], 'projectFor'>;
  },
): Pick<Api, 'readPartLabels' | 'cancelReadingLabels'> {
  const { deps, secrets, audit, evidence, runs } = ctx;
  const { projectFor } = ctx.access;
  const { learnVision, publicIpFor, profileById } = ctx.models;
  // One reading at a time for a file; the screen's Cancel stops it.
  const reading = new Map<string, AbortController>();
  return {
    async readPartLabels(projectId, evidenceId, profileId, pages) {
      // It changes nothing, but it sends pictures out and spends the person's model: allowed to whoever may split.
      const { project, member } = projectFor(projectId, true);
      const profile = profileById(profileId);
      if (!deps.modelProviderFor && missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) })) {
        throw new Error(
          `${profile.name} has no API key saved on this computer. Add it under Settings › AI models, then try again.`,
        );
      }
      if (reading.has(evidenceId)) throw new Error('The pages of this file are already being read.');
      const controller = new AbortController();
      reading.set(evidenceId, controller);
      const provider = deps.modelProviderFor?.(profile) ?? createModelProvider(profile, secrets);
      const client = (deps.clientInfo ?? clientInfo)();
      try {
        const record = evidence.open(evidenceId, projectId, {
          actor: member.id,
          via: 'read_labels',
          user: { id: member.id, name: member.name },
          client,
          model: {
            profile: profile.name,
            model: profile.model,
            endpoint: profile.baseUrl ?? 'api.anthropic.com',
            access: accessOf(profile),
          },
        });
        const wanted = [...new Set(pages)].sort((a, b) => a - b);
        const job = `read-labels:${evidenceId}`;
        const labels = await readPageLabels(
          { evidence, audit, prepareImage: deps.prepareImage },
          record,
          member.id,
          wanted,
          {
            profile,
            provider,
            signal: controller.signal,
            client: {
              clientIp: client.ip,
              clientHost: client.host,
              clientPublicIp: await publicIpFor(profile, project),
            },
            onPage: (page, done, total) =>
              deps.emit({
                chatId: job,
                type: 'progress',
                done,
                total,
                step: `Reading page ${page}`,
              }),
          },
        );
        // Every page failing for one reason (no connection, a refusal, no picture support) is that reason, not a list.
        const read = labels.filter((l) => !l.failed);
        if (labels.length > 0 && read.length === 0 && !controller.signal.aborted) {
          const why = labels[0].failed ?? 'No page could be read.';
          if (NO_PICTURES.test(why)) learnVision(profile, false);
          throw new Error(why);
        }
        if (read.length > 0) learnVision(profile, true);
        return { labels, by: `${profile.name} · ${profile.model}`, canceled: controller.signal.aborted };
      } catch (err) {
        throw new Error(describeModelError(err), { cause: err });
      } finally {
        reading.delete(evidenceId);
        if (runs.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async cancelReadingLabels(evidenceId) {
      reading.get(evidenceId)?.abort();
    },
  };
}
