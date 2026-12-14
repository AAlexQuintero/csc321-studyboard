const $ = id => document.getElementById(id);
const authForm = $('auth-form');
const taskForm = $('task-form');
const priorityOrder = { high: 0, medium: 1, low: 2 };
const filterIds = ['search', 'course', 'status', 'priority', 'sort'];
let tasks = [];
let registering = false;
let editingId = null;
let deletingId = null;
let accountVersion = 0;

async function api(path, method = 'GET', body) {
  const headers = { 'X-Studyboard-Request': '1' };
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch('/api/' + path, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Could not connect. Check your connection and try again.');
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}

function notice(message, isError = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('error', isError);
}

function showAccount(user) {
  accountVersion++;
  tasks = [];
  for (const id of filterIds) $(id).value = id === 'sort' ? 'due' : '';
  $('auth').hidden = Boolean(user);
  $('board').hidden = !user;
  $('account').hidden = !user;
  $('email-display').textContent = user?.email ?? '';
  $('add').disabled = Boolean(user);
  if (user) render();
}

function setAuthMode(register) {
  registering = register;
  const title = register ? 'Create an account' : 'Sign in';
  $('auth-title').textContent = title;
  $('auth-submit').textContent = title;
  $('auth-switch').textContent = register ? 'Back to sign in' : 'Create an account';
  $('password').autocomplete = register ? 'new-password' : 'current-password';
}

async function loadTasks() {
  const version = accountVersion;
  notice('Loading assignments…');
  try {
    const data = await api('tasks');
    if (version !== accountVersion) return;
    tasks = data.tasks;
    render();
    $('add').disabled = false;
    notice('');
  } catch (error) {
    if (version !== accountVersion) return;
    if (error.status === 401) showAccount(null);
    else $('add').disabled = false;
    notice(error.message, true);
  }
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function action(text, label, handler) {
  const button = node('button', text, 'quiet');
  button.setAttribute('aria-label', label);
  button.addEventListener('click', () => handler(button));
  return button;
}

function dateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
}

function formatDate(date) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(date + 'T00:00:00Z'));
}

function render() {
  const courses = [...new Set(tasks.map(task => task.course))].sort((a, b) => a.localeCompare(b));
  const selectedCourse = $('course').value;
  $('course').replaceChildren(new Option('All courses', ''), ...courses.map(course => new Option(course, course)));
  $('course').value = courses.includes(selectedCourse) ? selectedCourse : '';
  $('courses').replaceChildren(...courses.map(course => new Option(course, course)));

  // Keep the dashboard numbers based on all assignments when the list is filtered.
  const today = new Date();
  const end = new Date(today);
  end.setDate(end.getDate() + 6);
  const open = tasks.filter(task => !task.done);
  const upcoming = open.filter(task => task.due >= dateKey(today) && task.due <= dateKey(end))
    .sort((a, b) => a.due.localeCompare(b.due) || priorityOrder[a.priority] - priorityOrder[b.priority]);
  $('open-count').textContent = open.length;
  $('done-count').textContent = tasks.length - open.length;
  $('soon-count').textContent = upcoming.length;
  $('late-count').textContent = open.filter(task => task.due < dateKey(today)).length;
  $('next-empty').textContent = upcoming.length ? '' : 'Nothing due in the next 7 days.';
  $('next-empty').hidden = Boolean(upcoming.length);
  $('next-list').hidden = !upcoming.length;
  $('next-list').replaceChildren(...upcoming.slice(0, 3).map(task =>
    node('li', task.title + ' · ' + task.course + ' · ' + formatDate(task.due))));

  const query = $('search').value.trim().toLowerCase();
  const course = $('course').value;
  const status = $('status').value;
  const priority = $('priority').value;
  const sort = $('sort').value;
  const sorters = {
    due: (a, b) => a.due.localeCompare(b.due),
    priority: (a, b) => priorityOrder[a.priority] - priorityOrder[b.priority] || a.due.localeCompare(b.due),
    new: (a, b) => b.id - a.id,
    title: (a, b) => a.title.localeCompare(b.title),
  };
  const visible = tasks.filter(task =>
    (!query || [task.title, task.course, task.notes].some(value => value.toLowerCase().includes(query))) &&
    (!course || task.course === course) &&
    (!status || Boolean(task.done) === (status === 'done')) &&
    (!priority || task.priority === priority)).sort(sorters[sort]);
  $('results').textContent = visible.length
    ? `${visible.length} ${visible.length === 1 ? 'assignment' : 'assignments'}`
    : tasks.length ? 'No assignments match these filters.' : 'No assignments yet. Add one to get started.';
  $('task-list').replaceChildren(...visible.map(taskRow));
  $('export').disabled = !tasks.length;
}

function taskRow(task) {
  const item = node('li', '', 'task');
  const details = document.createElement('div');
  const priority = task.priority[0].toUpperCase() + task.priority.slice(1);
  details.append(node('h3', task.title), node('small',
    `${task.course} · ${formatDate(task.due)} · ${priority} priority · ${task.done ? 'Completed' : 'Open'}`));
  // Use textContent for assignment info since it comes from user input.
  if (task.notes) details.append(node('p', task.notes, 'notes'));
  const actions = node('div', '', 'actions');
  actions.append(
    action(task.done ? 'Reopen' : 'Complete', (task.done ? 'Reopen ' : 'Complete ') + task.title,
      button => changeTask(button, task)),
    action('Edit', 'Edit ' + task.title, () => editTask(task)),
    action('Delete', 'Delete ' + task.title, () => {
      deletingId = task.id;
      $('remove-detail').textContent = `“${task.title}” will be permanently deleted.`;
      setError('remove-error', '');
      $('remove').showModal();
    }),
  );
  item.append(details, actions);
  return item;
}

function updateTask(task) {
  tasks = [task, ...tasks.filter(old => old.id !== task.id)].sort((a, b) => b.id - a.id);
  render();
}

async function changeTask(button, task) {
  const version = accountVersion;
  await withButton(button, task.done ? 'Reopening…' : 'Completing…', async () => {
    try {
      const data = await api('tasks/' + task.id, 'PATCH', { done: !task.done });
      if (version !== accountVersion) return;
      updateTask(data.task);
      const nextLabel = (task.done ? 'Complete ' : 'Reopen ') + task.title;
      [...$('task-list').querySelectorAll('button')].find(candidate =>
        candidate.getAttribute('aria-label') === nextLabel)?.focus();
      notice(task.done ? 'Assignment reopened.' : 'Assignment completed.');
    } catch (error) {
      if (version === accountVersion) notice(error.message, true);
    }
  });
}

function editTask(task) {
  editingId = task?.id ?? null;
  taskForm.reset();
  for (const field of ['title', 'course', 'due', 'priority', 'notes']) {
    if (task) taskForm.elements[field].value = task[field];
  }
  $('editor-title').textContent = task ? 'Edit assignment' : 'Add assignment';
  setError('editor-error', '');
  $('editor').showModal();
  taskForm.elements.title.focus();
}

function setError(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
}

async function withButton(button, label, work) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    await work();
  } finally {
    button.textContent = original;
    button.disabled = false;
  }
}

$('auth-switch').addEventListener('click', () => {
  setAuthMode(!registering);
  notice('');
});
authForm.addEventListener('submit', async event => {
  event.preventDefault();
  $('auth-switch').disabled = true;
  try {
    await withButton(event.submitter, registering ? 'Creating account…' : 'Signing in…', async () => {
      try {
        const data = await api(registering ? 'register' : 'login', 'POST', Object.fromEntries(new FormData(authForm)));
        authForm.reset();
        showAccount(data.user);
        await loadTasks();
        $('add').focus();
      } catch (error) {
        notice(error.message, true);
      }
    });
  } finally {
    $('auth-switch').disabled = false;
  }
});

$('logout').addEventListener('click', event => withButton(event.currentTarget, 'Signing out…', async () => {
  try {
    await api('logout', 'POST');
    showAccount(null);
    setAuthMode(false);
    notice('Signed out.');
    authForm.elements.email.focus();
  } catch (error) {
    if (error.status === 401) {
      showAccount(null);
      setAuthMode(false);
    }
    notice(error.message, true);
  }
}));

$('add').addEventListener('click', () => editTask());
$('cancel-edit').addEventListener('click', () => $('editor').close());
$('cancel-delete').addEventListener('click', () => $('remove').close());
for (const [dialog, cancel] of [['editor', 'cancel-edit'], ['remove', 'cancel-delete']]) {
  $(dialog).addEventListener('cancel', event => {
    if ($(cancel).disabled) event.preventDefault();
  });
}
for (const id of filterIds) $(id).addEventListener(id === 'search' ? 'input' : 'change', render);

taskForm.addEventListener('submit', async event => {
  event.preventDefault();
  const editing = editingId;
  const body = Object.fromEntries(new FormData(taskForm));
  $('cancel-edit').disabled = true;
  setError('editor-error', '');
  try {
    await withButton(event.submitter, 'Saving…', async () => {
      try {
        const data = await api(editing ? 'tasks/' + editing : 'tasks', editing ? 'PUT' : 'POST', body);
        $('editor').close();
        updateTask(data.task);
        $('add').focus();
        notice(editing ? 'Assignment updated.' : 'Assignment added.');
      } catch (error) {
        setError('editor-error', error.message);
      }
    });
  } finally {
    $('cancel-edit').disabled = false;
  }
});

$('delete-form').addEventListener('submit', async event => {
  event.preventDefault();
  const id = deletingId;
  $('cancel-delete').disabled = true;
  setError('remove-error', '');
  try {
    await withButton(event.submitter, 'Deleting…', async () => {
      try {
        await api('tasks/' + id, 'DELETE');
        $('remove').close();
        tasks = tasks.filter(task => task.id !== id);
        render();
        $('add').focus();
        notice('Assignment deleted.');
      } catch (error) {
        setError('remove-error', error.message);
      }
    });
  } finally {
    $('cancel-delete').disabled = false;
  }
});

$('export').addEventListener('click', () => {
  const rows = [['Title', 'Course', 'Due date', 'Priority', 'Status', 'Notes'],
    ...tasks.map(task => [task.title, task.course, task.due, task.priority, task.done ? 'Completed' : 'Open', task.notes])];
  const escapeCell = value => {
    // Stop spreadsheet apps from reading a title or note as a formula.
    const safe = /^[\s\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r\n]/u.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const csv = rows.map(row => row.map(escapeCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'studyboard-assignments.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notice('CSV exported.');
});

async function start() {
  try {
    const { user } = await api('session');
    showAccount(user);
    if (user) await loadTasks();
    else notice('');
  } catch (error) {
    showAccount(null);
    notice(error.message, true);
  }
}
start();
