-- Ollama Cloud cutover: new analysis-level rows default to the Ollama Cloud model.
--
-- Existing rows keep their historical Gemini model IDs. `resolveModelId()` in
-- server/utils/ai-config.ts remaps every legacy Gemini ID to the tier's current Ollama
-- model at read time, so no row rewrite is needed — and keeping the stored values means
-- historical usage stays explainable.

ALTER TABLE "LlmAnalysisLevelSettings"
  ALTER COLUMN "modelId" SET DEFAULT 'deepseek-v4.1-flash';
