'use strict';

// Demo data: 2 admins, 3 users, 8 projects (5 public, 3 private), ~30 tasks, comments on
// public projects, and 2 sample attachments (a real PNG and a real PDF).
//
// Idempotent: every record is looked up by a natural key (username; owner + project name;
// project + task title; task + author + body; task + filename) and only created if missing,
// so re-running never duplicates data and an older seeded database is upgraded in place.
// The password comes from SEED_PASSWORD in .env — nothing is hardcoded.

const zlib = require('node:zlib');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { getDb, closeDb } = require('./index');
const users = require('../models/userModel');
const projects = require('../models/projectModel');
const tasks = require('../models/taskModel');
const comments = require('../models/commentModel');
const attachments = require('../models/attachmentModel');
const storage = require('../services/attachmentStorage');
const { checkUpload } = require('../services/fileCheck');

const PLACEHOLDER = 'change-me-seed-password';

const ACCOUNTS = [
  { username: 'admin', email: 'admin@example.test', role: 'admin' },
  { username: 'dana', email: 'dana@example.test', role: 'admin' },
  {
    username: 'alice',
    email: 'alice@example.test',
    role: 'user',
    profile: { bio: 'Frontend lead.', private_bio: 'Prefers async standups.', phone: '+90 555 010 0001' },
  },
  {
    username: 'bob',
    email: 'bob@example.test',
    role: 'user',
    profile: { bio: 'Mobile developer.', private_bio: 'On call every second week.', phone: '+90 555 010 0002' },
  },
  { username: 'charlie', email: 'charlie@example.test', role: 'user', profile: { bio: 'Technical writer.' } },
];

// [title, status, priority, dueDate?]
const PROJECTS = [
  {
    owner: 'alice',
    name: 'Website Relaunch',
    description: 'Public demo project: anyone logged in can view it and comment.',
    visibility: 'public',
    tasks: [
      ['Design landing page', 'doing', 'high', '2027-01-15'],
      ['Write copy for About page', 'todo', 'medium'],
      ['Set up analytics', 'done', 'low'],
      ['Optimize hero images', 'todo', 'medium'],
      ['Accessibility review', 'todo', 'high', '2027-02-01'],
    ],
  },
  {
    owner: 'alice',
    name: 'Alice Private Notes',
    description: 'Private demo project: only alice and admins can see it.',
    visibility: 'private',
    tasks: [
      ['Prepare salary review', 'todo', 'high'],
      ['Draft Q3 budget', 'doing', 'medium'],
      ['Book conference travel', 'done', 'low'],
    ],
  },
  {
    owner: 'bob',
    name: 'Mobile App MVP',
    description: 'Public roadmap for the first mobile release.',
    visibility: 'public',
    tasks: [
      ['Login screen', 'done', 'high'],
      ['Offline task cache', 'doing', 'high', '2027-01-20'],
      ['Push notifications', 'todo', 'medium'],
      ['App store screenshots', 'todo', 'low'],
    ],
  },
  {
    owner: 'bob',
    name: 'Bob Hiring Plan',
    description: 'Private: candidate pipeline and interview notes.',
    visibility: 'private',
    tasks: [
      ['Shortlist backend candidates', 'doing', 'high'],
      ['Schedule technical interviews', 'todo', 'medium'],
      ['Update job description', 'done', 'low'],
    ],
  },
  {
    owner: 'charlie',
    name: 'Open Source Docs',
    description: 'Public documentation backlog. Feedback welcome in the comments.',
    visibility: 'public',
    tasks: [
      ['Getting started guide', 'done', 'high'],
      ['API reference cleanup', 'doing', 'medium'],
      ['Add troubleshooting FAQ', 'todo', 'medium'],
      ['Translate README to Turkish', 'todo', 'low', '2027-03-01'],
    ],
  },
  {
    owner: 'charlie',
    name: 'Office Move',
    description: 'Public checklist for moving to the new office.',
    visibility: 'public',
    tasks: [
      ['Order moving boxes', 'done', 'low'],
      ['Label network equipment', 'todo', 'medium'],
      ['Plan seating chart', 'doing', 'medium'],
      ['Notify building security', 'todo', 'high', '2027-01-10'],
    ],
  },
  {
    owner: 'dana',
    name: 'Security Awareness Week',
    description: 'Public plan for the internal security awareness week.',
    visibility: 'public',
    tasks: [
      ['Phishing quiz', 'doing', 'high'],
      ['Password manager workshop', 'todo', 'medium', '2027-02-10'],
      ['Poster designs', 'todo', 'low'],
      ['Tabletop incident drill', 'todo', 'high', '2027-02-24'],
    ],
  },
  {
    owner: 'dana',
    name: 'Admin Ops Checklist',
    description: 'Private operational checklist for administrators.',
    visibility: 'private',
    tasks: [
      ['Rotate SESSION_SECRET on deploy', 'todo', 'high'],
      ['Review disabled accounts', 'doing', 'medium'],
      ['Check backup restore', 'done', 'medium'],
    ],
  },
];

// Comments only exist on public projects (the API forbids them on private ones).
// [project name, task title, author, body]
const COMMENTS = [
  ['Website Relaunch', 'Design landing page', 'bob', 'Could we try a darker header?'],
  ['Website Relaunch', 'Design landing page', 'alice', 'Good idea, I will add a variant.'],
  ['Website Relaunch', 'Accessibility review', 'charlie', 'Happy to check the contrast ratios.'],
  ['Website Relaunch', 'Optimize hero images', 'bob', 'WebP would cut the size roughly in half.'],
  ['Mobile App MVP', 'Offline task cache', 'alice', 'Will the cache be encrypted on the device?'],
  ['Mobile App MVP', 'Offline task cache', 'bob', 'Yes, using the platform keystore.'],
  ['Mobile App MVP', 'Push notifications', 'charlie', 'Please make them opt-in.'],
  ['Mobile App MVP', 'Login screen', 'dana', 'Looks good from a security point of view.'],
  ['Open Source Docs', 'API reference cleanup', 'alice', 'The pagination section is out of date.'],
  ['Open Source Docs', 'Add troubleshooting FAQ', 'bob', 'Add a section about port conflicts.'],
  ['Open Source Docs', 'Translate README to Turkish', 'dana', 'I can review the translation.'],
  ['Office Move', 'Plan seating chart', 'alice', 'Can the frontend team sit near the window?'],
  ['Office Move', 'Notify building security', 'dana', 'Send them the list of new badge holders.'],
  ['Security Awareness Week', 'Phishing quiz', 'alice', 'Count me in for the pilot run.'],
  ['Security Awareness Week', 'Password manager workshop', 'charlie', 'Could we record it for remote staff?'],
];

// ---------- Sample files (generated, real formats that pass src/services/fileCheck.js) ----------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A valid 16x16 8-bit RGB PNG (diagonal two-colour pattern). */
function samplePng() {
  const size = 16;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const rows = [];
  for (let y = 0; y < size; y += 1) {
    const row = Buffer.alloc(1 + size * 3); // filter byte 0 + pixels
    for (let x = 0; x < size; x += 1) {
      const rgb = x >= y ? [0x1e, 0x3a, 0x8a] : [0xf5, 0x9e, 0x0b];
      row.set(rgb, 1 + x * 3);
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A valid one-page PDF 1.4 with a correct cross-reference table. */
function samplePdf() {
  const text = 'Mobile App MVP - sample specification (seed data)';
  const stream = `BT /F1 14 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// [project name, task title, filename, declared MIME, buffer factory]
const ATTACHMENTS = [
  ['Website Relaunch', 'Design landing page', 'landing-mockup.png', 'image/png', samplePng],
  ['Mobile App MVP', 'Offline task cache', 'offline-cache-spec.pdf', 'application/pdf', samplePdf],
];

// ---------- Seeding ----------

const stats = { created: 0, skipped: 0 };
function tally(created) {
  stats[created ? 'created' : 'skipped'] += 1;
}

async function seedUsers(password) {
  for (const acc of ACCOUNTS) {
    let user = users.findAuthByUsername(acc.username);
    if (user) {
      tally(false);
    } else {
      const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
      users.create({ username: acc.username, email: acc.email, role: acc.role, passwordHash });
      user = users.findAuthByUsername(acc.username);
      tally(true);
      console.log(`[seed] created ${acc.role} ${acc.username}`);
    }
    // Demo profile fields are only filled in if the user has none yet (never overwrites edits).
    if (acc.profile) {
      const current = users.findById(user.id);
      if (!current.bio && !current.private_bio && !current.phone) {
        users.updateProfile(user.id, {
          bio: acc.profile.bio || null,
          private_bio: acc.profile.private_bio || null,
          phone: acc.profile.phone || null,
        });
      }
    }
  }
}

function seedBoards() {
  const db = getDb();
  const userId = (name) => users.findAuthByUsername(name).id;
  const findProject = db.prepare('SELECT id FROM projects WHERE owner_id = ? AND name = ?');
  const findTask = db.prepare('SELECT id FROM tasks WHERE project_id = ? AND title = ?');
  const findComment = db.prepare('SELECT id FROM comments WHERE task_id = ? AND author_id = ? AND body = ?');

  const projectIds = new Map();
  const taskIds = new Map();

  db.transaction(() => {
    for (const p of PROJECTS) {
      const ownerId = userId(p.owner);
      let row = findProject.get(ownerId, p.name);
      tally(!row);
      if (!row) {
        row = projects.create({ ownerId, name: p.name, description: p.description, visibility: p.visibility });
      }
      projectIds.set(p.name, { id: row.id, ownerId });

      p.tasks.forEach(([title, status, priority, dueDate = null], position) => {
        let t = findTask.get(row.id, title);
        tally(!t);
        if (!t) {
          t = tasks.create({ projectId: row.id, createdBy: ownerId, title, status, priority, dueDate, position });
        }
        taskIds.set(`${p.name}\u0000${title}`, t.id);
      });
    }

    for (const [projectName, title, author, body] of COMMENTS) {
      const taskId = taskIds.get(`${projectName}\u0000${title}`);
      const authorId = userId(author);
      const existing = findComment.get(taskId, authorId, body);
      tally(!existing);
      if (!existing) comments.create({ taskId, authorId, body });
    }
  })();

  return { projectIds, taskIds };
}

async function seedAttachments({ projectIds, taskIds }) {
  const findAttachment = getDb().prepare('SELECT id FROM attachments WHERE task_id = ? AND original_name = ?');
  storage.ensureUploadDir();

  for (const [projectName, title, filename, mime, makeBuffer] of ATTACHMENTS) {
    const taskId = taskIds.get(`${projectName}\u0000${title}`);
    if (findAttachment.get(taskId, filename)) {
      tally(false);
      continue;
    }
    const buffer = makeBuffer();
    // Same checks as a real upload: if the sample ever stops passing them, fail loudly.
    const check = checkUpload({ buffer, originalName: filename, declaredMime: mime });
    if (!check.ok) throw new Error(`[seed] sample ${filename} failed file checks (${check.reason})`);

    const storedName = await storage.writeNew(buffer);
    let row = null;
    try {
      row = attachments.createIfUnderLimit(
        {
          taskId,
          uploaderId: projectIds.get(projectName).ownerId, // only the project owner may upload
          originalName: check.filename,
          storedName,
          mimeType: check.mime,
          sizeBytes: buffer.length,
        },
        config.maxAttachmentsPerTask
      );
    } finally {
      if (!row) storage.removeQuietly(storedName);
    }
    if (!row) throw new Error(`[seed] could not attach ${filename} (task attachment limit reached)`);
    tally(true);
  }
}

async function main() {
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 12 || password === PLACEHOLDER) {
    throw new Error('[seed] SEED_PASSWORD must be set to a real value of at least 12 characters');
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('[seed] SEED_PASSWORD must be at most 72 bytes');
  }

  getDb();
  await seedUsers(password);
  const ids = seedBoards();
  await seedAttachments(ids);
  console.log(`[seed] done: ${stats.created} record(s) created, ${stats.skipped} already present`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(closeDb);
