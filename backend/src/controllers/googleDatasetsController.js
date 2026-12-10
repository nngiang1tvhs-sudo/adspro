const db = require('../config/database');
const { asyncHandler, success, error } = require('../utils/response');
const datasets = require('../services/googleDatasets');

const list = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const [result, rules, backoff] = await Promise.all([
    db.query(`SELECT ${datasets.columns} FROM google_datasets d JOIN ad_accounts a ON a.id = d.account_id
              WHERE d.user_id = $1 ORDER BY d.id`, [userId]),
    datasets.readRules(db, userId),
    db.query('SELECT retry_at FROM google_dataset_backoff WHERE user_id = $1 AND retry_at > NOW()', [userId]),
  ]);
  return success(res, {
    datasets: result.rows.map(dataset => ({ ...dataset, rules: datasets.dependentRules(dataset, rules) })),
    retry_at: backoff.rows[0]?.retry_at,
  });
});

const save = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const id = req.params.id;
  const { account_id, scope, time_range, interval_minutes, enabled = true } = req.body;
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 100 || !Number.isInteger(account_id) || account_id <= 0 ||
      !['campaign', 'ad_group', 'ad'].includes(scope) || !datasets.ranges.includes(time_range) ||
      !datasets.intervals.includes(interval_minutes) || typeof enabled !== 'boolean') {
    return error(res, 'Cấu hình bộ dữ liệu không hợp lệ', 400);
  }

  let result;
  try {
    result = await db.transaction(async client => {
      const account = await client.query(
        "SELECT id FROM ad_accounts WHERE id = $1 AND user_id = $2 AND platform = 'google'", [account_id, userId]
      );
      if (!account.rowCount) return { status: 404, message: 'Không tìm thấy tài khoản Google Ads' };
      const values = [userId, account_id, name, scope, time_range, interval_minutes, enabled];
      if (!id) {
        await client.query(
          `INSERT INTO google_datasets (user_id, account_id, name, scope, time_range, interval_minutes, enabled)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`, values
        );
        return {};
      }

      const lock = await client.query('SELECT pg_try_advisory_xact_lock(18437, $1) AS locked', [userId]);
      if (!lock.rows[0].locked) return { status: 409, message: 'Đang đồng bộ, hãy thử lại khi hoàn tất' };

      const { rows: [old] } = await client.query(
        'SELECT account_id, scope, time_range, enabled FROM google_datasets WHERE user_id = $1 AND id = $2', [userId, id]
      );
      if (!old) return { status: 404, message: 'Không tìm thấy bộ dữ liệu' };
      const changed = old.account_id !== account_id || old.scope !== scope || old.time_range !== time_range;
      if (changed || (old.enabled && !enabled)) {
        await client.query('LOCK TABLE rules IN SHARE MODE');
        const rules = datasets.dependentRules(old, await datasets.readRules(client, userId));
        if (rules.length) return { status: 409, message: 'Bộ dữ liệu đang được rule sử dụng', rules };
      }

      await client.query(
        `UPDATE google_datasets SET account_id = $2, name = $3, scope = $4, time_range = $5,
           interval_minutes = $6, enabled = $7,
           last_slot = CASE WHEN interval_minutes <> $6 OR $9 THEN NULL ELSE last_slot END,
           snapshot = CASE WHEN $9 THEN NULL ELSE snapshot END,
           snapshot_range = CASE WHEN $9 THEN NULL ELSE snapshot_range END,
           last_success_at = CASE WHEN $9 THEN NULL ELSE last_success_at END,
           last_attempt_at = CASE WHEN $9 THEN NULL ELSE last_attempt_at END,
           last_error = CASE WHEN $9 THEN NULL ELSE last_error END,
           read_attempts = CASE WHEN $9 THEN 0 ELSE read_attempts END,
           running_since = NULL,
           item_count = CASE WHEN $9 THEN NULL ELSE item_count END
         WHERE user_id = $1 AND id = $8`, [...values, id, changed]
      );
      return {};
    });
  } catch (err) {
    if (err.code === '23505') return error(res, 'Đã có bộ dữ liệu cho tài khoản, cấp và khoảng ngày này', 409);
    throw err;
  }
  if (result.status) return error(res, result.rules?.length
    ? `${result.message}: ${result.rules.map(rule => rule.name).join(', ')}`
    : result.message, result.status);
  return success(res, null, 'Đã lưu bộ dữ liệu', id ? 200 : 201);
});

const remove = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const id = req.params.id;
  const result = await db.transaction(async client => {
    const lock = await client.query('SELECT pg_try_advisory_xact_lock(18437, $1) AS locked', [userId]);
    if (!lock.rows[0].locked) return { status: 409, message: 'Đang đồng bộ, hãy thử lại khi hoàn tất' };
    const { rows: [dataset] } = await client.query(
      'SELECT account_id, scope, time_range FROM google_datasets WHERE user_id = $1 AND id = $2', [userId, id]
    );
    if (!dataset) return { status: 404, message: 'Không tìm thấy bộ dữ liệu' };
    await client.query('LOCK TABLE rules IN SHARE MODE');
    const rules = datasets.dependentRules(dataset, await datasets.readRules(client, userId));
    if (rules.length) return { status: 409, message: `Bộ dữ liệu đang được rule sử dụng: ${rules.map(rule => rule.name).join(', ')}` };
    await client.query('DELETE FROM google_datasets WHERE user_id = $1 AND id = $2', [userId, id]);
    return {};
  });
  if (result.status) return error(res, result.message, result.status);
  return success(res, null, 'Đã xóa bộ dữ liệu');
});

const preview = asyncHandler(async (req, res) => {
  const { rows: [data] } = await db.query(
    `SELECT d.snapshot_range, d.last_success_at, d.item_count, COALESCE(sample.items, '[]'::jsonb) AS items
     FROM google_datasets d
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(item || jsonb_build_object('metrics', d.snapshot -> (item ->> 'external_id'))) AS items
       FROM (SELECT item FROM jsonb_array_elements(d.snapshot -> '__items__') AS item LIMIT 30) AS matched
     ) AS sample ON TRUE WHERE d.user_id = $1 AND d.id = $2`,
    [req.user.id, req.params.id]
  );
  if (!data) return error(res, 'Không tìm thấy bộ dữ liệu', 404);
  return success(res, data);
});

const sync = asyncHandler(async (req, res) => {
  const { rowCount } = await db.query('SELECT 1 FROM google_datasets WHERE id = $1 AND user_id = $2',
    [req.params.id, req.user.id]);
  if (!rowCount) return error(res, 'Không tìm thấy bộ dữ liệu', 404);
  const result = await datasets.runDataset(req.user.id, req.params.id);
  if (result.error) return error(res, result.error, 502);
  if (result.skipped) {
    const message = result.retry_at ? `${result.skipped} đến ${new Date(result.retry_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}` : result.skipped;
    return error(res, message, result.retry_at ? 429 : 409);
  }
  return success(res, null, 'Đã lấy dữ liệu Google Ads');
});

module.exports = { list, save, remove, preview, sync };
