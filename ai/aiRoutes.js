const express = require('express');
const { generateReply } = require('./aiProvider');

const router = express.Router();
const Task = require('../Schemas/taskSchema');
const Expense = require('../Schemas/expensesSchema');

function buildTaskContext(tasks) {
    const today = new Date().toDateString();
    if (tasks.length === 0) {
        return `Today is ${today}. The user has no tasks yet.`;
    }

    const open = tasks.filter((t) => !t.done);
    const high = open.filter((t) => String(t.priority).toLowerCase() === 'high');

    const lines = tasks.map(
        (t) =>
            `- [${t.done ? 'done' : 'open'}] ${String(t.name).slice(0, 100)} (priority: ${t.priority})`,
    );

    return [
        `Today is ${today}.`,
        `The user has ${tasks.length} tasks: ${open.length} open (${high.length} high priority) and ${tasks.length - open.length} done.`,
        'Tasks:',
        ...lines,
    ].join('\n');
}

function buildExpenseContext(expenses) {
    if (expenses.length === 0) return 'The user has no expenses yet.';

    const amountOf = (e) => Number(e.amount) || 0;
    const total = expenses.reduce((sum, e) => sum + amountOf(e), 0);

    const byCategory = {};
    for (const e of expenses) {
        const key = String(e.category || 'Other').slice(0, 40);
        byCategory[key] = (byCategory[key] || 0) + amountOf(e);
    }
    const categoryLines = Object.entries(byCategory)
        .sort((a, b) => b[1] - a[1])
        .map(([cat, amt]) => `- ${cat}: ${amt}`);

    const month = new Date().toISOString().slice(0, 7);
    const monthTotal = expenses
        .filter((e) => String(e.date || '').startsWith(month))
        .reduce((sum, e) => sum + amountOf(e), 0);

    const recent = [...expenses]
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))
        .slice(0, 15)
        .map((e) => {
            const note = e.note ? ` (${String(e.note).slice(0, 60)})` : '';
            return `- ${e.date}: ${amountOf(e)} on ${String(e.category).slice(0, 40)}${note}`;
        });

    return [
        `Expenses: ${expenses.length} entries, total spent ${total}, spent this month ${monthTotal}.`,
        'Spending by category (highest first):',
        ...categoryLines,
        'Most recent expenses:',
        ...recent,
    ].join('\n');
}

router.post('/chat', async (req, res) => {
    try {
         const { messages } = req.body;

        if (!Array.isArray(messages) || messages.length === 0) {
            return res.status(400).json({ error: 'messages is required' });
        }

        let clean = messages
            .filter((m) => m && typeof m.content === 'string' && m.content.trim())
            .slice(-20)
            .map((m) => ({
                role: m.role === 'assistant' ? 'assistant' : 'user',
                content: m.content.slice(0, 2000),
            }));

        while (clean.length && clean[0].role !== 'user') clean.shift();

        if (clean.length === 0) {
            return res.status(400).json({ error: 'No valid user message' });
        }

        const [tasks, expenses] = await Promise.all([
            Task.find({ user: req.user.id }).limit(50).lean(),
            Expense.find({ user: req.user.id }).sort({ _id: -1 }).limit(200).lean(),
        ]);
        const context = [buildTaskContext(tasks), buildExpenseContext(expenses)].join('\n\n');
        const reply = await generateReply(clean, context);
        res.json({ reply });
    } catch (e) {
            console.log(e.message);
            if (e.status === 503 || e.status === 429) {
             return res.status(503).json({ error: 'The AI is busy right now. Please try again in a moment.' });
            }
        }
});

module.exports = router;