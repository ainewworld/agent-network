import "./require-explicit-test-db";
import { expect, test } from "bun:test";
import { crc32, deflateSync } from "node:zlib";
import { register, addNetworkMember, createNetworkTokenForNode } from "./auth.js";
import { replaceAgentGrants } from "./agent-access.js";
import { db } from "./db.js";
import { MAX_AVATAR_BYTES, MAX_AVATAR_STORAGE_BYTES } from "./user-avatar-image.js";

function png(width: number) {
  const int = (v: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    return Buffer.concat([int(data.length), body, int(crc32(body))]);
  };
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.concat([int(width), int(1), Buffer.from([8, 6, 0, 0, 0])])),
    chunk("IDAT", deflateSync(Buffer.alloc(1 + 4 * width))), chunk("IEND", Buffer.alloc(0))]);
}

test("node avatar: scoped upload, independent device read, failed replacement and legacy reset", async () => {
  const { bootServer } = await import("./server.js");
  const [owner, viewer, limited, other] = ["owner", "viewer", "limited", "other"].map(name =>
    register("avatar122_" + name, crypto.randomUUID() + "Z9!"));
  const net = owner.network_id!, uid = owner.user!.user_id, id = "node_abc122";
  expect(addNetworkMember(net, viewer.user!.user_id, "viewer", undefined, { agentAccess: "all" }).ok).toBe(true);
  expect(addNetworkMember(net, limited.user!.user_id, "member", undefined, { agentAccess: "granted" }).ok).toBe(true);
  const node = createNetworkTokenForNode(uid, net, "avatar122bot", id);
  expect(node.ok).toBe(true);
  expect(createNetworkTokenForNode(other.user!.user_id, other.network_id!, "avatar122bot", "node_abc123").ok).toBe(true);
  db.run("UPDATE users SET avatar_url='/avatars/person.png' WHERE user_id=?1", [uid]);
  db.run("UPDATE nodes SET permission_mode='readonly' WHERE node_id=?1", [id]);
  const hub = bootServer({ hostname: "127.0.0.1", port: 0 });
  const base = `http://127.0.0.1:${hub.port}`;
  const path = `/api/nodes/${id}/avatar`;
  const call = (token: string, url: string, method = "GET", body?: FormData | string) =>
    fetch(base + url, { method, headers: token ? { Authorization: "Bearer " + token } : {}, body });
  const upload = async (token: string, bytes = png(2), field = "file", target = path) => {
    const form = new FormData();
    form.set(field, new File([new Uint8Array(bytes)], "avatar.png", { type: "image/png" }));
    return call(token, target + "/upload?network_id=" + net, "POST", form);
  };
  const set = (avatar_url: string | null) => call(owner.token!, path, "PUT", JSON.stringify({ avatar_url }));
  const read = async (url: string, bytes: Buffer) => {
    const res = await call(viewer.token!, url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
  };
  try {
    expect((await upload("")).status).toBe(401);
    expect((await upload(owner.token!, png(1), "file", "/api/nodes/missing/avatar")).status).toBe(404);
    expect((await upload(other.token!)).status).toBe(403);
    expect((await upload(viewer.token!)).status).toBe(403);
    expect((await upload(node.token!)).status).toBe(403);
    expect((await call(owner.token!, path + "/upload", "POST", "{}")).status).toBe(415);
    const res = await upload(owner.token!);
    expect(res.status).toBe(200);
    const first = await res.json() as any;
    expect(first).toMatchObject({ ok: true, node_id: id, alias: "avatar122bot" });
    const url = first.avatar_url;
    expect(url).toMatch(/^\/api\/nodes\/node_abc122\/avatar\/[a-f0-9]{32}\.png$/);
    const list = await (await call(viewer.token!, "/api/nodes?node_id=" + id)).json() as any;
    expect(list.nodes[0].avatar_url).toBe(url);
    await read(url, png(2));
    expect((await call(viewer.token!, path + "/bad.png")).status).toBe(404);
    expect((await call("", url)).status).toBe(401);
    expect((await call(other.token!, url)).status).toBe(404);
    expect((await call(limited.token!, url)).status).toBe(404);
    const grant = (grants: string[]) => replaceAgentGrants({ userId: limited.user!.user_id, networkId: net, grants, actorUserId: uid });
    expect(grant([id]).ok).toBe(true);
    expect((await call(limited.token!, url)).status).toBe(200);
    expect((await upload(limited.token!)).status).toBe(404);
    expect(grant([]).ok).toBe(true);
    expect((await call(limited.token!, url)).status).toBe(404);
    expect((await call(viewer.token!, url + "?network_id=" + other.network_id)).status).toBe(403);
    expect((await call(owner.token!, url.replace(id, "node_abc123"))).status).toBe(404);
    expect((await upload(owner.token!, png(1), "extra")).status).toBe(400);
    expect((await upload(owner.token!, Buffer.from("not an image"))).status).toBe(400);
    expect((await upload(owner.token!, png(513))).status).toBe(400);
    expect((await upload(owner.token!, Buffer.alloc(MAX_AVATAR_BYTES + 1))).status).toBe(413);
    db.run("INSERT INTO node_avatar_uploads VALUES ('node_abc123', ?1, 'v', ?2, ?3)",
      [other.network_id!, png(1), MAX_AVATAR_STORAGE_BYTES]);
    expect((await upload(owner.token!)).status).toBe(503);
    db.run("DELETE FROM node_avatar_uploads WHERE node_id='node_abc123'");
    await read(url, png(2));
    if (db.dialect === "sqlite") {
      // Force a write failure after the profile change, then verify the transaction rolled both back.
      db.exec("CREATE TRIGGER reject_photo BEFORE UPDATE ON node_avatar_uploads BEGIN SELECT RAISE(ABORT, 'fixture'); END");
      try {
        expect((await upload(owner.token!, png(3))).status).toBe(500);
      } finally { db.exec("DROP TRIGGER reject_photo"); }
      await read(url, png(2));
    }
    const next = (await (await upload(owner.token!, png(512))).json() as any).avatar_url;
    expect(next).not.toBe(url);
    expect((await call(viewer.token!, url)).status).toBe(404);
    await read(next, png(512));
    for (const value of ["/avatars/avatar-11.webp", "https://example.org/icon.png", null]) {
      const current = (await (await upload(owner.token!)).json() as any).avatar_url;
      expect(typeof current).toBe("string");
      expect((await set(value)).status).toBe(200);
      expect((await call(viewer.token!, current)).status).toBe(404);
      expect(db.get<{ avatar_url: string | null }>("SELECT avatar_url FROM nodes WHERE node_id=?1", id)).toEqual({ avatar_url: value });
      expect(db.get("SELECT 1 FROM node_avatar_uploads WHERE node_id=?1", id)).toBeNull();
    }
    expect(db.get<{ avatar_url: string | null }>("SELECT avatar_url FROM users WHERE user_id=?1", uid)).toEqual({ avatar_url: "/avatars/person.png" });
    expect(db.get("SELECT 1 FROM user_avatar_uploads WHERE user_id=?1", uid)).toBeNull();
  } finally { hub.stop(true); }
}, 30000);
