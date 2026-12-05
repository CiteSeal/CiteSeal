import type { SpeechModel } from './speechModel';

/**
 * The model that turns passages into the vectors search by meaning compares: BGE small, English, v1.5 (BAAI, MIT
 * licence), as converted to ONNX by Xenova, its 16-bit file: it runs on the graphics processor when
 * there is one, and on the processor otherwise, giving the same vectors either way. Like the speech model it does not ship with the app: it is
 * fetched once, when search by meaning is turned on, and each file is used only if it matches its fingerprint.
 */
export const MEANING_MODEL: SpeechModel = {
  id: 'bge-small-en-v1.5',
  label: 'BGE small English v1.5',
  noun: 'search model',
  repo: 'Xenova/bge-small-en-v1.5',
  revision: 'ea104dacec62c0de699686887e3f920caeb4f3e3',
  files: [
    { path: 'config.json', size: 683, sha256: 'fa73f90bf92c8cace1fbcb709626306f2bdbc9ea3e5b5f94b440df9b6aa56350' },
    {
      path: 'special_tokens_map.json',
      size: 125,
      sha256: 'b6d346be366a7d1d48332dbc9fdf3bf8960b5d879522b7799ddba59e76237ee3',
    },
    {
      path: 'tokenizer.json',
      size: 711396,
      sha256: 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66',
    },
    {
      path: 'tokenizer_config.json',
      size: 366,
      sha256: '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
    },
    {
      path: 'onnx/model_fp16.onnx',
      size: 66749212,
      sha256: '4d76223b73a3fd708f009a93a830a6ed5e536b07c77d3c812ba7b35a4988d767',
    },
  ],
};

/** The model file's number format, part of what a vector was made with. */
export const MEANING_DTYPE = 'fp16';

/** How many numbers each vector has. */
export const MEANING_DIMS = 384;

/** What BGE asks a query to start with, so it is compared with passages as a question; passages have none. */
export const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
