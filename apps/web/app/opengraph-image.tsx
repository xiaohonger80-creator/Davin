import { ImageResponse } from "next/og";

export const alt = "Davin — AI video studio for Khmer";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Social share card. Latin text only: the built-in OG font has no Khmer glyphs. */
export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: 80, background: "linear-gradient(135deg, #0B1026 0%, #2A1460 60%, #4C1D95 100%)", color: "white" }}>
        <div style={{ fontSize: 34, color: "#A5B4FC", display: "flex" }}>Davin</div>
        <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.1, marginTop: 24, display: "flex" }}>Make Khmer videos with AI in minutes</div>
        <div style={{ fontSize: 32, color: "#CBD5E1", marginTop: 32, display: "flex" }}>Natural Khmer voice · Khmer captions · up to 4K · Free to start</div>
      </div>
    ),
    size,
  );
}