import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { sourceSnapshot, verifySourceSnapshots } from "../src/source-snapshot.mjs";

test("source identity includes file contents and paths, but excludes tests", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nokey-source-"));
  try {
    assert.equal(await sourceSnapshot(root), null);
    await mkdir(path.join(root, "nokey", "tests"), {recursive: true});
    await writeFile(path.join(root, "nokey", "boot.js"), "first");
    const first = await sourceSnapshot(root);
    assert.equal(first.files, 1);
    assert.deepEqual(await sourceSnapshot(root), first);
    await verifySourceSnapshots(first, [{id: "same", folder: root}]);
    await writeFile(path.join(root, "nokey", "tests", "a.mjs"), "ignored");
    assert.deepEqual(await sourceSnapshot(root), first);
    await writeFile(path.join(root, "nokey", "boot.js"), "second");
    assert.notEqual((await sourceSnapshot(root)).sha256, first.sha256);
    await assert.rejects(verifySourceSnapshots(first, [{id: "stale", folder: root}]), /source differs on stale/);
    await verifySourceSnapshots(null, [{id: "fixture", folder: root}]);
    await writeFile(path.join(root, "nokey", "worker.js"), "first");
    const two = await sourceSnapshot(root);
    assert.equal(two.files, 2);
    await rename(path.join(root, "nokey", "worker.js"), path.join(root, "nokey", "renamed.js"));
    const renamed = await sourceSnapshot(root);
    assert.equal(renamed.files, two.files);
    assert.notEqual(renamed.sha256, two.sha256, "equal bytes under different paths identify different libraries");
    await assert.rejects(verifySourceSnapshots(renamed, [{id: "missing", folder: path.join(root, "absent")}]), /source differs on missing/);
  } finally { await rm(root, {recursive: true, force: true}); }
});
