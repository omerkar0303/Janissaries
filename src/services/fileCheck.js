'use strict';

/**
 * Upload content checks. A file is accepted only when all three agree:
 *   1. the type detected from the file's bytes (magic bytes, or the UTF-8 text check),
 *   2. the type implied by the (sanitized) filename extension,
 *   3. the MIME type the client declared for the part.
 * The MIME stored and later served is always the detected one, never the client's.
 * Anything not in the allowlist (HTML, SVG, JS, XML, executables, ...) is rejected.
 */

const MAX_NAME_LENGTH = 255;

function startsWith(buf, bytes) {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buf[i] !== bytes[i]) return false;
  }
  return true;
}

const ascii = (s) => Array.from(s, (c) => c.charCodeAt(0));

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/** TXT has no magic bytes: it must be valid UTF-8 and contain no NUL bytes. */
function isPlainText(buf) {
  if (buf.includes(0x00)) return false;
  try {
    utf8Decoder.decode(buf);
    return true;
  } catch {
    return false;
  }
}

// Binary signatures are checked before the text check (order matters).
const TYPES = [
  { key: 'png', mime: 'image/png', exts: ['png'], match: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { key: 'jpeg', mime: 'image/jpeg', exts: ['jpg', 'jpeg'], match: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  { key: 'gif', mime: 'image/gif', exts: ['gif'], match: (b) => startsWith(b, ascii('GIF87a')) || startsWith(b, ascii('GIF89a')) },
  { key: 'pdf', mime: 'application/pdf', exts: ['pdf'], match: (b) => startsWith(b, ascii('%PDF-')) },
  { key: 'txt', mime: 'text/plain', exts: ['txt'], match: isPlainText },
];

/** Type detected from content, or null. */
function detectType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return null;
  return TYPES.find((t) => t.match(buf)) || null;
}

function extensionOf(name) {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return null;
  return name.slice(dot + 1).toLowerCase();
}

/**
 * Display filename for the DB / Content-Disposition. Never used as a filesystem path.
 * Returns '' when nothing usable is left.
 */
function sanitizeFilename(raw) {
  if (typeof raw !== 'string') return '';
  let name = raw.split(/[\\/]/).pop(); // basename only: "../../evil.png" -> "evil.png"
  name = name.normalize('NFC');
  name = name.replace(/[\p{Cc}\p{Cf}]/gu, ''); // control chars, bidi overrides, zero-width chars
  name = name.replace(/[<>:"/\\|?*]/g, '');
  name = name.replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');

  const chars = Array.from(name); // count code points, never split a surrogate pair
  if (chars.length > MAX_NAME_LENGTH) {
    const ext = extensionOf(name);
    const suffix = ext && ext.length <= 10 ? `.${ext}` : '';
    name = chars.slice(0, MAX_NAME_LENGTH - suffix.length).join('').replace(/[\s.]+$/, '') + suffix;
  }
  return name;
}

/**
 * Checks an uploaded file. Returns { ok: true, filename, mime } or { ok: false, reason }.
 * `reason` is a fixed internal code; it never contains user input.
 */
function checkUpload({ buffer, originalName, declaredMime }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { ok: false, reason: 'empty' };

  const filename = sanitizeFilename(originalName);
  const ext = filename ? extensionOf(filename) : null;
  const byExt = ext ? TYPES.find((t) => t.exts.includes(ext)) : null;
  if (!byExt) return { ok: false, reason: 'extension' };

  const detected = detectType(buffer);
  if (!detected || detected.key !== byExt.key) return { ok: false, reason: 'content' };

  if (typeof declaredMime !== 'string' || declaredMime.toLowerCase() !== detected.mime) {
    return { ok: false, reason: 'mime' };
  }
  return { ok: true, filename, mime: detected.mime };
}

/** Content-Type used when serving a stored file. */
function servedContentType(mime) {
  return mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime;
}

module.exports = { checkUpload, sanitizeFilename, detectType, servedContentType, MAX_NAME_LENGTH };
