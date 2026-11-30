const User = require('../models/User');
const Bill = require('../models/Bill');
const { sendEmail } = require('../config/mailer');
const { getMonthlySpending } = require('./budgetSpendService');
const { BUDGET_ALERT_THRESHOLD_PERCENT: BUDGET_ALERT_THRESHOLD } = require('./financialCalculations.js');
const { normalizeCategory } = require('../utils/categories.js');

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

// 1. Bill Reminders Check
const checkBillReminders = async (user) => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const endOfTomorrow = new Date(tomorrow.setHours(23, 59, 59, 999));
  const startOfTomorrow = new Date(tomorrow.setHours(0, 0, 0, 0));

  const upcomingBills = await Bill.find({
    user: user._id,
    isPaid: { $ne: true },
    dueDate: { $gte: startOfTomorrow, $lte: endOfTomorrow },
  });

  for (const bill of upcomingBills) {
    console.log(`Sending bill reminder to ${user.email} for ${bill.name}`);
    await sendEmail({
      to: user.email,
      subject: `Upcoming Bill Reminder: ${bill.name}`,
      text: `Hi ${user.name},\n\nThis is a reminder that your bill for ${bill.name} (Amount: $${bill.amount}) is due tomorrow, ${new Date(bill.dueDate).toLocaleDateString()}.\n\n- PFM Dashboard`,
      html: `<p>Hi ${user.name},</p><p>This is a reminder that your bill for <b>${bill.name}</b> (Amount: <b>$${bill.amount}</b>) is due tomorrow, ${new Date(bill.dueDate).toLocaleDateString()}.</p><p>- PFM Dashboard</p>`,
    });
  }
};

// Claims the alert atomically so overlapping runs cannot both send it.
const claimBudgetAlert = async (user, claim) => {
  const result = await User.updateOne(
    { _id: user._id, budgetAlertLog: { $not: { $elemMatch: claim } } },
    { $push: { budgetAlertLog: { ...claim, sentAt: new Date() } } }
  );

  return result.modifiedCount === 1;
};

const releaseBudgetAlert = (user, claim) =>
  User.updateOne({ _id: user._id }, { $pull: { budgetAlertLog: claim } });

// 2. Budget Alerts Check
const checkBudgetAlerts = async (user, now = new Date()) => {
  const budgets = (user.budgets || []).filter((budget) => Number(budget.limit) > 0);

  if (budgets.length === 0) {
    return;
  }

  const { period, totals } = await getMonthlySpending(user, now);

  for (const budget of budgets) {
    const category = normalizeCategory(budget.category);
    const limit = Number(budget.limit);
    const spent = totals[category] || 0;
    const percentage = (spent / limit) * 100;

    if (percentage < BUDGET_ALERT_THRESHOLD) {
      continue;
    }

    const claim = { period, category, threshold: BUDGET_ALERT_THRESHOLD };

    if (!(await claimBudgetAlert(user, claim))) {
      continue;
    }

    const safeName = escapeHtml(user.name);
    const safeCategory = escapeHtml(category);
    const spentText = spent.toFixed(2);
    const percentText = percentage.toFixed(0);

    try {
      console.log(`Sending budget alert to ${user.email} for ${category}`);
      await sendEmail({
        to: user.email,
        subject: `Budget Alert: ${category}`,
        text: `Hi ${user.name},\n\nYou have spent $${spentText} of your $${limit} monthly budget for ${category} (${percentText}%) this month.\n\n- PFM Dashboard`,
        html: `<p>Hi ${safeName},</p><p>You have spent <b>$${spentText}</b> of your <b>$${limit}</b> monthly budget for ${safeCategory} (<b>${percentText}%</b>) this month.</p><p>- PFM Dashboard</p>`,
      });
    } catch (error) {
      await releaseBudgetAlert(user, claim);
      console.error(`Budget alert email failed for ${user.email} (${category}):`, error.message);
    }
  }
};

// Main function jo sabko check karega
const runChecks = async () => {
  console.log('Running daily notification checks...');
  const users = await User.find({});

  for (const user of users) {
    try {
      if (user.notificationPreferences.sendBillAlerts) {
        await checkBillReminders(user);
      }
      if (user.notificationPreferences.sendBudgetAlerts) {
        await checkBudgetAlerts(user);
      }
    } catch (error) {
      // Ek user fail hua, koi baat nahin. Agle par jaao.
      console.error(`Failed to process notifications for user ${user.email}:`, error.message);
    }
  }
  console.log('Daily checks complete.');
};

module.exports = { runChecks, checkBudgetAlerts };
