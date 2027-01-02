// Enlaces firmados de Cloudflare R2 (firma V4 de S3). La clave solo vive en el servidor.
export type R2 = { account: string; key: string; secret: string; bucket: string };
export const CAP = 9_000_000_000; // R2 regala 10 GB al mes: aquí se para antes.

const text = new TextEncoder();
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const sha256 = async (value: string) => hex(await crypto.subtle.digest("SHA-256", text.encode(value)));
async function hmac(key: BufferSource, value: string) {
  return await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), text.encode(value));
}
const escape = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase());

/** Enlace que caduca. Las cabeceras firmadas hay que enviarlas exactamente iguales. */
export async function signed(r2: R2, method: string, path: string, seconds: number, headers: Record<string, string> = {}, query: Record<string, string> = {}, now = new Date()) {
  const host = `${r2.account}.r2.cloudflarestorage.com`;
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, ""), day = stamp.slice(0, 8), scope = `${day}/auto/s3/aws4_request`;
  const all = Object.entries({ ...headers, host }).map(([name, value]) => [name.toLowerCase(), value]).sort(([a], [b]) => a < b ? -1 : 1);
  const names = all.map(([name]) => name).join(";");
  const params = Object.entries({ ...query, "X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": `${r2.key}/${scope}`, "X-Amz-Date": stamp, "X-Amz-Expires": String(seconds), "X-Amz-SignedHeaders": names })
    .map(([name, value]) => `${escape(name)}=${escape(value)}`).sort().join("&");
  const uri = `/${r2.bucket}/${path.split("/").map(escape).join("/")}`;
  const request = [method, uri, params, ...all.map(([name, value]) => `${name}:${value}`), "", names, "UNSIGNED-PAYLOAD"].join("\n");
  let key: BufferSource = text.encode("AWS4" + r2.secret);
  for (const part of [day, "auto", "s3", "aws4_request"]) key = await hmac(key, part);
  const signature = hex(await hmac(key, ["AWS4-HMAC-SHA256", stamp, scope, await sha256(request)].join("\n")));
  return `https://${host}${uri}?${params}&X-Amz-Signature=${signature}`;
}

export function r2FromEnv(get: (name: string) => string | undefined): R2 | null {
  const account = get("R2_ACCOUNT"), key = get("R2_KEY"), secret = get("R2_SECRET");
  return account && key && secret ? { account, key, secret, bucket: "icegloo-store" } : null;
}
