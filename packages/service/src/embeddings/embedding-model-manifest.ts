import { EMBEDDING_MODEL_ID } from "@collector/core";

export type EmbeddingModelFile = {
  /** Path inside the model repository, `/`-separated. */
  path: string;
  size: number;
  sha256: string;
};

export type EmbeddingModelManifest = {
  modelId: string;
  revision: string;
  files: readonly EmbeddingModelFile[];
};

/** Must match EMBEDDING_MODEL_REVISION (scripts/assert-toolchain-freshness.test.mjs). */
export const EMBEDDING_MANIFEST_REVISION =
  "2c4055b12046f11709e9df2c122e59ffbdc2f900";

/** fp32 weights and tokenizer files required by Transformers.js. */
export const EMBEDDING_MODEL_MANIFEST: EmbeddingModelManifest = {
  modelId: EMBEDDING_MODEL_ID,
  revision: EMBEDDING_MANIFEST_REVISION,
  files: [
    {
      path: "config.json",
      size: 673,
      sha256:
        "05b570bff786faa5c4604152aa16f19f77ed6dfc31e47dd0f3dd987078693ac7",
    },
    {
      path: "tokenizer_config.json",
      size: 496,
      sha256:
        "3f5961b9ac86288cccdb97f32fb848d6187c78e1603958c53f3ea1f296b7d8a2",
    },
    {
      path: "tokenizer.json",
      size: 17_082_913,
      sha256:
        "b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441",
    },
    {
      path: "onnx/model.onnx",
      size: 470_268_510,
      sha256:
        "185ae63f47e17a7e8d30d0e6a3cde6a6e4b79bc5b81666ecffc279a6856ca113",
    },
  ],
};
