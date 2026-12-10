const { query, getClient } = require('../config/database');
const googleAds = require('./googleAdsService');
const { getDateRange, collectUniqueTimeRanges } = require('./rulesEngine');
const logger = require('../utils/logger');

const ranges = ['today', 'yesterday', '3d', '5d', '7d', '14d', '30d', 'this_month', 'last_month', 'all_time', 'all', '180d'];
const intervals = [5, 10, 15, 30, 60, 120, 360, 720, 1440];
const columns = `d.id, d.account_id, d.name, d.scope, d.time_range, d.interval_minutes, d.enabled,
  d.last_attempt_at, d.running_since, d.last_success_at, d.last_error, d.read_attempts,
  d.snapshot_range, d.item_count, a.account_name`;

const canonicalRange = (range) => range === 'lifetime' ? 'all_time' : range;
const dependentRules = (dataset, rules) => rules.filter(rule =>
  rule.scope === dataset.scope &&
  (rule.account_id === null || rule.account_id === dataset.account_id) &&
  collectUniqueTimeRanges(rule.conditions).some(range => canonicalRange(range) === dataset.time_range)
).map(({ id, name, is_active }) => ({ id, name, is_active }));

const readRules = async (db, userId) => (await db.query(
  "SELECT id, name, is_active, scope, account_id, conditions FROM rules WHERE user_id = $1 AND platform = 'google' ORDER BY name",
  [userId]
)).rows;

const runDataset = async (userId, id, scheduled = false) => {
  const client = await getClient();
  let locked = false;
  try {
    // Serialise dataset reads for a user so the next read sees any Google backoff.
    const lock = await client.query('SELECT pg_try_advisory_lock(18437, $1) AS locked', [userId]);
    locked = lock.rows[0].locked;
    if (!locked) return { skipped: 'Đang đồng bộ một bộ dữ liệu Google khác' };

    const backoff = await client.query('SELECT retry_at FROM google_dataset_backoff WHERE user_id = $1 AND retry_at > NOW()', [userId]);
    if (backoff.rowCount) return { skipped: 'Google yêu cầu tạm chờ trước khi đồng bộ', retry_at: backoff.rows[0].retry_at };

    const result = await client.query(
      `UPDATE google_datasets d
       SET running_since = NOW(), last_attempt_at = NOW(), read_attempts = read_attempts + 1,
           last_slot = FLOOR(EXTRACT(EPOCH FROM (NOW() + INTERVAL '7 hours')) / (d.interval_minutes * 60))
       FROM ad_accounts a
       WHERE d.id = $1 AND d.user_id = $2 AND a.id = d.account_id AND a.status = 'active'
         AND (NOT $3::boolean OR (d.enabled AND d.last_slot IS DISTINCT FROM
           FLOOR(EXTRACT(EPOCH FROM (NOW() + INTERVAL '7 hours')) / (d.interval_minutes * 60))::bigint))
       RETURNING d.scope, d.time_range, a.credentials`, [id, userId, scheduled]
    );
    if (!result.rowCount) return { skipped: 'Bộ dữ liệu hoặc tài khoản chưa sẵn sàng' };

    const { scope, time_range, credentials } = result.rows[0];
    const dateRange = getDateRange(time_range);
    try {
      const snapshot = await googleAds.getAllScopeMetrics(credentials, dateRange, scope);
      await client.query(
        `UPDATE google_datasets SET snapshot = $2, snapshot_range = $3, item_count = $4,
           last_success_at = NOW(), running_since = NULL, last_error = NULL WHERE id = $1`,
        [id, JSON.stringify(snapshot), JSON.stringify(dateRange), snapshot.__items__.length]
      );
      return { synced: true };
    } catch (err) {
      const delay = err.message.match(/retry (?:in|after)\s+(\d+)\s*seconds?/i);
      if (delay && Number(delay[1]) > 0) {
        await client.query(
          `INSERT INTO google_dataset_backoff (user_id, retry_at)
           VALUES ($1, NOW() + $2 * INTERVAL '1 second')
           ON CONFLICT (user_id) DO UPDATE SET retry_at = GREATEST(google_dataset_backoff.retry_at, EXCLUDED.retry_at)`,
          [userId, Number(delay[1])]
        );
      }
      await client.query('UPDATE google_datasets SET last_error = $2, running_since = NULL WHERE id = $1', [id, err.message]);
      return { error: err.message };
    }
  } finally {
    try {
      if (locked) await client.query('SELECT pg_advisory_unlock(18437, $1)', [userId]);
      client.release();
    } catch (err) {
      client.release(err);
    }
  }
};

const syncDueDatasets = async () => {
  const { rows } = await query(
    `SELECT d.id, d.user_id FROM google_datasets d JOIN ad_accounts a ON a.id = d.account_id
     WHERE d.enabled AND a.status = 'active' AND d.last_slot IS DISTINCT FROM
       FLOOR(EXTRACT(EPOCH FROM (NOW() + INTERVAL '7 hours')) / (d.interval_minutes * 60))::bigint
     ORDER BY d.last_attempt_at NULLS FIRST, d.id`
  );
  const pausedUsers = new Set();
  for (const dataset of rows) {
    if (pausedUsers.has(dataset.user_id)) continue;
    const result = await runDataset(dataset.user_id, dataset.id, true);
    if (result.retry_at) pausedUsers.add(dataset.user_id);
    if (result.error) logger.warn(`Google dataset ${dataset.id}: ${result.error}`);
  }
};

module.exports = { ranges, intervals, columns, dependentRules, readRules, runDataset, syncDueDatasets };
