import { transform } from "esbuild";
import { lintLayerSource, type CodeCheckIssue } from "@kvaos/config";

export type CompileResult =
  | { ok: true; code: string; issues: [] }
  | { ok: false; code: null; issues: CodeCheckIssue[] };

/**
 * code_check + compile for one code layer (master prompt §16.7 steps 1–2):
 *   1. Layer Code Rules lint (determinism, network, imports)
 *   2. esbuild transform TSX -> CommonJS (the engine evaluates it with a safe require shim)
 * Type checking and still-frame checks run in the agent loop (Phase 2).
 */
export const compileLayer = async (source: string, fileName: string): Promise<CompileResult> => {
  const issues = await lintLayerSource(source, fileName.endsWith(".tsx") ? fileName : `${fileName}.tsx`);
  if (issues.length) return { ok: false, code: null, issues };
  try {
    const out = await transform(source, {
      loader: "tsx",
      format: "cjs",
      jsx: "automatic",
      target: "es2020",
      sourcefile: fileName,
    });
    return { ok: true, code: out.code, issues: [] };
  } catch (err) {
    const e = err as { errors?: Array<{ text: string; location?: { line: number; column: number } }> };
    return {
      ok: false,
      code: null,
      issues: (e.errors ?? [{ text: String(err) }]).map((x) => ({
        line: x.location?.line ?? 0,
        column: x.location?.column ?? 0,
        message: x.text,
        rule: "syntax",
      })),
    };
  }
};

/** Compile every "layers/*.tsx" component the doc references. */
export const compileProjectLayers = async (
  components: string[],
  readSource: (path: string) => Promise<string>,
): Promise<{ compiled: Record<string, string>; errors: Record<string, CodeCheckIssue[]> }> => {
  const compiled: Record<string, string> = {};
  const errors: Record<string, CodeCheckIssue[]> = {};
  for (const c of new Set(components.filter((x) => !x.startsWith("builtin:")))) {
    const r = await compileLayer(await readSource(c), c);
    if (r.ok) compiled[c] = r.code;
    else errors[c] = r.issues;
  }
  return { compiled, errors };
};
