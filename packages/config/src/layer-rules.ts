import { ESLint, type Linter } from "eslint";
import tseslint from "typescript-eslint";

/**
 * Layer Code Rules (master prompt §16.6) as ESLint config.
 * Rule 3: deterministic — no Math.random, Date, timers, CSS animations/transitions.
 * Rule 4: media only through Remotion — no fetch/XHR/WebSocket.
 * Rule 8: safe imports only, no eval / new Function.
 */
export const ALLOWED_IMPORTS = ["react", "react/jsx-runtime", "remotion", "zod", "@kvaos/engine/ui"];

const message = (why: string) => `Layer Code Rules: ${why}`;

export const layerRulesConfig: Linter.Config[] = [
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tseslint.parser as Linter.Parser,
      parserOptions: { ecmaFeatures: { jsx: true }, sourceType: "module" },
    },
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: message("use random(seed) from remotion, not Math.random()") },
        { object: "Date", property: "now", message: message("Date.now() is not deterministic; use useCurrentFrame()") },
        { object: "performance", property: "now", message: message("performance.now() is not deterministic") },
        { object: "window", property: "fetch", message: message("no network requests inside layers") },
      ],
      "no-restricted-globals": [
        "error",
        { name: "fetch", message: message("no network requests inside layers") },
        { name: "XMLHttpRequest", message: message("no network requests inside layers") },
        { name: "WebSocket", message: message("no network requests inside layers") },
        { name: "setTimeout", message: message("timers break frame-by-frame rendering") },
        { name: "setInterval", message: message("timers break frame-by-frame rendering") },
        { name: "requestAnimationFrame", message: message("animate with useCurrentFrame(), not rAF") },
        { name: "eval", message: message("eval is not allowed") },
        { name: "localStorage", message: message("no browser storage inside layers") },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "NewExpression[callee.name='Date']", message: message("new Date() is not deterministic") },
        { selector: "NewExpression[callee.name='Function']", message: message("new Function() is not allowed") },
        { selector: "CallExpression[callee.name='Function']", message: message("Function() is not allowed") },
        { selector: "ImportExpression", message: message("dynamic import() is not allowed") },
        {
          selector: "Property[key.name=/^(animation|transition)(Name|Duration|Delay|TimingFunction|Property)?$/]",
          message: message("CSS animation/transition is not allowed; animate with frames"),
        },
        {
          selector: "Property[key.value=/^(animation|transition)/]",
          message: message("CSS animation/transition is not allowed; animate with frames"),
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: `^(?!(${ALLOWED_IMPORTS.map((m) => m.replace(/[/.]/g, "\\$&")).join("|")})$).+`,
              message: message(`only these imports are allowed: ${ALLOWED_IMPORTS.join(", ")}`),
            },
          ],
        },
      ],
    },
  },
];

export type CodeCheckIssue = { line: number; column: number; message: string; rule: string | null };

let eslintSingleton: ESLint | null = null;
const getEslint = () =>
  (eslintSingleton ??= new ESLint({ overrideConfigFile: true, overrideConfig: layerRulesConfig }));

/** Lint one code layer's source. */
export const lintLayerSource = async (source: string, fileName = "layer.tsx"): Promise<CodeCheckIssue[]> => {
  const [result] = await getEslint().lintText(source, { filePath: fileName });
  return (result?.messages ?? []).map((m) => ({
    line: m.line,
    column: m.column,
    message: m.message,
    rule: m.ruleId,
  }));
};
