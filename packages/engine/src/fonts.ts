import { loadFont as loadKantumruy } from "@remotion/google-fonts/KantumruyPro";
import { loadFont as loadInter } from "@remotion/google-fonts/Inter";

/**
 * Fonts are loaded once at module load. @remotion/google-fonts wraps loading in
 * delayRender/continueRender, so no frame is captured before Khmer glyphs are ready.
 */
const kantumruy = loadKantumruy("normal", {
  weights: ["400", "700"],
  subsets: ["khmer", "latin"],
});
const inter = loadInter("normal", { weights: ["400", "600", "700"], subsets: ["latin"] });

export const FONT_KHMER = kantumruy.fontFamily;
export const FONT_LATIN = inter.fontFamily;
/** Khmer first, then Latin, so mixed text ("ជំហាន MCP") uses the right glyphs. */
export const FONT_STACK = `${FONT_KHMER}, ${FONT_LATIN}, "Noto Sans Khmer", sans-serif`;
