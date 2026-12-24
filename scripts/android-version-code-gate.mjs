import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The newest published Android release other than the one being built, from `gh release list` order. */
export function previousAndroidRelease(releases, currentTag) {
  return (
    releases.find(
      (release) =>
        release.tagName.startsWith("android-v") &&
        !release.isDraft &&
        release.tagName !== currentTag,
    )?.tagName ?? null
  );
}

/** Android installs an update only when its versionCode is higher than the installed one. */
export function assertVersionCodeAdvances({ candidate, previous }) {
  if (previous && candidate <= previous.versionCode) {
    throw new Error(
      `versionCode ${candidate} must be higher than versionCode ${previous.versionCode} in ${previous.tag}. ` +
        "Raise android.versionCode in apps/mobile/native-config.json.",
    );
  }
}

function gh(...args) {
  return execFileSync("gh", args, { encoding: "utf8" });
}

function runCli() {
  const [, , currentTag] = process.argv;
  if (!currentTag) throw new Error("usage: node scripts/android-version-code-gate.mjs <tag>");
  const candidate = JSON.parse(
    readFileSync(new URL("../apps/mobile/native-config.json", import.meta.url), "utf8"),
  ).android.versionCode;
  const releases = JSON.parse(gh("release", "list", "--limit", "100", "--json", "tagName,isDraft"));
  const tag = previousAndroidRelease(releases, currentTag);
  const previous = tag
    ? {
        tag,
        versionCode: JSON.parse(gh("release", "download", tag, "--pattern", "android-update.json", "--output", "-"))
          .versionCode,
      }
    : null;
  assertVersionCodeAdvances({ candidate, previous });
  console.log(`versionCode ${candidate} is above ${previous ? `${previous.versionCode} in ${previous.tag}` : "no earlier release"}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
