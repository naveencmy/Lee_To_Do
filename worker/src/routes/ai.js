// ═══════════════════════════════════════════════════════════════
// AI Assistant Routes — Groq API + Bulletproof Co-Pilot Engine
// Zero-Failure Architecture: Groq LLM + Deterministic Semantic NLP Fallback
// ═══════════════════════════════════════════════════════════════
import { Hono } from 'hono';

export const aiRouter = new Hono();

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB

// ── POST /api/ai/transcribe — High-accuracy Speech-to-Text via Groq Whisper ──
aiRouter.post('/transcribe', async (c) => {
  const groqKey = c.env?.GROQ_API_KEY;
  if (!groqKey || groqKey === 'your_groq_api_key_here') {
    return c.json({ error: 'GROQ_API_KEY not configured' }, 503);
  }

  let formData;
  try {
    formData = await c.req.formData();
  } catch {
    return c.json({ error: 'Expected multipart/form-data with audio file' }, 400);
  }

  const audioFile = formData.get('audio');
  if (!audioFile || typeof audioFile === 'string') {
    return c.json({ error: 'Audio file is required' }, 400);
  }
  if (audioFile.size > MAX_AUDIO_BYTES) {
    return c.json({ error: 'Audio file exceeds 10 MB limit' }, 400);
  }

  const groqForm = new FormData();
  groqForm.append('file', audioFile, audioFile.name || 'voice.webm');
  groqForm.append('model', 'whisper-large-v3-turbo');
  groqForm.append('language', 'en');
  groqForm.append(
    'prompt',
    'Kanban task management, daily morning 4:30 to 5:30 AM DSA preparation, urgent, reschedule, cancel task, due tomorrow, weekly.'
  );

  try {
    const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${groqKey}`,
      },
      body: groqForm,
    });

    if (!resp.ok) {
      const errText = await resp.text();
      console.warn('Groq Whisper error:', resp.status, errText);
      return c.json({ error: 'Transcription failed' }, 502);
    }

    const data = await resp.json();
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    return c.json({ text, engine: 'groq-whisper' });
  } catch (err) {
    console.warn('Groq Whisper network error:', err.message);
    return c.json({ error: 'Transcription service unavailable' }, 502);
  }
});

// ── Date NLP Parser ──
function parseDateNLP(text) {
  if (!text || typeof text !== 'string') return null;
  const lower = text.toLowerCase();
  const now = new Date();

  // 1. Explicit ISO format (YYYY-MM-DD)
  const isoMatch = lower.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  // 2. Relative keywords
  if (/\b(today|tonight)\b/i.test(lower)) {
    return now.toISOString().split('T')[0];
  }

  if (/\b(tomorrow)\b/i.test(lower)) {
    const tm = new Date(now.getTime() + 86400000);
    return tm.toISOString().split('T')[0];
  }

  const inDaysMatch = lower.match(/\bin\s+(\d+)\s+days?\b/i);
  if (inDaysMatch) {
    const days = parseInt(inDaysMatch[1], 10);
    const future = new Date(now.getTime() + days * 86400000);
    return future.toISOString().split('T')[0];
  }

  // 3. Days of the week
  const daysMap = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
  };

  const dayRegex = /\b(?:by|on|due|next)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i;
  const dayMatch = lower.match(dayRegex);
  if (dayMatch) {
    const targetDay = daysMap[dayMatch[1].toLowerCase()];
    const currentDay = now.getDay();
    let diff = targetDay - currentDay;
    if (diff <= 0) diff += 7; // Target next upcoming day
    const targetDate = new Date(now.getTime() + diff * 86400000);
    return targetDate.toISOString().split('T')[0];
  }

  return null;
}

// ── Robust Task Fuzzy Finder (Bag-of-Words & Acronym-Aware) ──
function findTaskMatch(query, list) {
  if (!query || typeof query !== 'string' || !query.trim() || !list?.length) return null;
  const q = query.trim().toLowerCase();

  // 1. Direct ID match
  const byId = list.find(t => t.id === query.trim());
  if (byId) return byId;

  // 2. Exact title match
  const exact = list.find(t => t.title.toLowerCase() === q);
  if (exact) return exact;

  // 3. Normalized stripped query
  const cleaned = q
    .replace(/\b(delete|remove|drop|trash|purge|kill|discard|move|put|shift|transfer|create|add|please|could you|can you|the|task|called|named|from my board|my|to|into)\b/gi, ' ')
    .trim()
    .replace(/\s+/g, ' ');

  if (cleaned) {
    const cleanedExact = list.find(t => t.title.toLowerCase() === cleaned);
    if (cleanedExact) return cleanedExact;
  }

  // 4. Substring match
  for (const t of list) {
    const tLower = t.title.toLowerCase();
    if (tLower.includes(q) || q.includes(tLower)) return t;
    if (cleaned && (tLower.includes(cleaned) || cleaned.includes(tLower))) return t;
  }

  // 5. Bag-of-Words / Token Overlap
  const stopWords = new Set(['the', 'task', 'a', 'an', 'to', 'for', 'in', 'on', 'delete', 'remove', 'please', 'that', 'this', 'my', 'me', 'board', 'from']);
  const extractTokens = (str) =>
    str.toLowerCase().split(/[\s,.'"-]+/).filter(w => w.length >= 2 && !stopWords.has(w));

  const queryTokens = extractTokens(cleaned || q);
  if (queryTokens.length > 0) {
    let bestMatch = null;
    let maxScore = 0;

    for (const t of list) {
      const taskTokens = extractTokens(t.title);
      let hits = 0;
      for (const qt of queryTokens) {
        if (taskTokens.includes(qt) || taskTokens.some(tt => tt.includes(qt) || qt.includes(tt))) {
          hits++;
        }
      }
      const score = hits / Math.max(queryTokens.length, 1);
      if (score > maxScore && hits >= 1) {
        maxScore = score;
        bestMatch = t;
      }
    }

    if (maxScore >= 0.4) {
      return bestMatch;
    }
  }

  return null;
}

// ── Smart Deterministic Task Co-Pilot (Zero-Latency Instant Actions & Fallback) ──
function analyzeBoardLocally(tasks, intent, userMessage) {
  const today = new Date().toISOString().split('T')[0];
  const activeTasks = tasks.filter(t => !t.is_checked);
  const completedTasks = tasks.filter(t => t.is_checked);
  const overdue = activeTasks.filter(t => t.due_date && t.due_date < today);
  const urgent = activeTasks.filter(t => t.column_name === 'urgent');
  const inProgress = activeTasks.filter(t => t.column_name === 'inprogress');
  const blocked = activeTasks.filter(t => t.column_name === 'blocked');
  const todo = activeTasks.filter(t => t.column_name === 'todo');

  const statBar = `**Active: ${activeTasks.length}** • **Urgent: ${urgent.length}** • **In Progress: ${inProgress.length}** • **Overdue: ${overdue.length}** • **Completed: ${completedTasks.length}**`;

  if (intent === 'overdue') {
    if (overdue.length === 0) {
      return `${statBar}\n\n### All Caught Up!\nThere are currently **no overdue tasks** on your board. Great job staying on schedule!\n\n> 💡 **Next Action Recommendation:** Review your [IN PROGRESS] items to keep momentum.`;
    }
    const list = overdue.map(t => `- **${t.title}** \`Due: ${t.due_date}\` (${t.column_name.toUpperCase()})`).join('\n');
    return `${statBar}\n\n### Overdue Tasks (${overdue.length})\n${list}\n\n> 💡 **Next Action Recommendation:** Focus immediately on clearing overdue items or reschedule them if priorities shifted.`;
  }

  if (intent === 'priority' || intent === 'focus') {
    if (urgent.length > 0) {
      const top = urgent[0];
      const list = urgent.map(t => `- **${t.title}** \`Due: ${t.due_date || 'No due date'}\``).join('\n');
      return `${statBar}\n\n### Top Priority: ${top.title}\nHere are your urgent high-priority tasks:\n${list}\n\n> 💡 **Next Action Recommendation:** Start with **"${top.title}"** before moving to any other column.`;
    }
    if (inProgress.length > 0) {
      const top = inProgress[0];
      return `${statBar}\n\n### Active Focus: ${top.title}\nYou have no tasks marked urgent. Your active task in progress is:\n- **${top.title}** \`Due: ${top.due_date || 'No due date'}\`\n\n> 💡 **Next Action Recommendation:** Finish **"${top.title}"** to move it to Completed!`;
    }
    if (todo.length > 0) {
      return `${statBar}\n\n### Next Up: ${todo[0].title}\nNo tasks currently in progress. Pick your next task from To-Do:\n- **${todo[0].title}** \`Due: ${todo[0].due_date || 'No due date'}\`\n\n> 💡 **Next Action Recommendation:** Move this task to In Progress and begin work.`;
    }
    return `${statBar}\n\n### Board is Clear\nYou have no pending tasks! Enjoy your break or create new tasks using the **+ Add Task** button.`;
  }

  // Default: Full Board Summary
  let summary = `${statBar}\n\n`;

  if (urgent.length > 0) {
    summary += `### Urgent (${urgent.length})\n` + urgent.map(t => `- **${t.title}** \`Due: ${t.due_date || 'None'}\`${t.period !== 'none' ? ` (${t.period})` : ''}`).join('\n') + '\n\n';
  }
  if (inProgress.length > 0) {
    summary += `### In Progress (${inProgress.length})\n` + inProgress.map(t => `- **${t.title}** \`Due: ${t.due_date || 'None'}\``).join('\n') + '\n\n';
  }
  if (blocked.length > 0) {
    summary += `### Blocked (${blocked.length})\n` + blocked.map(t => `- **${t.title}** ${t.blocker_reason ? `*(Reason: ${t.blocker_reason})*` : ''}`).join('\n') + '\n\n';
  }
  if (todo.length > 0) {
    summary += `### To-Do (${todo.length})\n` + todo.slice(0, 5).map(t => `- **${t.title}** \`Due: ${t.due_date || 'None'}\``).join('\n') + (todo.length > 5 ? `\n- *...and ${todo.length - 5} more in To-Do*` : '') + '\n\n';
  }

  const advice = urgent.length > 0
    ? `Tackle your ${urgent.length} urgent task(s) first today.`
    : inProgress.length > 0
      ? `Complete your active work in In Progress.`
      : `Pick a top item from your To-Do column.`;

  summary += `> **Next Action Recommendation:** ${advice}`;
  return summary;
}

// ── Native Function-Calling Tool Definitions (Anthropic/Google Tool-Use Standard) ──
const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'create_task',
      description: 'Create a new task on the Kanban board. Use when the user asks to add, create, schedule, or mentions a new routine/task (e.g., "Daily morning 4:30 to 5:30 is DSA preparation").',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Concise, clear task title (include time range if mentioned, e.g. "DSA preparation (4:30 - 5:30 AM)").' },
          column_name: { type: 'string', enum: ['todo', 'urgent', 'inprogress', 'blocked'], description: 'Target column. Use "urgent" if high priority, otherwise "todo".' },
          due_date: { type: 'string', description: 'Optional due date in YYYY-MM-DD format.' },
          period: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'], description: 'Recurrence period. Use "daily" for daily routines.' },
          blocker_reason: { type: 'string', description: 'Reason if column_name is "blocked".' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_task',
      description: 'Update an existing task: reschedule due_date (e.g. when user says "I don\'t have time for this task"), rename title, change recurrence period, mark completed (is_checked), or update blocker_reason/notes.',
      parameters: {
        type: 'object',
        properties: {
          task_id_or_title: { type: 'string', description: 'Exact task ID or title keywords to match the target task.' },
          title: { type: 'string', description: 'New title if renaming.' },
          column_name: { type: 'string', enum: ['todo', 'urgent', 'inprogress', 'blocked'], description: 'Optional new column.' },
          due_date: { type: 'string', description: 'New due date in YYYY-MM-DD format (or empty string to clear).' },
          period: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'], description: 'New recurrence period.' },
          is_checked: { type: 'boolean', description: 'Set true to mark task completed, false to reopen.' },
          blocker_reason: { type: 'string', description: 'Updated blocker reason or note.' },
        },
        required: ['task_id_or_title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'move_task',
      description: 'Move a task to another Kanban column (e.g. prioritize to "urgent", start in "inprogress", mark "blocked", or return to "todo").',
      parameters: {
        type: 'object',
        properties: {
          task_id_or_title: { type: 'string', description: 'Exact task ID or title keywords to match the task.' },
          column_name: { type: 'string', enum: ['todo', 'urgent', 'inprogress', 'blocked'], description: 'Destination column.' },
          blocker_reason: { type: 'string', description: 'Optional reason when moving to "blocked".' },
        },
        required: ['task_id_or_title', 'column_name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_task',
      description: 'Cancel, delete, or remove a task from the board.',
      parameters: {
        type: 'object',
        properties: {
          task_id_or_title: { type: 'string', description: 'Exact task ID or title keywords to match the task to cancel/delete.' },
        },
        required: ['task_id_or_title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_tasks',
      description: 'Fetch specific tasks by filter (overdue, urgent, inprogress, blocked, todo, daily, weekly, or all) to answer a user question accurately.',
      parameters: {
        type: 'object',
        properties: {
          filter: { type: 'string', enum: ['all', 'overdue', 'due_today', 'urgent', 'inprogress', 'blocked', 'todo', 'daily', 'weekly'], description: 'Which subset of tasks to inspect.' },
        },
        required: ['filter'],
      },
    },
  },
];

// ── System prompt for the AI Agent ──
const SYSTEM_PROMPT = `You are Lee, an autonomous AI task-management agent for a Kanban board.

BEHAVIORAL RULES:
1. ALWAYS use the provided tools whenever the user wants to add/schedule a task, cancel/delete a task, reschedule ("I don't have time for..."), prioritize ("this is urgent"), move columns, mark complete, or inspect specific tasks.
2. NEVER dump a generic full-board summary when the user is giving a specific command or asking about a specific task. Answer specifically and concisely.
3. For "I don't have time for [task]" without a specific date, reschedule due_date to tomorrow (or next week if requested) using update_task.
4. For routines like "Daily morning 4:30 to 5:30 is DSA preparation", call create_task with period="daily" and include the time in the title.
5. After executing tools, confirm the exact action taken in 1-2 clear sentences.`;

// ── POST /api/ai/chat — Main AI endpoint ──
aiRouter.post('/chat', async (c) => {
  const { DB } = c.env;
  let body = {};
  try {
    body = await c.req.json();
  } catch (e) {
    return c.json({ error: 'Invalid JSON request' }, 400);
  }

  const { message } = body;
  if (typeof message !== 'string' || !message.trim()) {
    return c.json({ error: 'Message is required' }, 400);
  }
  if (message.trim().length > 2000) {
    return c.json({ error: 'Message exceeds maximum length of 2000 characters' }, 400);
  }

  // Fetch current board state
  let tasks = [];
  try {
    const { results } = await DB.prepare(
      'SELECT id, title, column_name, due_date, period, is_checked, blocker_reason, updated_at FROM tasks ORDER BY column_name, position'
    ).all();
    tasks = results || [];
  } catch (dbErr) {
    console.error('Database query error in AI route:', dbErr.message);
  }

  const msgLower = message.toLowerCase().trim();

  // ═══════════════════════════════════════════════════════════════
  // 1. GROQ NATIVE AGENTIC TOOL CALLING (Primary Engine)
  // ═══════════════════════════════════════════════════════════════
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const tomorrowStr = new Date(now.getTime() + 86400000).toISOString().split('T')[0];
  const groqKey = c.env?.GROQ_API_KEY;

  if (groqKey && groqKey !== 'your_groq_api_key_here') {
    const groqModel = c.env?.GROQ_MODEL || 'llama-3.1-8b-instant';
    const contextTasks = tasks.slice(0, 100);
    const boardContext = contextTasks.length > 0
      ? `\n\nCurrent Board State (${todayStr}, tomorrow=${tomorrowStr}):\n${contextTasks.map(t =>
        `- [${t.column_name.toUpperCase()}] "${t.title}" | Due: ${t.due_date || 'none'} | Period: ${t.period} | Checked: ${t.is_checked ? 'yes' : 'no'}${t.blocker_reason ? ` | Blocked: ${t.blocker_reason}` : ''} | ID: ${t.id}`
      ).join('\n')}`
      : `\n\nThe board is currently empty (today=${todayStr}, tomorrow=${tomorrowStr}).`;

    const messages = [
      { role: 'system', content: SYSTEM_PROMPT + boardContext },
      { role: 'user', content: message.trim() },
    ];

    try {
      const groqResp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${groqKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: groqModel,
          messages,
          tools: AGENT_TOOLS,
          tool_choice: 'auto',
          max_tokens: 1024,
          temperature: 0.3,
        }),
      });

      if (groqResp.ok) {
        const groqData = await groqResp.json();
        const choiceMsg = groqData?.choices?.[0]?.message;

        // Execute native tool calls if Groq invoked any tools
        if (Array.isArray(choiceMsg?.tool_calls) && choiceMsg.tool_calls.length > 0) {
          const toolResults = [];
          let hasMutation = false;

          for (const tc of choiceMsg.tool_calls) {
            const fnName = tc?.function?.name;
            let fnArgs = {};
            try {
              fnArgs = JSON.parse(tc?.function?.arguments || '{}');
            } catch {
              fnArgs = {};
            }

            const execResult = await executeAgentTool(DB, fnName, fnArgs, tasks, tomorrowStr);
            if (execResult.mutated) hasMutation = true;
            toolResults.push({
              tool_call_id: tc.id,
              name: fnName,
              result: execResult,
            });
          }

          // Second pass: let Groq synthesize a specific natural-language confirmation
          let finalReply = null;
          try {
            const followUpMessages = [
              ...messages,
              choiceMsg,
              ...toolResults.map(tr => ({
                role: 'tool',
                tool_call_id: tr.tool_call_id,
                content: JSON.stringify(tr.result),
              })),
            ];
            const secondResp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${groqKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model: groqModel,
                messages: followUpMessages,
                max_tokens: 512,
                temperature: 0.4,
              }),
            });
            if (secondResp.ok) {
              const secondData = await secondResp.json();
              finalReply = secondData?.choices?.[0]?.message?.content?.trim() || null;
            }
          } catch (followErr) {
            console.warn('Groq follow-up synthesis skipped:', followErr.message);
          }

          const fallbackSummary = toolResults.map(tr => tr.result.summary || tr.result.error).filter(Boolean).join('\n');

          return c.json({
            type: hasMutation ? 'mutation' : 'conversation',
            engine: 'groq',
            tool_calls: toolResults.map(tr => ({ name: tr.name, success: tr.result.success })),
            message: finalReply || fallbackSummary || 'Done!',
          });
        }

        const content = choiceMsg?.content;
        if (typeof content === 'string' && content.trim()) {
          return c.json({
            type: 'conversation',
            engine: 'groq',
            message: content.replace(/<\/?tool_call>/g, '').trim(),
          });
        }
      } else {
        console.warn('Groq API error:', groqResp.status);
      }
    } catch (groqErr) {
      console.warn('Groq API request failed, falling back to local co-pilot:', groqErr.message);
    }
  } else {
    console.warn('GROQ_API_KEY is not configured; using deterministic co-pilot.');
  }

  // ═══════════════════════════════════════════════════════════════
  // 2. DETERMINISTIC AGENTIC FALLBACK (When Groq is Offline/Unset)
  // ═══════════════════════════════════════════════════════════════
  const isQuestion = /^(how|what|why|when|where|which|who|can i|could i|should i|is there|are there)\b/i.test(msgLower) || msgLower.endsWith('?');
  const isCreatePrefix = /^(add|create|new|schedule|insert|remind me to)\b/i.test(msgLower);

  // A. CANCEL / DELETE INTENT
  if (!isQuestion && !isCreatePrefix && /\b(cancel|delete|remove|purge|drop|trash|kill|discard)\b/i.test(msgLower)) {
    const match = findTaskMatch(message, tasks);
    if (match) {
      await DB.prepare('DELETE FROM tasks WHERE id = ?').bind(match.id).run();
      return c.json({
        type: 'mutation',
        engine: 'deterministic',
        mutation: { action: 'delete', task: { id: match.id, title: match.title } },
        result: { success: true },
        message: `Cancelled and deleted task **"${match.title}"** (${match.column_name.toUpperCase()}).`,
      });
    }
  }

  // B. RESCHEDULE / NO TIME INTENT
  if (!isQuestion && /\b(reschedule|postpone|no time|don't have time|dont have time|push back|defer)\b/i.test(msgLower)) {
    const match = findTaskMatch(message, tasks);
    if (match) {
      const newDate = parseDateNLP(message) || tomorrowStr;
      await DB.prepare('UPDATE tasks SET due_date = ?, updated_at = ? WHERE id = ?').bind(newDate, now.toISOString(), match.id).run();
      return c.json({
        type: 'mutation',
        engine: 'deterministic',
        mutation: { action: 'update', task: { id: match.id, due_date: newDate } },
        result: { success: true },
        message: `Rescheduled **"${match.title}"** to **${newDate}**.`,
      });
    }
  }

  // C. PRIORITIZE / MOVE INTENT
  if (!isQuestion && !isCreatePrefix && /\b(move|shift|transfer|put|prioritize|urgent|blocked|in progress)\b/i.test(msgLower)) {
    let targetCol = null;
    if (/\b(urgent|prioritize|priority)\b/i.test(msgLower)) targetCol = 'urgent';
    else if (/\b(progress|doing|start)\b/i.test(msgLower)) targetCol = 'inprogress';
    else if (/\b(block|blocked)\b/i.test(msgLower)) targetCol = 'blocked';
    else if (/\b(todo|to-do)\b/i.test(msgLower)) targetCol = 'todo';

    if (targetCol) {
      const match = findTaskMatch(message, tasks);
      if (match) {
        await DB.prepare('UPDATE tasks SET column_name = ?, updated_at = ? WHERE id = ?').bind(targetCol, now.toISOString(), match.id).run();
        return c.json({
          type: 'mutation',
          engine: 'deterministic',
          mutation: { action: 'move', task: { id: match.id, column_name: targetCol } },
          result: { success: true },
          message: `Moved **"${match.title}"** to **${targetCol.toUpperCase()}**.`,
        });
      }
    }
  }

  // D. CREATE / ROUTINE INTENT (Explicit add OR implicit daily/weekly/time-range routine)
  const hasRoutineOrTime = /\b(daily|weekly|monthly|every day|everyday|morning|evening)\b/i.test(msgLower) || /\b\d{1,2}:\d{2}\b/.test(msgLower);
  const isCreateIntent = !isQuestion && (isCreatePrefix || hasRoutineOrTime);

  if (isCreateIntent) {
    let targetCol = 'todo';
    if (/\b(urgent|high priority|critical)\b/i.test(msgLower)) targetCol = 'urgent';
    else if (/\b(progress|doing)\b/i.test(msgLower)) targetCol = 'inprogress';
    else if (/\b(block|blocked)\b/i.test(msgLower)) targetCol = 'blocked';

    let period = 'none';
    if (/\b(daily|every day|everyday)\b/i.test(msgLower)) period = 'daily';
    else if (/\bweekly\b/i.test(msgLower)) period = 'weekly';
    else if (/\bmonthly\b/i.test(msgLower)) period = 'monthly';

    const dueDate = parseDateNLP(message);

    let rawTitle = message
      .replace(/\b(add|create|insert|schedule|new|task|item|todo|to-do|please|could you|can you|remind me to|is)\b/gi, ' ')
      .replace(/\b(in urgent|to urgent|in todo|to todo|in progress|to progress|in blocked|to blocked)\b/gi, ' ')
      .replace(/\b(daily|weekly|monthly|every day|everyday)\b/gi, ' ')
      .replace(/\b(by|on|due|next)?\s*(today|tomorrow|yesterday|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi, ' ')
      .replace(/\bin\s+\d+\s+days?\b/gi, ' ')
      .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');

    if (rawTitle.length >= 2) {
      const boundedTitle = rawTitle.slice(0, 300);
      const finalTitle = boundedTitle.charAt(0).toUpperCase() + boundedTitle.slice(1);
      const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

      const posResult = await DB.prepare(
        'SELECT COALESCE(MAX(position), -1) + 1 as next_pos FROM tasks WHERE column_name = ?'
      ).bind(targetCol).first();

      await DB.prepare(
        `INSERT INTO tasks (id, title, column_name, due_date, period, blocker_reason, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`
      ).bind(id, finalTitle, targetCol, dueDate || null, period, posResult?.next_pos ?? 0, now.toISOString(), now.toISOString()).run();

      const recurrenceLabel = period !== 'none' ? ` (${period.toUpperCase()})` : '';
      const dueLabel = dueDate ? ` [Due: ${dueDate}]` : '';

      return c.json({
        type: 'mutation',
        engine: 'deterministic',
        mutation: { action: 'create', task: { id, title: finalTitle, column_name: targetCol, due_date: dueDate, period } },
        result: { success: true, id },
        message: `Created task **"${finalTitle}"** in **${targetCol.toUpperCase()}**${dueLabel}${recurrenceLabel}`,
      });
    }
  }

  // E. SPECIFIC QUERY INTENT
  let questionIntent = null;
  if (/\b(overdue|late|past due)\b/i.test(msgLower)) questionIntent = 'overdue';
  else if (/\b(focus|priority|priorities|next|what should i do)\b/i.test(msgLower)) questionIntent = 'focus';
  else if (/\b(summary|digest|status|overview|report|stats|board)\b/i.test(msgLower)) questionIntent = 'summary';

  if (questionIntent) {
    return c.json({
      type: 'conversation',
      engine: 'local-copilot',
      message: analyzeBoardLocally(tasks, questionIntent, message),
    });
  }

  return c.json({
    type: 'conversation',
    engine: 'local-copilot',
    message: `I didn't find a matching task or explicit command for "${message.trim()}". Try saying e.g. **"Add DSA preparation daily at 4:30 AM"**, **"Move A2Z DSA Sheet to urgent"**, **"Reschedule LeetCode to tomorrow"**, or **"Cancel login the builder center"**.`,
  });
});

// ── Execute a native Groq Agent Tool Call against D1 ──
async function executeAgentTool(db, toolName, args, tasks, tomorrowStr) {
  const now = new Date().toISOString();

  switch (toolName) {
    case 'create_task': {
      const title = typeof args.title === 'string' ? args.title.trim().slice(0, 300) : '';
      if (!title) return { success: false, mutated: false, error: 'Task title is required.' };
      const columnName = VALID_COLUMNS.has(args.column_name) ? args.column_name : 'todo';
      const period = VALID_PERIODS.has(args.period) ? args.period : 'none';
      const dueDate = args.due_date && /^\d{4}-\d{2}-\d{2}$/.test(args.due_date) ? args.due_date : null;
      const blockerReason = typeof args.blocker_reason === 'string' ? args.blocker_reason.slice(0, 500) : null;

      const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const posResult = await db.prepare(
        'SELECT COALESCE(MAX(position), -1) + 1 as next_pos FROM tasks WHERE column_name = ?'
      ).bind(columnName).first();

      await db.prepare(
        `INSERT INTO tasks (id, title, column_name, due_date, period, blocker_reason, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, title, columnName, dueDate, period, blockerReason, posResult?.next_pos ?? 0, now, now).run();

      return {
        success: true,
        mutated: true,
        id,
        title,
        column_name: columnName,
        period,
        due_date: dueDate,
        summary: `Created **"${title}"** in **${columnName.toUpperCase()}**${period !== 'none' ? ` (${period})` : ''}.`,
      };
    }

    case 'update_task': {
      const match = findTaskMatch(args.task_id_or_title, tasks);
      if (!match) return { success: false, mutated: false, error: `Task "${args.task_id_or_title}" not found.` };

      const newTitle = typeof args.title === 'string' && args.title.trim() ? args.title.trim().slice(0, 300) : match.title;
      const newCol = VALID_COLUMNS.has(args.column_name) ? args.column_name : match.column_name;
      const newPeriod = VALID_PERIODS.has(args.period) ? args.period : match.period;
      const newChecked = typeof args.is_checked === 'boolean' ? (args.is_checked ? 1 : 0) : match.is_checked;
      const newReason = args.blocker_reason !== undefined ? (args.blocker_reason || null) : match.blocker_reason;
      let newDue = match.due_date;
      if (args.due_date === '') newDue = null;
      else if (args.due_date && /^\d{4}-\d{2}-\d{2}$/.test(args.due_date)) newDue = args.due_date;
      else if (args.due_date === undefined && args.column_name === undefined && args.is_checked === undefined && args.title === undefined) {
        newDue = tomorrowStr;
      }

      await db.prepare(
        `UPDATE tasks SET title = ?, column_name = ?, due_date = ?, period = ?, is_checked = ?, blocker_reason = ?, updated_at = ? WHERE id = ?`
      ).bind(newTitle, newCol, newDue, newPeriod, newChecked, newReason, now, match.id).run();

      return {
        success: true,
        mutated: true,
        id: match.id,
        title: newTitle,
        column_name: newCol,
        due_date: newDue,
        summary: `Updated **"${newTitle}"**${newDue ? ` (due ${newDue})` : ''}.`,
      };
    }

    case 'move_task': {
      const match = findTaskMatch(args.task_id_or_title, tasks);
      if (!match) return { success: false, mutated: false, error: `Task "${args.task_id_or_title}" not found.` };
      if (!VALID_COLUMNS.has(args.column_name)) return { success: false, mutated: false, error: `Invalid column: ${args.column_name}` };

      const reason = args.blocker_reason !== undefined ? args.blocker_reason : match.blocker_reason;
      await db.prepare(
        'UPDATE tasks SET column_name = ?, blocker_reason = ?, updated_at = ? WHERE id = ?'
      ).bind(args.column_name, reason || null, now, match.id).run();

      return {
        success: true,
        mutated: true,
        id: match.id,
        title: match.title,
        column_name: args.column_name,
        summary: `Moved **"${match.title}"** to **${args.column_name.toUpperCase()}**.`,
      };
    }

    case 'delete_task': {
      const match = findTaskMatch(args.task_id_or_title, tasks);
      if (!match) return { success: false, mutated: false, error: `Task "${args.task_id_or_title}" not found.` };

      await db.prepare('DELETE FROM tasks WHERE id = ?').bind(match.id).run();
      return {
        success: true,
        mutated: true,
        id: match.id,
        title: match.title,
        summary: `Cancelled and deleted **"${match.title}"**.`,
      };
    }

    case 'query_tasks': {
      const today = new Date().toISOString().split('T')[0];
      const active = tasks.filter(t => !t.is_checked);
      const filter = args.filter || 'all';
      let filtered = active;
      if (filter === 'overdue') filtered = active.filter(t => t.due_date && t.due_date < today);
      else if (filter === 'due_today') filtered = active.filter(t => t.due_date === today);
      else if (['urgent', 'inprogress', 'blocked', 'todo'].includes(filter)) filtered = active.filter(t => t.column_name === filter);
      else if (['daily', 'weekly'].includes(filter)) filtered = active.filter(t => t.period === filter);

      return {
        success: true,
        mutated: false,
        filter,
        count: filtered.length,
        tasks: filtered.map(t => ({ id: t.id, title: t.title, column: t.column_name, due_date: t.due_date, period: t.period, blocker_reason: t.blocker_reason })),
      };
    }

    default:
      return { success: false, mutated: false, error: `Unknown tool: ${toolName}` };
  }
}

const VALID_ACTIONS = new Set(['create', 'update', 'delete', 'move']);
const VALID_COLUMNS = new Set(['todo', 'urgent', 'inprogress', 'blocked']);
const VALID_PERIODS = new Set(['none', 'daily', 'weekly', 'monthly']);

// ── Validate LLM-generated mutation payload before touching DB ──
function validateMutation(mutation) {
  if (!mutation || typeof mutation !== 'object') return 'Malformed mutation object';
  if (!VALID_ACTIONS.has(mutation.action)) return `Unsupported action: ${mutation.action}`;
  if (!mutation.task || typeof mutation.task !== 'object') return 'Missing task payload';

  const { action, task } = mutation;
  if (action === 'create' && (typeof task.title !== 'string' || !task.title.trim())) {
    return 'Task title is required';
  }
  if (task.title !== undefined && (typeof task.title !== 'string' || task.title.trim().length > 300)) {
    return 'Task title must be at most 300 characters';
  }
  if (task.column_name !== undefined && !VALID_COLUMNS.has(task.column_name)) {
    return `Invalid column: ${task.column_name}`;
  }
  if (task.period !== undefined && !VALID_PERIODS.has(task.period)) {
    return `Invalid period: ${task.period}`;
  }
  if (task.due_date !== undefined && task.due_date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(task.due_date))) {
    return 'Invalid due_date format';
  }
  return null;
}

// ── Execute a kanban mutation from AI ──
async function executeMutation(db, mutation, tasks = []) {
  const { action, task } = mutation;
  const now = new Date().toISOString();

  switch (action) {
    case 'create': {
      const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const columnName = VALID_COLUMNS.has(task.column_name) ? task.column_name : 'todo';
      const title = task.title.trim().slice(0, 300);
      const posResult = await db.prepare(
        'SELECT COALESCE(MAX(position), -1) + 1 as next_pos FROM tasks WHERE column_name = ?'
      ).bind(columnName).first();

      await db.prepare(
        `INSERT INTO tasks (id, title, column_name, due_date, period, blocker_reason, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id, title, columnName, task.due_date || null,
        VALID_PERIODS.has(task.period) ? task.period : 'none',
        task.blocker_reason || null, posResult?.next_pos ?? 0, now, now
      ).run();

      return { success: true, id, action: 'created' };
    }

    case 'update': {
      if (!task.id) return { success: false, error: 'Task ID required for update' };

      const existing = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(task.id).first();
      if (!existing) return { success: false, error: 'Task not found' };

      await db.prepare(
        `UPDATE tasks SET title = ?, column_name = ?, due_date = ?, period = ?,
         blocker_reason = ?, updated_at = ? WHERE id = ?`
      ).bind(
        task.title ? task.title.trim().slice(0, 300) : existing.title,
        VALID_COLUMNS.has(task.column_name) ? task.column_name : existing.column_name,
        task.due_date !== undefined ? task.due_date : existing.due_date,
        VALID_PERIODS.has(task.period) ? task.period : existing.period,
        task.blocker_reason !== undefined ? task.blocker_reason : existing.blocker_reason,
        now, task.id
      ).run();

      return { success: true, id: task.id, action: 'updated' };
    }

    case 'delete': {
      let targetId = task.id;
      let targetTitle = task.title || task.title_match;
      if (!targetId && targetTitle) {
        const found = findTaskMatch(targetTitle, tasks);
        if (found) {
          targetId = found.id;
          targetTitle = found.title;
        }
      }
      if (!targetId) return { success: false, error: 'Could not find a matching task to delete' };
      await db.prepare('DELETE FROM tasks WHERE id = ?').bind(targetId).run();
      return { success: true, id: targetId, title: targetTitle, action: 'deleted' };
    }

    case 'move': {
      let targetId = task.id;
      let targetTitle = task.title || task.title_match;
      if (!targetId && targetTitle) {
        const found = findTaskMatch(targetTitle, tasks);
        if (found) {
          targetId = found.id;
          targetTitle = found.title;
        }
      }
      if (!targetId || !VALID_COLUMNS.has(task.column_name)) {
        return { success: false, error: 'Could not find a matching task or valid target column' };
      }
      await db.prepare(
        'UPDATE tasks SET column_name = ?, updated_at = ? WHERE id = ?'
      ).bind(task.column_name, now, targetId).run();
      return { success: true, id: targetId, title: targetTitle, action: 'moved', to: task.column_name };
    }

    default:
      return { success: false, error: `Unknown action: ${action}` };
  }
}

// ── Human-readable mutation description ──
function getMutationDescription(mutation) {
  const { action, task } = mutation;
  switch (action) {
    case 'create': return `Created task "${task.title}" in ${task.column_name || 'todo'}`;
    case 'update': return `Updated task "${task.title || task.id}"`;
    case 'delete': return `Deleted task ${task.id}`;
    case 'move': return `Moved task to ${task.column_name}`;
    default: return `Performed ${action}`;
  }
}
