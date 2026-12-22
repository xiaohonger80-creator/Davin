/** Styles for rendered Markdown (our own content only; see lib/site/markdown.ts). */
export function Prose({ html }: { html: string }) {
  return (
    <div
      className="space-y-4 leading-relaxed [&_a]:text-accent [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:border-warning [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_code]:rounded [&_code]:bg-surface-2 [&_code]:px-1 [&_h1]:text-3xl [&_h1]:font-bold [&_h2]:pt-4 [&_h2]:text-2xl [&_h2]:font-bold [&_h3]:pt-2 [&_h3]:text-lg [&_h3]:font-bold [&_hr]:border-line [&_li]:ml-6 [&_ol]:list-decimal [&_ul]:list-disc"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
