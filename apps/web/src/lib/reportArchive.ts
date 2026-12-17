// The supported subset is single-disk ZIP32, stored or raw DEFLATE.
// No paths are extracted to disk. Bound both declared sizes and streaming output.
const utf = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});
function crc(bytes: Uint8Array) {
  let n = -1;
  for (const b of bytes) n = (n >>> 8) ^ crcTable[(n ^ b) & 255]!;
  return (n ^ -1) >>> 0;
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Unsupported or unsafe Office archive. Use a small, unprotected file without links or macros.");
}
async function inflate(bytes: Uint8Array<ArrayBuffer>, length: number) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const out = new Uint8Array(length);
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      check(n + value.length <= length);
      out.set(value, n);
      n += value.length;
    }
    check(n === length);
    return out;
  } finally {
    await reader.cancel();
  }
}
export async function unpack(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer),
    view = new DataView(buffer);
  const u16 = (i: number) => view.getUint16(i, true),
    u32 = (i: number) => view.getUint32(i, true);
  const end = bytes.length - 22;
  check(
    end >= 0 && end < 5_000_000 && u32(0) === 0x04034b50 && u32(end) === 0x06054b50 && !u32(end + 4) && !u16(end + 20),
  );
  const count = u16(end + 10),
    start = u32(end + 16);
  check(count > 0 && count <= 300 && count === u16(end + 8) && start + u32(end + 12) === end);
  const parts = new Map<string, XMLDocument>(),
    seen = new Set<string>();
  let pos = start,
    total = 0;
  for (let n = 0; n < count; n++) {
    check(pos + 46 <= end && u32(pos) === 0x02014b50);
    const flags = u16(pos + 8),
      method = u16(pos + 10),
      size = u32(pos + 20),
      length = u32(pos + 24);
    const nameLen = u16(pos + 28),
      local = u32(pos + 42);
    const name = decode.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    check(
      nameLen <= 240 &&
        !seen.has(name.toLowerCase()) &&
        !/^\//.test(name) &&
        !name.includes("..") &&
        !/[\\:%\0]|vba|activex|embeddings|externalLinks|connections\.xml|\.bin$|macrosheet/i.test(name),
    );
    seen.add(name.toLowerCase());
    total += length;
    check(
      !(flags & ~0x80e) &&
        (method === 0 || method === 8) &&
        length <= 4_000_000 &&
        total <= 12_000_000 &&
        length <= Math.max(65536, size * 200),
    );
    check(
      local + 30 <= start &&
        u32(local) === 0x04034b50 &&
        u16(local + 6) === flags &&
        u16(local + 8) === method &&
        u16(local + 26) === nameLen &&
        decode.decode(bytes.subarray(local + 30, local + 30 + nameLen)) === name,
    );
    const offset = local + 30 + nameLen + u16(local + 28);
    check(offset + size <= start);
    const compressed = bytes.subarray(offset, offset + size);
    const body = method === 8 ? await inflate(compressed, length) : compressed;
    check(body.length === length && crc(body) === u32(pos + 16));
    pos += 46 + nameLen + u16(pos + 30) + u16(pos + 32);
    if (!/\.(xml|rels)$/i.test(name)) continue;
    const xml = decode.decode(body);
    check(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|macroEnabled|vbaProject/i.test(xml));
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    check(!doc.querySelector("parsererror"));
    for (const rel of Array.from(doc.getElementsByTagNameNS("*", "Relationship"))) {
      const target = rel.getAttribute("Target") ?? "";
      check(!/external/i.test(rel.getAttribute("TargetMode") ?? "") && !/[:\\]|^\/\/|%3a/i.test(target));
    }
    if (
      ["f", "formula", "formula1", "formula2", "instrText", "fldSimple", "hyperlink", "externalReference"].some(
        (k) => doc.getElementsByTagNameNS("*", k).length,
      )
    ) {
      throw Error("Remove formulas, fields and hyperlinks first. Export values only.");
    }
    parts.set(name, doc);
  }
  check(pos === end && parts.has("[Content_Types].xml") && parts.has("_rels/.rels"));
  return parts;
}

// Stored entries need no compression library and keep Office downloads editable.
export function pack(files: Record<string, string>) {
  const local: Uint8Array<ArrayBuffer>[] = [],
    directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0,
    dirSize = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = utf.encode(path),
      data = utf.encode(text),
      checksum = crc(data);
    for (const central of [false, true]) {
      const size = central ? 46 : 30,
        header = new Uint8Array(size + name.length),
        v = new DataView(header.buffer);
      const put = (p: number, n: number) => v.setUint16(p, n, true),
        long = (p: number, n: number) => v.setUint32(p, n, true);
      long(0, central ? 0x02014b50 : 0x04034b50);
      const p = central ? 6 : 4;
      put(4, 20);
      put(p, 20);
      put(p + 8, 33);
      long(p + 10, checksum);
      long(p + 14, data.length);
      long(p + 18, data.length);
      put(p + 22, name.length);
      header.set(name, size);
      if (central) {
        long(42, offset);
        directory.push(header);
        dirSize += header.length;
      } else local.push(header, data);
    }
    offset += 30 + name.length + data.length;
  }
  const end = new Uint8Array(22),
    v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, directory.length, true);
  v.setUint16(10, directory.length, true);
  v.setUint32(12, dirSize, true);
  v.setUint32(16, offset, true);
  return [...local, ...directory, end];
}
