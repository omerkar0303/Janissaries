// Task detail: edit/delete, attachments (upload, list, download, delete), and comments
// (shown only for public projects, matching the server rule).

import { api, ApiError } from '../api.js';
import { isAdmin, isMe } from '../session.js';
import {
  el, clear, field, selectEl, errorBox, bindForm, str, formatDate, formatBytes,
  userLink, visibilityBadge, emptyState, showError, viewError, flash, showAlert, UUID_RE,
} from '../dom.js';
import { navigate } from '../router.js';
import { STATUSES, PRIORITIES, statusBadge, priorityBadge } from './board.js';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ACCEPT = '.png,.jpg,.jpeg,.gif,.pdf,.txt';

// ---------- Task details ----------

function taskDetails(task) {
  return el(
    'div',
    { class: 'card' },
    el('div', { class: 'task-badges' }, statusBadge(task.status), ' ', priorityBadge(task.priority),
      task.due_date ? el('span', { class: 'muted' }, ` Due ${task.due_date}`) : null),
    task.description ? el('p', { class: 'prewrap' }, task.description) : el('p', { class: 'muted' }, 'No description.'),
    el('p', { class: 'meta' }, 'Created by ', userLink(task.created_by), ' · ', formatDate(task.created_at, true),
      ' · Updated ', formatDate(task.updated_at, true))
  );
}

function editTaskForm(task, onSaved, onCancel) {
  const box = errorBox();
  const form = el(
    'form',
    { class: 'form card', novalidate: true },
    el('h2', {}, 'Edit task'),
    box,
    field('Title', el('input', { name: 'title', maxlength: 200, value: task.title, required: true })),
    field('Description', el('textarea', { name: 'description', rows: 4, maxlength: 5000, value: task.description || '' })),
    el(
      'div',
      { class: 'row' },
      field('Status', selectEl('status', STATUSES, task.status)),
      field('Priority', selectEl('priority', PRIORITIES, task.priority)),
      field('Due date', el('input', { name: 'due_date', type: 'date', value: task.due_date || '' }), 'Leave empty for none.')
    ),
    el(
      'div',
      { class: 'actions' },
      el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save'),
      el('button', { type: 'button', class: 'btn btn-ghost', events: { click: onCancel } }, 'Cancel')
    )
  );
  bindForm(form, box, async (fd) => {
    const due = str(fd, 'due_date');
    const data = await api(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      body: {
        title: str(fd, 'title'),
        description: str(fd, 'description'),
        status: str(fd, 'status'),
        priority: str(fd, 'priority'),
        due_date: due || null,
      },
    });
    onSaved(data.task);
  });
  return form;
}

// ---------- Attachments ----------

function attachmentsSection(ctx, task, { canUpload, canDelete }) {
  const list = el('ul', { class: 'file-list' });
  const listBox = errorBox();
  const section = el('section', { class: 'card' }, el('h2', {}, 'Attachments'), listBox, list);

  async function load() {
    listBox.hidden = true;
    try {
      const data = await api(`/api/tasks/${task.id}/attachments`, { query: { limit: 50 } });
      if (ctx.stale()) return;
      clear(list);
      if (data.attachments.length === 0) list.append(el('li', { class: 'empty' }, 'No attachments.'));
      for (const a of data.attachments) list.append(fileRow(a));
    } catch (err) {
      if (!ctx.stale()) showError(listBox, err);
    }
  }

  function fileRow(a) {
    // Downloads go through the access-checked endpoint, which always answers with
    // Content-Disposition: attachment, so the file is saved, never rendered in the page.
    const link = UUID_RE.test(a.id)
      ? el('a', { href: `/api/attachments/${a.id}/download`, download: true, class: 'file-name' }, a.filename)
      : el('span', { class: 'file-name' }, a.filename);
    return el(
      'li',
      { class: 'file-row' },
      el('div', {}, link,
        el('div', { class: 'meta' }, `${a.mime_type} · ${formatBytes(a.size_bytes)} · uploaded by `,
          userLink(a.uploader), ` · ${formatDate(a.created_at, true)}`)),
      canDelete
        ? el('button', {
          type: 'button', class: 'btn btn-danger btn-sm',
          events: {
            click: async () => {
              if (!window.confirm('Delete this attachment?')) return;
              try {
                await api(`/api/attachments/${a.id}`, { method: 'DELETE' });
                showAlert('Attachment deleted.', 'success');
                await load();
              } catch (err) {
                showAlert(err.message, 'error');
              }
            },
          },
        }, 'Delete')
        : null
    );
  }

  if (canUpload) {
    const box = errorBox();
    const input = el('input', { name: 'file', type: 'file', accept: ACCEPT, required: true });
    const form = el(
      'form',
      { class: 'form upload-form', novalidate: true },
      box,
      field('Upload a file', input, 'PNG, JPG, GIF, PDF or TXT · max 5 MB · max 10 files per task. The type is verified on the server by its content.'),
      el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn btn-primary' }, 'Upload'))
    );
    bindForm(form, box, async () => {
      const file = input.files && input.files[0];
      if (!file) throw new ApiError(400, 'Choose a file first.');
      if (file.size > MAX_UPLOAD_BYTES) throw new ApiError(413, 'File too large (maximum 5 MB).');
      const fd = new FormData();
      fd.append('file', file); // exactly one part named "file", as the server requires
      await api(`/api/tasks/${task.id}/attachments`, { method: 'POST', form: fd });
      form.reset();
      showAlert('File uploaded.', 'success');
      await load();
    });
    section.append(form);
  }

  load();
  return section;
}

// ---------- Comments ----------

function commentsSection(ctx, task) {
  const list = el('ol', { class: 'comment-list' });
  const listBox = errorBox();

  async function load() {
    listBox.hidden = true;
    try {
      const data = await api(`/api/tasks/${task.id}/comments`, { query: { limit: 100 } });
      if (ctx.stale()) return;
      clear(list);
      if (data.comments.length === 0) list.append(el('li', { class: 'empty' }, 'No comments yet.'));
      for (const c of data.comments) list.append(commentItem(c));
    } catch (err) {
      if (!ctx.stale()) showError(listBox, err);
    }
  }

  function commentItem(c) {
    const mine = isMe(c.author && c.author.id);
    const item = el('li', { class: 'comment' });
    const bodyP = el('p', { class: 'prewrap' }, c.body);
    const actions = el('div', { class: 'comment-actions' });

    if (mine) {
      actions.append(el('button', {
        type: 'button', class: 'btn btn-ghost btn-sm',
        events: { click: () => startEdit() },
      }, 'Edit'));
    }
    if (mine || isAdmin()) {
      actions.append(el('button', {
        type: 'button', class: 'btn btn-ghost btn-sm btn-danger-text',
        events: {
          click: async () => {
            if (!window.confirm('Delete this comment?')) return;
            try {
              await api(`/api/comments/${c.id}`, { method: 'DELETE' });
              await load();
            } catch (err) {
              showAlert(err.message, 'error');
            }
          },
        },
      }, 'Delete'));
    }

    function startEdit() {
      const box = errorBox();
      const form = el(
        'form',
        { class: 'form', novalidate: true },
        box,
        el('textarea', { name: 'body', rows: 3, maxlength: 2000, value: c.body, 'aria-label': 'Edit comment' }),
        el(
          'div',
          { class: 'actions' },
          el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Save'),
          el('button', { type: 'button', class: 'btn btn-ghost btn-sm', events: { click: () => load() } }, 'Cancel')
        )
      );
      bindForm(form, box, async (fd) => {
        await api(`/api/comments/${c.id}`, { method: 'PATCH', body: { body: str(fd, 'body') } });
        await load();
      });
      bodyP.replaceWith(form);
      actions.hidden = true;
    }

    item.append(
      el('div', { class: 'comment-head' },
        userLink(c.author),
        el('span', { class: 'muted' }, ` · ${formatDate(c.created_at, true)}${c.updated_at !== c.created_at ? ' (edited)' : ''}`)),
      bodyP,
      actions
    );
    return item;
  }

  const box = errorBox();
  const form = el(
    'form',
    { class: 'form', novalidate: true },
    box,
    field('Add a comment', el('textarea', { name: 'body', rows: 3, maxlength: 2000, required: true }), 'Max 2000 characters.'),
    el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn btn-primary' }, 'Post comment'))
  );
  bindForm(form, box, async (fd) => {
    await api(`/api/tasks/${task.id}/comments`, { method: 'POST', body: { body: str(fd, 'body') } });
    form.reset();
    await load();
  });

  load();
  return el('section', { class: 'card' }, el('h2', {}, 'Comments'), listBox, list, form);
}

function commentsDisabled() {
  return el(
    'section',
    { class: 'card' },
    el('h2', {}, 'Comments'),
    el('p', { class: 'note' }, 'Comments are disabled on private projects. Make the project public to allow comments.')
  );
}

// ---------- View ----------

export async function taskView(ctx) {
  const { view, params } = ctx;
  let task;
  let project;
  try {
    task = (await api(`/api/tasks/${params.id}`)).task;
    if (ctx.stale()) return;
    project = (await api(`/api/projects/${task.project_id}`)).project;
  } catch (err) {
    if (!ctx.stale()) viewError(view, err);
    return;
  }
  if (ctx.stale()) return;

  const owner = isMe(project.owner.id);
  const canDelete = owner || isAdmin();

  const head = el('div');
  const detailSlot = el('div');

  function renderHead() {
    clear(head);
    const actions = el('div', { class: 'actions' });
    if (owner) actions.append(el('button', { type: 'button', class: 'btn', events: { click: showEdit } }, 'Edit task'));
    if (canDelete) actions.append(el('button', { type: 'button', class: 'btn btn-danger', events: { click: deleteTask } }, 'Delete task'));
    head.append(
      el('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' },
        el('a', { href: '#/projects' }, 'Projects'), ' › ',
        el('a', { href: `#/projects/${project.id}` }, project.name), ' › ', task.title),
      el('div', { class: 'page-head' },
        el('div', {}, el('h1', {}, task.title),
          el('p', { class: 'meta' }, 'In ', el('a', { href: `#/projects/${project.id}` }, project.name), ' ',
            visibilityBadge(project.visibility))),
        actions)
    );
    clear(detailSlot);
    detailSlot.append(taskDetails(task));
  }

  function showEdit() {
    clear(detailSlot);
    detailSlot.append(
      editTaskForm(
        task,
        (updated) => {
          task = updated;
          renderHead();
          showAlert('Task saved.', 'success');
        },
        () => renderHead()
      )
    );
  }

  async function deleteTask() {
    if (!window.confirm('Delete this task with its comments and attachments?')) return;
    try {
      await api(`/api/tasks/${task.id}`, { method: 'DELETE' });
      flash('Task deleted.', 'success');
      navigate(`#/projects/${project.id}`);
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  renderHead();
  view.append(
    head,
    detailSlot,
    el(
      'div',
      { class: 'two-col' },
      attachmentsSection(ctx, task, { canUpload: owner, canDelete }),
      project.visibility === 'public' ? commentsSection(ctx, task) : commentsDisabled()
    )
  );
}
