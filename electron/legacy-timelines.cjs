const fs = require("node:fs/promises");
const path = require("node:path");

// Chromium 134 writes the origin's last modification time as protobuf field 1.
function modifiedTime(bytes) {
  if (bytes?.[0] !== 8) return 0n;
  let value = 0n;
  for (let i = 1; i < Math.min(bytes.length, 11); i++) {
    value |= BigInt(bytes[i] & 127) << BigInt(7 * (i - 1));
    if (bytes[i] < 128) break;
  }
  return value;
}

/** Read only this app's v1 loopback origins, from a disposable copy of its Chromium store. */
async function legacyTimelines(sessionDir, tempDir) {
  const source = path.join(sessionDir, "Local Storage", "leveldb");
  const files = await fs.readdir(source).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  if (!files.includes("CURRENT")) return [];
  const snapshot = await fs.mkdtemp(path.join(tempDir, "ff14-timeline-upgrade-"));
  let db;
  try {
    for (const f of files.filter(f => /^(CURRENT|MANIFEST-\d+|\d+\.(?:log|ldb|sst))$/.test(f))) {
      await fs.copyFile(path.join(source, f), path.join(snapshot, f));
    }
    const { ClassicLevel } = require("classic-level");
    db = new ClassicLevel(snapshot, { createIfMissing: false, valueEncoding: "buffer" });
    const stores = new Map();
    for await (const [key, bytes] of db.iterator({ gte: "_http://127.0.0.1:", lt: "_http://127.0.0.1;" })) {
      const match = /^_(http:\/\/127\.0\.0\.1:\d+)\x00\x01(ffxiv-timeline-v1|ffxiv-timeline-library-v1)$/.exec(key);
      if (!match || (bytes[0] !== 0 && bytes[0] !== 1)) continue;
      const [ , origin, storageKey ] = match;
      let payload;
      try { payload = JSON.parse(bytes.subarray(1).toString(bytes[0] === 0 ? "utf16le" : "latin1")); }
      catch { continue; }
      if (!stores.has(origin)) stores.set(origin, { updated: modifiedTime(await db.get("META:" + origin)) });
      stores.get(origin)[storageKey === "ffxiv-timeline-v1" ? "draft" : "library"] = payload;
    }
    return [...stores.values()].sort((a,b) => a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0)
      .map(({ draft, library }) => ({ draft, library }));
  } finally {
    try { await db?.close(); }
    finally { await fs.rm(snapshot, { recursive: true, force: true }); }
  }
}

module.exports = { legacyTimelines };
