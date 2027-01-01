// Private, bounded progressive MP4 delivery (not a transcoder or malware scanner).
export const MAX_VIDEO_BYTES = 10 * 1024 * 1024;
const brands = new Set(['isom','iso2','iso3','iso4','iso5','iso6','mp41','mp42','avc1','dash','M4V ']);

// Validate the ISO-BMFF top-level box boundaries and recognizable MP4 brands.
// Film codecs, duration and nested tracks are deliberately not decoded by this demo.
export function isMp4(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 32 || bytes.length > MAX_VIDEO_BYTES) return false;
  let offset = 0, brand = false, moov = false, mdat = false;
  while (offset < bytes.length) {
    if (bytes.length - offset < 8) return false;
    let size = bytes.readUInt32BE(offset), header = 8;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (size === 1) {
      if (bytes.length - offset < 16) return false;
      const extended = bytes.readBigUInt64BE(offset + 8);
      if (extended > BigInt(bytes.length - offset)) return false;
      size = Number(extended); header = 16;
    } else if (size === 0) size = bytes.length - offset;
    if (size < header || size > bytes.length - offset) return false;
    if (offset === 0) {
      if (type !== 'ftyp' || size < header + 8 || (size - header) % 4 !== 0) return false;
      const major = bytes.toString('latin1', offset + header, offset + header + 4);
      brand = brands.has(major);
      for (let i = offset + header + 8; i < offset + size; i += 4) {
        if (brands.has(bytes.toString('latin1', i, i + 4))) brand = true;
      }
    }
    if (type === 'moov' && size > header) moov = true;
    if (type === 'mdat' && size > header) mdat = true;
    offset += size;
  }
  return brand && moov && mdat;
}

// Single HTTP byte ranges; reject malformed, multi-range and unsatisfiable input.
export function byteRange(value, length) {
  if (value === undefined) return { start: 0, end: length - 1, partial: false };
  if (typeof value !== 'string') return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) || (last !== null && !Number.isSafeInteger(last))) return null;
  if (first === null) {
    if (!last) return null;
    return { start: Math.max(0, length - last), end: length - 1, partial: true };
  }
  const end = last === null ? length - 1 : Math.min(last, length - 1);
  if (first >= length || first > end) return null;
  return { start: first, end, partial: true };
}
export function sendVideo(req, res, bytes) {
  const length = bytes.length;
  // HEAD returns metadata only; range processing applies to GET.
  const range = byteRange(req.method === 'HEAD' ? undefined : req.headers.range, length);
  res.set('Accept-Ranges', 'bytes');
  if (!range) return res.status(416).set('Content-Range', 'bytes */' + length).end();
  const { start, end, partial } = range;
  res.status(partial ? 206 : 200).set({
    'Content-Type': 'video/mp4',
    'Content-Length': String(end - start + 1),
    'Content-Disposition': 'inline',
  });
  if (partial) res.set('Content-Range', 'bytes ' + start + '-' + end + '/' + length);
  return req.method === 'HEAD' ? res.end() : res.end(bytes.subarray(start, end + 1));
}
