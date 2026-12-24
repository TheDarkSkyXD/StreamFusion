import type { SeekStoryboard } from "../capabilities/watch";

export type SeekPreviewFrame = {
  readonly uri: string;
  readonly left: number;
  readonly top: number;
  readonly sheetWidth: number;
  readonly sheetHeight: number;
};

/** Reads Twitch's `seekPreviewsURL` manifest, preferring the high quality sprites. */
export function parseTwitchStoryboards(
  value: unknown,
  manifestUrl: string,
): SeekStoryboard | null {
  if (!Array.isArray(value)) return null;
  const boards = value.flatMap((entry) => {
    const board = storyboard(entry, manifestUrl);
    return board
      ? [{ board, high: isRecord(entry) && entry.quality === "high" }]
      : [];
  });
  return (boards.find((entry) => entry.high) ?? boards[0])?.board ?? null;
}

export function seekPreviewFrame(
  board: SeekStoryboard,
  positionSeconds: number,
): SeekPreviewFrame {
  const index = Math.min(
    board.count - 1,
    Math.max(0, Math.floor(positionSeconds / board.intervalSeconds)),
  );
  const perSheet = board.columns * board.rows;
  const sheet = Math.min(board.sheets.length - 1, Math.floor(index / perSheet));
  const local = index - sheet * perSheet;
  const sheetRows = Math.min(
    board.rows,
    Math.ceil((board.count - sheet * perSheet) / board.columns),
  );
  return {
    uri: board.sheets[sheet] ?? "",
    left: (local % board.columns) * board.frameWidth,
    top: Math.floor(local / board.columns) * board.frameHeight,
    sheetWidth: board.columns * board.frameWidth,
    sheetHeight: sheetRows * board.frameHeight,
  };
}

function storyboard(
  entry: unknown,
  manifestUrl: string,
): SeekStoryboard | null {
  if (!isRecord(entry)) return null;
  const columns = positiveInteger(entry.cols);
  const rows = positiveInteger(entry.rows);
  const count = positiveInteger(entry.count);
  const frameWidth = positiveInteger(entry.width);
  const frameHeight = positiveInteger(entry.height);
  const intervalSeconds = positiveInteger(entry.interval);
  const images = Array.isArray(entry.images) ? entry.images : [];
  const sheets = images.flatMap((image) => {
    if (typeof image !== "string" || image === "") return [];
    const url = new URL(image, manifestUrl);
    return url.protocol === "https:" ? [url.toString()] : [];
  });
  if (
    columns === null ||
    rows === null ||
    count === null ||
    frameWidth === null ||
    frameHeight === null ||
    intervalSeconds === null ||
    sheets.length === 0 ||
    sheets.length !== images.length
  ) {
    return null;
  }
  return {
    columns,
    count,
    frameHeight,
    frameWidth,
    intervalSeconds,
    rows,
    sheets,
  };
}

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
