// ═══════════════════════════════════════════════════════════════
// Tasks CRUD Routes
// ═══════════════════════════════════════════════════════════════
import { Hono } from 'hono';

export const tasksRouter = new Hono();

const VALID_COLUMNS = new Set(['todo', 'urgent', 'inprogress', 'blocked']);
const VALID_PERIODS = new Set(['none', 'daily', 'weekly', 'monthly']);
const MAX_TITLE_LENGTH = 300;
const MAX_REASON_LENGTH = 500;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}(T.*)?$/;

async function parseJsonBody(c) {
  try {
    const body = await c.req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    return body;
  } catch {
    return null;
  }
}

// ── Helper: Generate unique ID ──
function generateId() {
  return `task_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

// ── Helper: Compute task status based on dates and column ──
function computeStatus(task) {
  if (task.is_checked) return 'completed';
  if (task.column_name === 'blocked') return 'blocked';
  if (!task.due_date) return 'on-track';

  const dateOnly = String(task.due_date).slice(0, 10);
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);

  if (dateOnly < todayStr) return 'overdue';
  if (dateOnly === todayStr) return 'due-today';

  const tomorrow = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  if (dateOnly === tomorrow) return 'due-soon';
  return 'on-track';
}

// ── GET /api/tasks — List all tasks ──
tasksRouter.get('/', async (c) => {
  const db = c.env.DB;
  
  try {
    const { results } = await db.prepare(
      'SELECT * FROM tasks ORDER BY column_name, position ASC'
    ).all();
    
    const tasks = results.map(task => ({
      ...task,
      is_checked: !!task.is_checked,
      status: computeStatus(task),
    }));
    
    return c.json({ tasks });
  } catch (err) {
    console.error('Failed to fetch tasks:', err.message);
    return c.json({ error: 'Failed to fetch tasks' }, 500);
  }
});

// ── POST /api/tasks — Create a new task ──
tasksRouter.post('/', async (c) => {
  const db = c.env.DB;
  const body = await parseJsonBody(c);
  if (!body) return c.json({ error: 'Invalid JSON request body' }, 400);

  const { title, column_name = 'todo', due_date = null, period = 'none', blocker_reason = null } = body;

  if (typeof title !== 'string' || !title.trim()) {
    return c.json({ error: 'Title is required' }, 400);
  }
  if (title.trim().length > MAX_TITLE_LENGTH) {
    return c.json({ error: `Title must be at most ${MAX_TITLE_LENGTH} characters` }, 400);
  }
  if (!VALID_COLUMNS.has(column_name)) {
    return c.json({ error: 'Invalid column_name' }, 400);
  }
  if (!VALID_PERIODS.has(period)) {
    return c.json({ error: 'Invalid period' }, 400);
  }
  if (due_date !== null && (typeof due_date !== 'string' || !DATE_REGEX.test(due_date))) {
    return c.json({ error: 'Invalid due_date format (expected YYYY-MM-DD)' }, 400);
  }
  if (blocker_reason !== null && (typeof blocker_reason !== 'string' || blocker_reason.length > MAX_REASON_LENGTH)) {
    return c.json({ error: `blocker_reason must be at most ${MAX_REASON_LENGTH} characters` }, 400);
  }

  const id = generateId();
  const now = new Date().toISOString();

  // Get next position in column
  const posResult = await db.prepare(
    'SELECT COALESCE(MAX(position), -1) + 1 as next_pos FROM tasks WHERE column_name = ?'
  ).bind(column_name).first();

  const position = posResult?.next_pos ?? 0;

  try {
    await db.prepare(
      `INSERT INTO tasks (id, title, column_name, due_date, period, blocker_reason, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, title.trim(), column_name, due_date, period, blocker_reason, position, now, now).run();

    const task = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();

    return c.json({
      task: { ...task, is_checked: !!task.is_checked, status: computeStatus(task) }
    }, 201);
  } catch (err) {
    console.error('Failed to create task:', err.message);
    return c.json({ error: 'Failed to create task' }, 500);
  }
});

// ── PUT /api/tasks/:id — Update a task ──
tasksRouter.put('/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const body = await parseJsonBody(c);
  if (!body) return c.json({ error: 'Invalid JSON request body' }, 400);

  const existing = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Task not found' }, 404);

  const title = body.title !== undefined ? String(body.title).trim() : existing.title;
  const column_name = body.column_name ?? existing.column_name;
  const due_date = body.due_date !== undefined ? body.due_date : existing.due_date;
  const period = body.period ?? existing.period;
  const is_checked = body.is_checked !== undefined ? (body.is_checked ? 1 : 0) : existing.is_checked;
  const blocker_reason = body.blocker_reason !== undefined ? body.blocker_reason : existing.blocker_reason;
  const position = body.position !== undefined ? body.position : existing.position;

  if (!title || title.length > MAX_TITLE_LENGTH) {
    return c.json({ error: `Title must be 1-${MAX_TITLE_LENGTH} characters` }, 400);
  }
  if (!VALID_COLUMNS.has(column_name)) {
    return c.json({ error: 'Invalid column_name' }, 400);
  }
  if (!VALID_PERIODS.has(period)) {
    return c.json({ error: 'Invalid period' }, 400);
  }
  if (due_date !== null && (typeof due_date !== 'string' || !DATE_REGEX.test(due_date))) {
    return c.json({ error: 'Invalid due_date format (expected YYYY-MM-DD)' }, 400);
  }
  if (blocker_reason !== null && (typeof blocker_reason !== 'string' || blocker_reason.length > MAX_REASON_LENGTH)) {
    return c.json({ error: `blocker_reason must be at most ${MAX_REASON_LENGTH} characters` }, 400);
  }
  if (!Number.isInteger(position) || position < 0) {
    return c.json({ error: 'position must be a non-negative integer' }, 400);
  }

  const now = new Date().toISOString();

  try {
    await db.prepare(
      `UPDATE tasks SET title = ?, column_name = ?, due_date = ?, period = ?, 
       is_checked = ?, blocker_reason = ?, position = ?, updated_at = ?
       WHERE id = ?`
    ).bind(title, column_name, due_date, period, is_checked, blocker_reason, position, now, id).run();

    const task = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();

    return c.json({
      task: { ...task, is_checked: !!task.is_checked, status: computeStatus(task) }
    });
  } catch (err) {
    console.error('Failed to update task:', err.message);
    return c.json({ error: 'Failed to update task' }, 500);
  }
});

// ── PUT /api/tasks/:id/move — Move task to a different column (drag & drop) ──
tasksRouter.put('/:id/move', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const body = await parseJsonBody(c);
  if (!body) return c.json({ error: 'Invalid JSON request body' }, 400);
  const { column_name, position } = body;

  if (!column_name || !VALID_COLUMNS.has(column_name)) {
    return c.json({ error: 'Valid column_name is required' }, 400);
  }
  if (position !== undefined && (!Number.isInteger(position) || position < 0)) {
    return c.json({ error: 'position must be a non-negative integer' }, 400);
  }

  const existing = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Task not found' }, 404);

  const now = new Date().toISOString();

  try {
    // Shift positions in the target column
    if (position !== undefined) {
      await db.prepare(
        'UPDATE tasks SET position = position + 1 WHERE column_name = ? AND position >= ? AND id != ?'
      ).bind(column_name, position, id).run();
    }

    const finalPosition = position ?? 0;

    await db.prepare(
      'UPDATE tasks SET column_name = ?, position = ?, updated_at = ? WHERE id = ?'
    ).bind(column_name, finalPosition, now, id).run();

    const task = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();

    return c.json({
      task: { ...task, is_checked: !!task.is_checked, status: computeStatus(task) }
    });
  } catch (err) {
    console.error('Failed to move task:', err.message);
    return c.json({ error: 'Failed to move task' }, 500);
  }
});

// ── PUT /api/tasks/reorder — Reorder tasks within a column ──
tasksRouter.put('/batch/reorder', async (c) => {
  const db = c.env.DB;
  const body = await parseJsonBody(c);
  if (!body || !Array.isArray(body.tasks)) {
    return c.json({ error: 'tasks array is required' }, 400);
  }
  const taskUpdates = body.tasks;
  for (const item of taskUpdates) {
    if (!item || typeof item.id !== 'string' || !VALID_COLUMNS.has(item.column_name) || !Number.isInteger(item.position) || item.position < 0) {
      return c.json({ error: 'Each task update requires valid id, column_name, and non-negative integer position' }, 400);
    }
  }

  try {
    const now = new Date().toISOString();
    const batch = taskUpdates.map(({ id, column_name, position }) =>
      db.prepare('UPDATE tasks SET column_name = ?, position = ?, updated_at = ? WHERE id = ?')
        .bind(column_name, position, now, id)
    );

    await db.batch(batch);

    return c.json({ success: true });
  } catch (err) {
    console.error('Failed to reorder:', err.message);
    return c.json({ error: 'Failed to reorder' }, 500);
  }
});

// ── DELETE /api/tasks/:id — Delete a task ──
tasksRouter.delete('/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');

  const existing = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Task not found' }, 404);

  try {
    await db.prepare('DELETE FROM tasks WHERE id = ?').bind(id).run();
    return c.json({ success: true, deleted: id });
  } catch (err) {
    console.error('Failed to delete task:', err.message);
    return c.json({ error: 'Failed to delete task' }, 500);
  }
});
