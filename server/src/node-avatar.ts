import { db } from "./db.js";
import { addAgentNetworkScope, type RestNetworkScope } from "./network-scope.js";
import { AVATAR_FIELD, inspectAvatarImage, MAX_AVATAR_BYTES, MAX_AVATAR_STORAGE_BYTES } from "./user-avatar-image.js";

type Target = { node_id: string; network_id: string; alias: string | null };
const path = (id: string, version: string) => `/api/nodes/${encodeURIComponent(id)}/avatar/${version}.png`;
const fail = (status: number, error: string) => Response.json({ ok: false, error }, { status });

export async function parseNodeAvatar(req: Request): Promise<Response | Uint8Array> {
  let form: FormData;
  try { form = await req.formData(); } catch { return fail(400, "invalid_multipart"); }
  const file = form.get(AVATAR_FIELD);
  if (!(file instanceof File) || [...form.keys()].length !== 1) return fail(400, "invalid_avatar_body");
  if (file.size > MAX_AVATAR_BYTES) return fail(413, "too_large");
  const png = new Uint8Array(await file.arrayBuffer());
  const check = inspectAvatarImage(png);
  if (!check.ok) return Response.json({ ok: false, error: "invalid_image", reason: check.reason }, { status: 400 });
  return png;
}

export function saveNodeAvatar(node: Target, png: Uint8Array) {
  const version = crypto.randomUUID().replace(/-/g, "");
  const avatar_url = path(node.node_id, version);
  return db.transaction(() => {
    // Separate budget: node uploads must never consume the user avatar quota.
    // Other removal paths (network deletion, sweeper) may not run the REST delete hook.
    db.run(`DELETE FROM node_avatar_uploads WHERE NOT EXISTS (
      SELECT 1 FROM nodes n WHERE n.node_id=node_avatar_uploads.node_id
      AND n.network_id=node_avatar_uploads.network_id)`);
    const used = db.get<{ total: number }>(
      "SELECT COALESCE(SUM(bytes), 0) AS total FROM node_avatar_uploads WHERE node_id <> ?1", node.node_id,
    );
    if (!used || Number(used.total) + png.length > MAX_AVATAR_STORAGE_BYTES) return fail(503, "avatar_storage_full");
    db.run(`UPDATE nodes SET avatar_url=?1, updated_at=datetime('now') WHERE node_id=?2 AND network_id=?3`,
      [avatar_url, node.node_id, node.network_id]);
    if (!db.get("SELECT 1 FROM nodes WHERE node_id=?1 AND network_id=?2 AND avatar_url=?3",
      node.node_id, node.network_id, avatar_url)) throw new Error("node_avatar_not_saved");
    db.run(`INSERT INTO node_avatar_uploads (node_id, network_id, version, png, bytes)
      VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(node_id) DO UPDATE SET
      network_id=excluded.network_id, version=excluded.version, png=excluded.png, bytes=excluded.bytes`,
      [node.node_id, node.network_id, version, png, png.length]);
    if (!db.get("SELECT 1 FROM node_avatar_uploads WHERE node_id=?1 AND version=?2",
      node.node_id, version)) throw new Error("node_image_not_saved");
    return Response.json({ ok: true, node_id: node.node_id, alias: node.alias, avatar_url });
  });
}

export function readNodeAvatar(id: string, version: string, scope: RestNetworkScope) {
  const params = [id, version, path(id, version)];
  const sql = addAgentNetworkScope(`SELECT a.png FROM nodes n JOIN node_avatar_uploads a
    ON n.node_id=a.node_id AND n.network_id=a.network_id
    WHERE n.node_id=?1 AND a.version=?2 AND n.avatar_url=?3`, params, scope,
    { alias: "n.alias", nodeId: "n.node_id", network: "n.network_id" });
  const row = db.get<{ png: Uint8Array }>(sql, ...params);
  if (!row) return fail(404, "not_found");
  return new Response(Buffer.from(row.png), { headers: {
    "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
