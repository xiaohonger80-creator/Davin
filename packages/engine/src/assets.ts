/**
 * Media sources in Composition JSON use "asset:<path>" (a file in the project's asset
 * store) or a full http(s) URL. The host decides the base URL: the render worker serves
 * the storage folder over a local HTTP server, the web app serves /api/files.
 */
export const resolveSrc = (src: string | undefined, assetBaseUrl: string): string => {
  if (!src) return "";
  if (src.startsWith("asset:")) {
    const path = src.slice("asset:".length).replace(/^\/+/, "");
    return `${assetBaseUrl.replace(/\/+$/, "")}/${path.split("/").map(encodeURIComponent).join("/")}`;
  }
  return src;
};
