import React from "react";
import { Composition, type CalculateMetadataFunction } from "remotion";
import { durationFrames, makeDemoComposition } from "@kvaos/shared";
import { Main, type MainProps } from "./Main";

/** Width, height, fps and duration all come from the Composition JSON. */
export const calculateMainMetadata: CalculateMetadataFunction<MainProps> = ({ props }) => ({
  width: props.doc.width,
  height: props.doc.height,
  fps: props.doc.fps,
  durationInFrames: durationFrames(props.doc.durationSec, props.doc.fps),
});

export const Root: React.FC = () => (
  <Composition
    id="Main"
    component={Main as unknown as React.FC<Record<string, unknown>>}
    width={1920}
    height={1080}
    fps={30}
    durationInFrames={360}
    defaultProps={{ doc: makeDemoComposition(), assetBaseUrl: "http://localhost:3999", compiledLayers: {} }}
    calculateMetadata={calculateMainMetadata as unknown as CalculateMetadataFunction<Record<string, unknown>>}
  />
);
