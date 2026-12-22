import React from "react";
import { insertKhmerBreaks } from "@kvaos/shared";
import { FONT_STACK } from "./fonts";

/**
 * The only way to put Khmer text on screen (Layer Code Rule 6):
 * correct font, NFC text, word-boundary breaks, line-height >= 1.6.
 */
export const KhmerText: React.FC<{
  text: string;
  style?: React.CSSProperties;
  as?: "span" | "div";
}> = ({ text, style, as = "span" }) => {
  const Tag = as;
  return (
    <Tag
      style={{
        fontFamily: FONT_STACK,
        lineHeight: 1.6,
        wordBreak: "normal",
        overflowWrap: "break-word",
        whiteSpace: "pre-wrap",
        ...style,
      }}
    >
      {insertKhmerBreaks(text)}
    </Tag>
  );
};
