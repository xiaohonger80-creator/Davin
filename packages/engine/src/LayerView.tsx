import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import type { Layer } from "@kvaos/shared";
import { layerStyle } from "./animation";
import { CaptionLayer, GradientLayer, ImageLayer, ShapeLayer, TextLayer, VideoLayer } from "./builtins";
import { resolveLayerModule } from "./registry";

class LayerErrorBoundary extends React.Component<
  { layerId: string; children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) return <LayerError id={this.props.layerId} message={this.state.error.message} />;
    return this.props.children;
  }
}

const LayerError: React.FC<{ id: string; message: string }> = ({ id, message }) => (
  <div style={{ width: "100%", height: "100%", border: "3px dashed #F87171", color: "#F87171", background: "rgba(40,0,0,0.6)", fontFamily: "monospace", fontSize: 22, padding: 12, boxSizing: "border-box", overflow: "hidden" }}>
    Layer {id}: {message}
  </div>
);

const CodeLayer: React.FC<{ layer: Layer; compiledLayers?: Record<string, string> }> = ({ layer, compiledLayers }) => {
  const mod = resolveLayerModule(layer.component!, compiledLayers);
  const props = (layer.props ?? {}) as Record<string, unknown>;
  if (mod.schema) {
    const parsed = mod.schema.safeParse(props);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      return <LayerError id={layer.id} message={`invalid props — ${msg}`} />;
    }
    const Component = mod.default;
    return <Component {...(parsed.data as Record<string, unknown>)} />;
  }
  const Component = mod.default;
  return <Component {...props} />;
};

export const LayerView: React.FC<{
  layer: Layer;
  assetBaseUrl: string;
  compiledLayers?: Record<string, string>;
}> = ({ layer, assetBaseUrl, compiledLayers }) => {
  const frame = useCurrentFrame(); // relative to the layer's Sequence
  const { fps } = useVideoConfig();
  const style = layerStyle(layer, frame / fps);
  let content: React.ReactNode;
  switch (layer.type) {
    case "video":
      content = <VideoLayer layer={layer} assetBaseUrl={assetBaseUrl} />;
      break;
    case "image":
      content = <ImageLayer layer={layer} assetBaseUrl={assetBaseUrl} />;
      break;
    case "text":
      content = <TextLayer layer={layer} assetBaseUrl={assetBaseUrl} />;
      break;
    case "caption":
      content = <CaptionLayer layer={layer} assetBaseUrl={assetBaseUrl} />;
      break;
    case "shape":
      content = <ShapeLayer layer={layer} assetBaseUrl={assetBaseUrl} />;
      break;
    case "gradient":
      content = <GradientLayer layer={layer} assetBaseUrl={assetBaseUrl} />;
      break;
    case "code":
      content = <CodeLayer layer={layer} compiledLayers={compiledLayers} />;
      break;
  }
  return (
    <div style={style} data-layer-id={layer.id}>
      <LayerErrorBoundary layerId={layer.id}>{content}</LayerErrorBoundary>
    </div>
  );
};
