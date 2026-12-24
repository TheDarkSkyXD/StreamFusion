import { describe, expect, it } from "vitest";

import {
  parseTwitchStoryboards,
  seekPreviewFrame,
} from "../domain/seek-preview";

const manifestUrl =
  "https://cdn.example/abc_caedrel_1/storyboards/2966646927-info.json";
const manifest = [
  {
    count: 200,
    width: 160,
    rows: 40,
    images: ["2966646927-low-0.jpg"],
    interval: 263,
    quality: "low",
    cols: 5,
    height: 90,
  },
  {
    count: 112,
    width: 220,
    rows: 10,
    images: [
      "2966646927-high-0.jpg",
      "2966646927-high-1.jpg",
      "2966646927-high-2.jpg",
    ],
    interval: 10,
    quality: "high",
    cols: 5,
    height: 124,
  },
];

describe("seek previews", () => {
  it("reads the high quality Twitch storyboard with absolute sheet URLs", () => {
    expect(parseTwitchStoryboards(manifest, manifestUrl)).toEqual({
      columns: 5,
      count: 112,
      frameHeight: 124,
      frameWidth: 220,
      intervalSeconds: 10,
      rows: 10,
      sheets: [
        "https://cdn.example/abc_caedrel_1/storyboards/2966646927-high-0.jpg",
        "https://cdn.example/abc_caedrel_1/storyboards/2966646927-high-1.jpg",
        "https://cdn.example/abc_caedrel_1/storyboards/2966646927-high-2.jpg",
      ],
    });
    expect(parseTwitchStoryboards([manifest[0]], manifestUrl)?.frameWidth).toBe(
      160,
    );
  });

  it("rejects malformed storyboards", () => {
    expect(parseTwitchStoryboards(null, manifestUrl)).toBeNull();
    expect(parseTwitchStoryboards([], manifestUrl)).toBeNull();
    expect(
      parseTwitchStoryboards([{ ...manifest[1], interval: 0 }], manifestUrl),
    ).toBeNull();
    expect(
      parseTwitchStoryboards([{ ...manifest[1], images: [] }], manifestUrl),
    ).toBeNull();
  });

  it("finds the sprite frame for a position, sizing a short last sheet", () => {
    const board = parseTwitchStoryboards(manifest, manifestUrl);
    if (!board) throw new Error("storyboard");
    expect(seekPreviewFrame(board, 0)).toMatchObject({
      uri: board.sheets[0],
      left: 0,
      top: 0,
      sheetWidth: 1100,
      sheetHeight: 1240,
    });
    expect(seekPreviewFrame(board, 573)).toMatchObject({
      uri: board.sheets[1],
      left: 440,
      top: 124,
    });
    expect(seekPreviewFrame(board, 99_999)).toMatchObject({
      uri: board.sheets[2],
      left: 220,
      top: 248,
      sheetHeight: 372,
    });
    expect(seekPreviewFrame(board, -5).left).toBe(0);
  });
});
