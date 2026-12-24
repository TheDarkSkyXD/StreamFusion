import assert from "node:assert/strict";
import test from "node:test";
import {
  assertVersionCodeAdvances,
  previousAndroidRelease,
} from "./android-version-code-gate.mjs";

const releases = [
  { tagName: "v2.4.0", isDraft: false },
  { tagName: "android-v0.1.17", isDraft: false },
  { tagName: "android-v0.1.18", isDraft: true },
  { tagName: "android-v0.1.16", isDraft: false },
  { tagName: "android-v0.1.15", isDraft: false },
];

test("the previous release is the newest published Android release other than this one", () => {
  assert.equal(previousAndroidRelease(releases, "android-v0.1.18"), "android-v0.1.17");
  assert.equal(previousAndroidRelease(releases, "android-v0.1.17"), "android-v0.1.16");
});

test("the first Android release has nothing to compare against", () => {
  assert.equal(previousAndroidRelease([{ tagName: "v1.0.0", isDraft: false }], "android-v0.1.0"), null);
});

test("a versionCode that does not exceed the published one stops the release", () => {
  for (const candidate of [18, 17]) {
    assert.throws(
      () => assertVersionCodeAdvances({ candidate, previous: { tag: "android-v0.1.16", versionCode: 18 } }),
      /versionCode 18.*android-v0\.1\.16/u,
    );
  }
});

test("a higher versionCode passes", () => {
  assert.doesNotThrow(() =>
    assertVersionCodeAdvances({ candidate: 20, previous: { tag: "android-v0.1.16", versionCode: 18 } }),
  );
  assert.doesNotThrow(() => assertVersionCodeAdvances({ candidate: 1, previous: null }));
});
