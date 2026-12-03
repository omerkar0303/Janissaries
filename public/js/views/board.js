// Kanban board for one project: todo / doing / done columns, filters, sorting, task creation,
// and ←/→ buttons to move a task between columns (PATCH status).
// Buttons are shown according to the same rules as src/services/access.js, but that is only a
// convenience: the server enforces every rule and answers 403 otherwise.

import { api } from '../api.js';
import { isAdmin, isMe } from '../session.js';
import {
  el, clear, field, selectEl, errorBox, bindForm, str, badge, formatDate,
  userLink, visibilityBadge, emptyState, showError, viewError, flash, showAlert,
} from '../dom.js';
import { navigate } from '../router.js';
import { VISIBILITY_OPTIONS } from './projects.js';

export const STATUSES = [
  ['todo', 'To do'],
  ['doing', 'Doing'],
  ['done', 'Done'],
];
export const PRIORITIES = [
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
];

export function statusBadge(status) {
  const found = STATUSES.find(([v]) => v === status);
  return badge(found ? found[1] : String(status), `status-${found ? status : 'unknown'}`);
}

export function priorityBadge(priority) {
  const known = PRIORITIES.some(([v]) => v === priority);
  return badge(String(priority), known ? `prio-${priority}` : 'neutral');
}

function editProjectForm(project, onSaved, onCancel) {
  const box = errorBox();
  const form = el(
    'form',
    { class: 'form card', novalidate: true },
    el('h2', {}, 'Edit project'),
    box,
    field('Name', el('input', { name: 'name', maxlength: 100, value: project.name, required: true })),
    field('Description', el('textarea', { name: 'description', rows: 3, maxlength: 2000, value: project.description || '' })),
    field('Visibility', selectEl('visibility', VISIBILITY_OPTIONS, project.visibility),
      'Switching to private hides the project and its comments from other users.'),
    el(
      'div',
      { class: 'actions' },
      el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save'),
      el('button', { type: 'button', class: 'btn btn-ghost', events: { click: onCancel } }, 'Cancel')
    )
  );
  bindForm(form, box, async (fd) => {
    const data = await api(`/api/projects/${project.id}`, {
      method: 'PATCH',
      body: { name: str(fd, 'name'), description: str(fd, 'description'), visibility: str(fd, 'visibility') },
    });
    onSaved(data.project);
  });
  return form;
}

function newTaskForm(project, onCreated) {
  const box = errorBox();
  const form = el(
    'form',
    { class: 'form card', novalidate: true, hidden: true },
    el('h2', {}, 'New task'),
    box,
    field('Title', el('input', { name: 'title', maxlength: 200, required: true })),
    field('Description', el('textarea', { name: 'description', rows: 3, maxlength: 5000 })),
    el(
      'div',
      { class: 'row' },
      field('Status', selectEl('status', STATUSES, 'todo')),
      field('Priority', selectEl('priority', PRIORITIES, 'medium')),
      field('Due date', el('input', { name: 'due_date', type: 'date' }))
    ),
    el(
      'div',
      { class: 'actions' },
      el('button', { type: 'submit', class: 'btn btn-primary' }, 'Create task'),
      el('button', { type: 'button', class: 'btn btn-ghost', events: { click: () => { form.hidden = true; } } }, 'Cancel')
    )
  );
  bindForm(form, box, async (fd) => {
    const body = { title: str(fd, 'title'), status: str(fd, 'status'), priority: str(fd, 'priority') };
    const description = str(fd, 'description');
    const due = str(fd, 'due_date');
    if (description) body.description = description;
    if (due) body.due_date = due;
    await api(`/api/projects/${project.id}/tasks`, { method: 'POST', body });
    form.reset();
    form.hidden = true;
    showAlert('Task created.', 'success');
    onCreated();
  });
  return form;
}

export async function boardView(ctx) {
  const { view, params } = ctx;
  let project;
  try {
    project = (await api(`/api/projects/${params.id}`)).project;
  } catch (err) {
    if (!ctx.stale()) viewError(view, err);
    return;
  }
  if (ctx.stale()) return;

  const owner = isMe(project.owner.id);
  const canDelete = owner || isAdmin();
  const filters = { status: '', priority: '', q: '', sort: 'position', order: '' };

  const header = el('div');
  const board = el('div', { class: 'board' });
  const boardBox = errorBox();

  function renderHeader() {
    clear(header);
    const actions = el('div', { class: 'actions' });
    if (owner) {
      actions.append(
        el('button', { type: 'button', class: 'btn btn-primary', events: { click: toggleNewTask } }, '+ New task'),
        el('button', { type: 'button', class: 'btn', events: { click: showEdit } }, 'Edit project')
      );
    }
    if (canDelete) {
      actions.append(el('button', { type: 'button', class: 'btn btn-danger', events: { click: deleteProject } }, 'Delete project'));
    }
    let note = null;
    if (!owner && isAdmin()) note = 'Admin view: you can delete this project or its tasks, but only the owner can edit them.';
    else if (!owner) note = 'Read-only: only the owner can add or change tasks. You can comment on tasks of public projects.';

    header.append(
      el('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, el('a', { href: '#/projects' }, 'Projects'), ' › ', project.name),
      el(
        'div',
        { class: 'page-head' },
        el(
          'div',
          {},
          el('h1', {}, project.name, ' ', visibilityBadge(project.visibility)),
          el('p', { class: 'meta' }, 'Owner: ', userLink(project.owner), owner ? badge('you', 'owner') : null,
            ' · Created ', formatDate(project.created_at))
        ),
        actions
      ),
      project.description ? el('p', { class: 'prewrap' }, project.description) : null,
      note ? el('p', { class: 'note' }, note) : null
    );
  }

  const taskForm = owner ? newTaskForm(project, () => loadTasks()) : null;
  const editSlot = el('div');

  function toggleNewTask() {
    taskForm.hidden = !taskForm.hidden;
    if (!taskForm.hidden) taskForm.elements.namedItem('title').focus();
  }

  function showEdit() {
    clear(editSlot);
    editSlot.append(
      editProjectForm(
        project,
        (updated) => {
          project = updated;
          clear(editSlot);
          renderHeader();
          showAlert('Project saved.', 'success');
        },
        () => clear(editSlot)
      )
    );
  }

  async function deleteProject() {
    if (!window.confirm('Delete this project with all its tasks, comments and attachments?')) return;
    try {
      await api(`/api/projects/${project.id}`, { method: 'DELETE' });
      flash('Project deleted.', 'success');
      navigate('#/projects');
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  async function moveTask(task, direction) {
    const idx = STATUSES.findIndex(([v]) => v === task.status);
    const next = STATUSES[idx + direction];
    if (!next) return;
    try {
      await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: { status: next[0] } });
      await loadTasks();
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  function taskCard(task) {
    const idx = STATUSES.findIndex(([v]) => v === task.status);
    return el(
      'article',
      { class: 'task-card' },
      el('a', { class: 'task-title', href: `#/tasks/${task.id}` }, task.title),
      el(
        'div',
        { class: 'task-meta' },
        priorityBadge(task.priority),
        task.due_date ? el('span', { class: 'muted' }, `Due ${task.due_date}`) : null
      ),
      owner
        ? el(
          'div',
          { class: 'task-move' },
          el('button', {
            type: 'button', class: 'btn btn-sm', disabled: idx <= 0, 'aria-label': 'Move left',
            events: { click: () => moveTask(task, -1) },
          }, '←'),
          el('button', {
            type: 'button', class: 'btn btn-sm', disabled: idx >= STATUSES.length - 1, 'aria-label': 'Move right',
            events: { click: () => moveTask(task, 1) },
          }, '→')
        )
        : null
    );
  }

  async function loadTasks() {
    boardBox.hidden = true;
    try {
      const data = await api(`/api/projects/${project.id}/tasks`, {
        query: { ...filters, q: filters.q.trim(), limit: 100 },
      });
      if (ctx.stale()) return;
      clear(board);
      for (const [status, label] of STATUSES) {
        const tasks = data.tasks.filter((t) => t.status === status);
        board.append(
          el(
            'section',
            { class: `column column-${status}`, 'aria-label': label },
            el('h2', { class: 'column-head' }, label, el('span', { class: 'count' }, String(tasks.length))),
            tasks.length ? tasks.map(taskCard) : emptyState('No tasks')
          )
        );
      }
    } catch (err) {
      if (!ctx.stale()) showError(boardBox, err);
    }
  }

  const filterForm = el(
    'form',
    { class: 'filters', novalidate: true },
    field('Status', selectEl('status', [['', 'All'], ...STATUSES], '')),
    field('Priority', selectEl('priority', [['', 'All'], ...PRIORITIES], '')),
    field('Title contains', el('input', { name: 'q', type: 'search', maxlength: 100 })),
    field('Sort by', selectEl('sort', [['position', 'Position'], ['created_at', 'Created'], ['due_date', 'Due date'], ['priority', 'Priority'], ['title', 'Title']], 'position')),
    field('Order', selectEl('order', [['', 'Default'], ['asc', 'Ascending'], ['desc', 'Descending']], '')),
    el('div', { class: 'filters-actions' }, el('button', { type: 'submit', class: 'btn' }, 'Apply'))
  );
  filterForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const fd = new FormData(filterForm);
    for (const key of Object.keys(filters)) filters[key] = str(fd, key);
    loadTasks();
  });

  renderHeader();
  view.append(header, editSlot, taskForm, filterForm, boardBox, board);
  await loadTasks();
}
