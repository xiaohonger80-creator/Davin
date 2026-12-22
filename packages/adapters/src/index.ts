import { hfAdapter } from "./hf";
import type { ToolAdapter } from "./types";

export * from "./types";
export * from "./registry";
export * from "./router";
export * from "./presets";
export { hfAdapter, dims, buildCall, findUrl, classifyError } from "./hf";
export { createMockAdapter, type MockBehaviour } from "./mock";

const adapters = new Map<string, ToolAdapter>([[hfAdapter.id, hfAdapter]]);

/** Adapter by id (registry `adapter:` field). Tests register mocks under the same ids. */
export const getAdapter = (id: string): ToolAdapter | undefined => adapters.get(id);
export const registerAdapter = (a: ToolAdapter) => void adapters.set(a.id, a);

export * from "./recipes";
