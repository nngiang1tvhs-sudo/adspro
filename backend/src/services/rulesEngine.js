const { query } = require('../config/database');
const { getService } = require('./platformService');
const logger = require('../utils/logger');
const { logEvent, EVENT_TYPES } = require('../utils/audit');
const { sendRuleNotification } = require('./emailService');
const dayjs = require('dayjs');
const utc = require('dayjs/plugin/utc');
const timezone = require('dayjs/plugin/timezone');
dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Rules Engine
 *
 * Luồng chạy:
 * 1. Xác định platform + account
 * 2. Với mỗi timeRange trong conditions → gọi getCampaigns(credentials, { from, to }) trực tiếp
 *    (y hệt tab chiến dịch, không dùng DB cache)
 * 3. Lọc targets theo target_mode, target_status_filter
 * 4. So sánh điều kiện với dữ liệu API đúng khoảng thời gian
 * 5. Thực thi action
 *
 * Lưu ý riêng cho Google Ads: đối tượng ĐO LƯỜNG (scope: campaign/ad_group/ad) có thể khác
 * đối tượng THỰC SỰ được tắt/bật. Google chỉ tắt/bật ổn định ở cấp quảng cáo (ad_group_ad) —
 * campaign/ad_group không đảm bảo mutate được qua API. Vì vậy khi scope là campaign/ad_group,
 * action pause/enable luôn cascade xuống toàn bộ quảng cáo con thay vì tắt/bật trực tiếp
 * campaign/ad_group (xem executeAction + cascadeToggleChildAds trong googleAdsService.js).
 */

const OPERATORS = {
  '>':  (a, b) => Number(a) > Number(b),
  '<':  (a, b) => Number(a) < Number(b),
  '=':  (a, b) => Number(a) === Number(b),
  '>=': (a, b) => Number(a) >= Number(b),
  '<=': (a, b) => Number(a) <= Number(b),
  '!=': (a, b) => Number(a) !== Number(b),
};

const STRING_OPS = {
  contains:     (name, val) => name.toLowerCase().includes(val.toLowerCase()),
  not_contains: (name, val) => !name.toLowerCase().includes(val.toLowerCase()),
  starts_with:  (name, val) => name.toLowerCase().startsWith(val.toLowerCase()),
  ends_with:    (name, val) => name.toLowerCase().endsWith(val.toLowerCase()),
  equals:       (name, val) => name.toLowerCase() === val.toLowerCase(),
  not_equals:   (name, val) => name.toLowerCase() !== val.toLowerCase(),
};

/**
 * Chuyển timeRange thành { from, to } theo giờ Việt Nam (UTC+7)
 */
const getDateRange = (timeRange) => {
  const vn = dayjs().tz('Asia/Ho_Chi_Minh');
  const today = vn.format('YYYY-MM-DD');
  switch (timeRange) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = vn.subtract(1, 'day').format('YYYY-MM-DD');
      return { from: y, to: y };
    }
    case '3d':
      return { from: vn.subtract(2, 'day').format('YYYY-MM-DD'), to: today };
    case '5d':
      return { from: vn.subtract(4, 'day').format('YYYY-MM-DD'), to: today };
    case '7d':
      return { from: vn.subtract(6, 'day').format('YYYY-MM-DD'), to: today };
    case '14d':
      return { from: vn.subtract(13, 'day').format('YYYY-MM-DD'), to: today };
    case '30d':
      return { from: vn.subtract(29, 'day').format('YYYY-MM-DD'), to: today };
    case 'this_month':
      return { from: vn.startOf('month').format('YYYY-MM-DD'), to: today };
    case 'last_month': {
      const lm = vn.subtract(1, 'month');
      return { from: lm.startOf('month').format('YYYY-MM-DD'), to: lm.endOf('month').format('YYYY-MM-DD') };
    }
    case '180d':
      return { from: vn.subtract(179, 'day').format('YYYY-MM-DD'), to: today };
    case 'lifetime':
    case 'all_time':
      // Facebook: buildInsightsTimeParam → date_preset(maximum)
      // TikTok: getCampaigns → lifetime:true
      // Google: getCampaigns → dateRange.from === 'ALL_TIME'
      return { from: 'ALL_TIME', to: 'ALL_TIME' };
    case 'all':
    default:
      return { from: vn.subtract(30, 'day').format('YYYY-MM-DD'), to: today };
  }
};

/**
 * Recursively collect unique time ranges from flat or nested-group conditions
 */
const collectUniqueTimeRanges = (items) => {
  const ranges = new Set();
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (item.type === 'group') {
        walk(item.conditions || []);
      } else if (item.metric && item.metric !== 'time' && item.metric !== 'name') {
        ranges.add(item.timeRange || 'today');
      }
    }
  };
  walk(items);
  if (ranges.size === 0) ranges.add('today');
  return [...ranges];
};

/**
 * Recursively check if any evaluation in the tree has live API data
 */
const hasLiveMetrics = (evals) => {
  if (!Array.isArray(evals)) return false;
  return evals.some(ev => {
    if (ev.type === 'group') return hasLiveMetrics(ev.evaluations);
    return ev.source?.startsWith('api_') && !ev.source.endsWith('_not_found');
  });
};

const hasCompleteSnapshotValues = (evaluations) => evaluations.every(ev =>
  ev.type === 'group' ? hasCompleteSnapshotValues(ev.evaluations) : !ev.source?.endsWith('_not_found')
);

/**
 * Lấy giá trị metric từ apiMetricsByRange.
 * apiMetricsByRange[timeRange][external_id] = metrics object từ getCampaigns/getAdGroups
 */
const getMetricValue = (object, metric, timeRange, apiMetricsByRange) => {
  if (metric === 'time' || metric === 'name') return { value: null, source: 'skip' };

  const tr = timeRange || 'today';
  const rangeMap = apiMetricsByRange[tr] || {};
  const apiMetrics = rangeMap[String(object.external_id)];

  if (apiMetrics !== undefined) {
    const val = apiMetrics[metric];
    const numVal = (val !== undefined && val !== null) ? Number(val) : 0;
    return { value: numVal, source: `api_${tr}` };
  }

  // Không tìm thấy trong API data → trả về 0
  return { value: 0, source: `api_${tr}_not_found` };
};

/**
 * Đánh giá 1 condition
 */
const evaluateCondition = (condition, object, account, apiMetricsByRange) => {
  if (condition.metric === 'time') {
    const now = dayjs().tz('Asia/Ho_Chi_Minh');
    const currentMinutes = now.hour() * 60 + now.minute();
    const [sH, sM] = (condition.timeStart || '00:00').split(':').map(Number);
    const [eH, eM] = (condition.timeEnd || '23:59').split(':').map(Number);
    const startMin = sH * 60 + sM;
    const endMin   = eH * 60 + eM;
    const passed = currentMinutes >= startMin && currentMinutes <= endMin;
    return { passed, actualValue: `${now.format('HH:mm')}`, source: 'time_check' };
  }

  if (condition.metric === 'name') {
    const nameOp = STRING_OPS[condition.operator];
    if (!nameOp) return { passed: false, actualValue: null, source: 'unknown_op' };
    const objectName = object.name || '';
    const condValue  = String(condition.value || '');
    if (!condValue) return { passed: false, actualValue: null, source: 'empty_value' };
    return { passed: nameOp(objectName, condValue), actualValue: objectName, source: 'name_check' };
  }

  const { value, source } = getMetricValue(object, condition.metric, condition.timeRange || 'today', apiMetricsByRange);
  if (value === null) return { passed: false, actualValue: null, source };

  const op = OPERATORS[condition.operator];
  if (!op) return { passed: false, actualValue: value, source };

  return { passed: op(value, condition.value), actualValue: value, source };
};

/**
 * Đánh giá tất cả conditions
 */
const evaluateAllConditions = (conditions, logic, object, account, apiMetricsByRange) => {
  if (!conditions || conditions.length === 0) return { passed: false, evaluations: [] };

  const results = [];
  for (const cond of conditions) {
    const r = evaluateCondition(cond, object, account, apiMetricsByRange);
    results.push({ condition: cond, result: r.passed, actualValue: r.actualValue, source: r.source });
  }

  const passed = logic === 'OR'
    ? results.some(r => r.result)
    : results.every(r => r.result);

  return { passed, evaluations: results };
};

/**
 * Thực thi 1 action
 */
const executeAction = async (action, object, account, rule, evaluations = [], recordAdStatus) => {
  const service = getService(account.platform);
  try {
    switch (action.type) {
      case 'pause':
      case 'tat':
      case 'turn_off': {
        // Google chỉ tắt/bật ổn định ở cấp quảng cáo (ad_group_ad) — campaign/ad_group không
        // đảm bảo mutate được qua API (không chỉ riêng chiến dịch Video/TrueView). Vì vậy với
        // scope campaign/ad_group, action luôn cascade thẳng xuống tắt toàn bộ quảng cáo con,
        // không thử mutate trực tiếp campaign/ad_group nữa. scope='ad' vẫn tắt trực tiếp quảng
        // cáo đó như bình thường.
        const isGoogleParentScope = account.platform === 'google' && ['campaign', 'ad_group'].includes(object.type);

        let apiErr = null;
        let cascade = null;

        if (isGoogleParentScope) {
          cascade = await service.cascadeToggleChildAds(
            account.credentials,
            object.type === 'campaign' ? { campaignExternalId: object.external_id } : { adGroupExternalId: object.external_id },
            false
          );
          if (!cascade.success) apiErr = new Error(cascade.message || 'Không thể tắt quảng cáo con');
        } else {
          try {
            if (service.toggleObjectStatus) {
              await service.toggleObjectStatus(account.credentials, object.external_id, object.type, false);
            } else {
              await service.toggleCampaignStatus(account.credentials, object.external_id, false);
            }
          } catch (e) { apiErr = e; }
        }

        const cascaded = cascade?.success && cascade.count > 0;
        // count === 0 tức là không còn quảng cáo nào đang bật bên dưới — đã tắt xong từ lần
        // chạy trước rồi (campaign/ad_group.status của Google không phản ánh đúng thực tế nên
        // rule cứ khớp điều kiện mãi, nhưng không có gì mới để làm/báo cả).
        const cascadeNoop = cascade?.success && cascade.count === 0;

        if (recordAdStatus && account.platform === 'google' && !apiErr) {
          const changedIds = isGoogleParentScope ? cascade.adExternalIds : [object.external_id];
          if (changedIds.length) await recordAdStatus(account.id, changedIds, 'PAUSED');
        }

        if (cascaded) {
          try {
            await query('UPDATE ads SET status = $1 WHERE external_id = ANY($2)', ['PAUSED', cascade.adExternalIds]);
          } catch (dbErr) {
            logger.warn(`Cache DB update skipped [cascade pause ads]: ${dbErr.message}`);
          }
        } else if (!isGoogleParentScope && !apiErr) {
          // Cập nhật cache DB — chỉ có hiệu lực khi target đến từ DB (campaign scope)
          try {
            if (object.type === 'campaign') await query('UPDATE campaigns SET status = $1 WHERE id = $2', ['PAUSED', object.id]);
            else if (object.type === 'ad_group') await query('UPDATE ad_groups SET status = $1 WHERE external_id = $2', ['PAUSED', String(object.external_id)]);
            else if (object.type === 'ad') await query('UPDATE ads SET status = $1 WHERE external_id = $2', ['PAUSED', String(object.external_id)]);
          } catch (dbErr) {
            logger.warn(`Cache DB update skipped [pause ${object.type}]: ${dbErr.message}`);
          }
        }

        if (rule.email_notify) {
          if (cascaded) {
            const parentLabel = object.type === 'campaign' ? 'chiến dịch' : 'nhóm quảng cáo';
            await sendRuleNotification({ ruleName: rule.name, objectName: object.name, objectType: object.type, platform: account.platform, accountName: account.account_name, currency: account.currency, actionType: 'pause', evaluations, note: `Google chỉ hỗ trợ tắt/bật ở cấp quảng cáo — AdsPro đã tự động tắt toàn bộ ${cascade.count} quảng cáo bên trong ${parentLabel} này để dừng hiển thị.` });
          } else if (isGoogleParentScope && apiErr) {
            await sendRuleNotification({ ruleName: rule.name, objectName: object.name, objectType: object.type, platform: account.platform, accountName: account.account_name, currency: account.currency, actionType: 'pause_failed', evaluations, failReason: `Rule đã kích hoạt điều kiện tắt nhưng không tắt được quảng cáo con qua API: ${apiErr.message}. Vui lòng tắt thủ công trên Google Ads.` });
          } else if (!isGoogleParentScope) {
            await sendRuleNotification({ ruleName: rule.name, objectName: object.name, objectType: object.type, platform: account.platform, accountName: account.account_name, currency: account.currency, actionType: 'pause', evaluations });
          }
          // cascadeNoop: đã tắt xong từ trước — không có gì mới, không gửi email.
        }

        if (cascaded) return { success: true, action: 'pause', message: `Đã tắt ${cascade.count} quảng cáo con trong ${object.name}` };
        if (cascadeNoop) return { success: true, noop: true, action: 'pause', message: `${object.name} đã được tắt từ trước (không còn quảng cáo nào đang bật)` };
        if (apiErr) return { success: false, action: 'pause', message: apiErr.message };
        return { success: true, action: 'pause', message: `Đã tắt ${object.name}` };
      }

      case 'enable':
      case 'bat':
      case 'turn_on': {
        const isGoogleParentScope = account.platform === 'google' && ['campaign', 'ad_group'].includes(object.type);

        let apiErr = null;
        let cascade = null;

        if (isGoogleParentScope) {
          cascade = await service.cascadeToggleChildAds(
            account.credentials,
            object.type === 'campaign' ? { campaignExternalId: object.external_id } : { adGroupExternalId: object.external_id },
            true
          );
          if (!cascade.success) apiErr = new Error(cascade.message || 'Không thể bật quảng cáo con');
        } else {
          try {
            if (service.toggleObjectStatus) {
              await service.toggleObjectStatus(account.credentials, object.external_id, object.type, true);
            } else {
              await service.toggleCampaignStatus(account.credentials, object.external_id, true);
            }
          } catch (e) { apiErr = e; }
        }

        const cascaded = cascade?.success && cascade.count > 0;
        const cascadeNoop = cascade?.success && cascade.count === 0;

        if (recordAdStatus && account.platform === 'google' && !apiErr) {
          const changedIds = isGoogleParentScope ? cascade.adExternalIds : [object.external_id];
          if (changedIds.length) await recordAdStatus(account.id, changedIds, 'ENABLED');
        }

        if (cascaded) {
          try {
            await query('UPDATE ads SET status = $1 WHERE external_id = ANY($2)', ['ENABLED', cascade.adExternalIds]);
          } catch (dbErr) {
            logger.warn(`Cache DB update skipped [cascade enable ads]: ${dbErr.message}`);
          }
        } else if (!isGoogleParentScope && !apiErr) {
          const enabledStatus = account.platform === 'google' ? 'ENABLED' : 'ACTIVE';
          try {
            if (object.type === 'campaign') await query('UPDATE campaigns SET status = $1 WHERE id = $2', [enabledStatus, object.id]);
            else if (object.type === 'ad_group') await query('UPDATE ad_groups SET status = $1 WHERE external_id = $2', [enabledStatus, String(object.external_id)]);
            else if (object.type === 'ad') await query('UPDATE ads SET status = $1 WHERE external_id = $2', [enabledStatus, String(object.external_id)]);
          } catch (dbErr) {
            logger.warn(`Cache DB update skipped [enable ${object.type}]: ${dbErr.message}`);
          }
        }

        if (rule.email_notify) {
          if (cascaded) {
            const parentLabel = object.type === 'campaign' ? 'chiến dịch' : 'nhóm quảng cáo';
            await sendRuleNotification({ ruleName: rule.name, objectName: object.name, objectType: object.type, platform: account.platform, accountName: account.account_name, currency: account.currency, actionType: 'enable', evaluations, note: `Google chỉ hỗ trợ tắt/bật ở cấp quảng cáo — AdsPro đã tự động bật toàn bộ ${cascade.count} quảng cáo bên trong ${parentLabel} này.` });
          } else if (isGoogleParentScope && apiErr) {
            await sendRuleNotification({ ruleName: rule.name, objectName: object.name, objectType: object.type, platform: account.platform, accountName: account.account_name, currency: account.currency, actionType: 'enable_failed', evaluations, failReason: `Rule đã kích hoạt điều kiện bật nhưng không bật được quảng cáo con qua API: ${apiErr.message}. Vui lòng bật thủ công trên Google Ads.` });
          } else if (!isGoogleParentScope) {
            await sendRuleNotification({ ruleName: rule.name, objectName: object.name, objectType: object.type, platform: account.platform, accountName: account.account_name, currency: account.currency, actionType: 'enable', evaluations });
          }
          // cascadeNoop: đã bật xong từ trước — không có gì mới, không gửi email.
        }

        if (cascaded) return { success: true, action: 'enable', message: `Đã bật ${cascade.count} quảng cáo con trong ${object.name}` };
        if (cascadeNoop) return { success: true, noop: true, action: 'enable', message: `${object.name} đã được bật từ trước (không còn quảng cáo nào đang tắt)` };
        if (apiErr) return { success: false, action: 'enable', message: apiErr.message };
        return { success: true, action: 'enable', message: `Đã bật ${object.name}` };
      }

      case 'notify':
      case 'send_email':
      case 'gui_thong_bao':
        if (rule.email_notify) {
          await sendRuleNotification({ ruleName: rule.name, objectName: object.name, objectType: object.type, platform: account.platform, accountName: account.account_name, currency: account.currency, actionType: 'notify', evaluations });
        }
        return { success: true, action: 'notify', message: 'Đã gửi email thông báo' };

      case 'warn_complete':
      case 'canh_bao_hoan_thanh':
        await sendRuleNotification({ ruleName: rule.name, objectName: object.name, objectType: object.type, platform: account.platform, accountName: account.account_name, currency: account.currency, actionType: 'warn_complete', evaluations });
        return { success: true, action: 'warn_complete', message: 'Đã gửi cảnh báo sắp hoàn thành' };

      case 'warn_threshold':
      case 'canh_bao_vuot_nguong':
        await sendRuleNotification({ ruleName: rule.name, objectName: object.name, objectType: object.type, platform: account.platform, accountName: account.account_name, currency: account.currency, actionType: 'warn_threshold', evaluations });
        return { success: true, action: 'warn_threshold', message: 'Đã gửi cảnh báo vượt ngưỡng' };

      default:
        return { success: false, action: action.type, message: `Action không hỗ trợ: ${action.type}` };
    }
  } catch (err) {
    logger.error(`Action execution failed [${action.type}]:`, err.message);
    return { success: false, action: action.type, message: err.message };
  }
};

/**
 * Evaluate a condition tree supporting both flat arrays and nested groups.
 * Groups: { type:'group', logic:'AND'|'OR', conditions:[...] }
 * Flat: { metric, operator, value, timeRange }
 */
const evaluateConditionTree = (items, topLogic, object, account, apiMetricsByRange) => {
  if (!items || items.length === 0) return { passed: false, evaluations: [] };

  const hasGroups = items.some(i => i.type === 'group');
  if (!hasGroups) {
    return evaluateAllConditions(items, topLogic, object, account, apiMetricsByRange);
  }

  const evaluations = [];
  for (const item of items) {
    if (item.type === 'group') {
      const groupResult = evaluateAllConditions(
        item.conditions || [],
        item.logic || 'AND',
        object, account, apiMetricsByRange
      );
      evaluations.push({
        type: 'group',
        logic: item.logic || 'AND',
        result: groupResult.passed,
        evaluations: groupResult.evaluations,
      });
    } else {
      const r = evaluateCondition(item, object, account, apiMetricsByRange);
      evaluations.push({ condition: item, result: r.passed, actualValue: r.actualValue, source: r.source });
    }
  }

  const passed = topLogic === 'OR'
    ? evaluations.some(e => e.result)
    : evaluations.every(e => e.result);

  return { passed, evaluations };
};

/**
 * Cooldown per-target
 */
const isTargetInCooldown = async (ruleId, targetExternalId, cooldownMinutes) => {
  if (!cooldownMinutes || cooldownMinutes <= 0) return false;
  const res = await query(
    `SELECT executed_at FROM rule_history
     WHERE rule_id = $1 AND target_id = $2 AND status = 'success'
     ORDER BY executed_at DESC LIMIT 1`,
    [ruleId, String(targetExternalId)]
  );
  if (res.rowCount === 0) return false;
  const elapsed = Date.now() - new Date(res.rows[0].executed_at).getTime();
  return elapsed < cooldownMinutes * 60 * 1000;
};

/**
 * Thực thi 1 rule
 */
const executeRule = async (rule, options = {}) => {
  const { bypassCooldown = false, googleDatasets } = options;
  const startTime = Date.now();

  // Atomic lock acquisition — prevents double execution on Railway multi-worker.
  // Stale locks older than 10 minutes are auto-broken.
  const lockResult = await query(
    `UPDATE rules
     SET is_running = TRUE, run_started_at = NOW(), last_run_at = NOW(), total_runs = total_runs + 1
     WHERE id = $1
       AND (is_running = FALSE OR run_started_at < NOW() - INTERVAL '10 minutes')
     RETURNING id`,
    [rule.id]
  );

  if (lockResult.rowCount === 0) {
    return {
      success: true,
      skipped: true,
      message: 'Rule đang được thực thi bởi worker khác',
      triggered: 0,
      cooldown_skipped: 0,
      results: [],
      debug: [],
    };
  }

  try {

    // Lấy danh sách account
    let accounts;
    if (rule.account_id) {
      accounts = await query(
        `SELECT id, platform, account_name, credentials, currency FROM ad_accounts WHERE id = $1`,
        [rule.account_id]
      );
    } else {
      accounts = await query(
        `SELECT id, platform, account_name, credentials, currency
         FROM ad_accounts WHERE user_id = $1 AND platform = $2 AND status = 'active'`,
        [rule.user_id, rule.platform]
      );
    }

    if (accounts.rowCount === 0) {
      return { success: false, message: 'Không có tài khoản phù hợp' };
    }

    const allResults = [];
    const debugEvals = [];
    let totalCooldownSkipped = 0;

    const conditions = Array.isArray(rule.conditions) ? rule.conditions : JSON.parse(rule.conditions || '[]');
    const uniqueTimeRanges = collectUniqueTimeRanges(conditions);
    const snapshots = rule.platform === 'google' && googleDatasets
      ? await googleDatasets.readRuleSnapshots(rule, accounts.rows, uniqueTimeRanges)
      : null;

    for (const account of accounts.rows) {
      const svc = getService(account.platform);
      const savedRanges = snapshots?.get(account.id);
      const apiMetricsByRange = {};
      // apiStatusMap[external_id] = status hiện tại từ API (để filter theo trạng thái)
      const apiStatusMap = {};

      // Use the newest fetched metadata when multiple date ranges contain the same ad.
      const metricRanges = savedRanges
        ? [...uniqueTimeRanges].sort((a, b) => savedRanges.get(b).last_attempt_at - savedRanges.get(a).last_attempt_at)
        : uniqueTimeRanges;
      for (const tr of metricRanges) {
        const dateRange = getDateRange(tr);
        try {
          if (savedRanges || svc.getAllScopeMetrics) {
            const metricsMap = savedRanges
              ? { ...savedRanges.get(tr).snapshot }
              : await svc.getAllScopeMetrics(account.credentials, dateRange, rule.scope);
            apiMetricsByRange[tr] = metricsMap;
            // Cập nhật status map từ __items__ (tránh gọi API thêm lần nữa)
            if (metricsMap['__items__']) {
              for (const item of metricsMap['__items__']) {
                if (!apiStatusMap[item.external_id]) apiStatusMap[item.external_id] = item.status;
              }
            }
            const itemCount = Object.keys(metricsMap).filter(k => k !== '__items__').length;
            logger.info(`Rule ${rule.id} [${account.account_name}]: ${tr} scope=${rule.scope} → ${itemCount} items (${dateRange.from}→${dateRange.to})`);
          } else {
            // Fallback cho platform chưa có getAllScopeMetrics
            const campaigns = await svc.getCampaigns(account.credentials, dateRange);
            apiMetricsByRange[tr] = {};
            for (const c of campaigns) {
              apiMetricsByRange[tr][String(c.external_id)] = c.metrics;
              if (!apiStatusMap[String(c.external_id)]) apiStatusMap[String(c.external_id)] = c.status;
            }
          }
        } catch (err) {
          logger.warn(`Rule ${rule.id}: Lỗi lấy dữ liệu API ${tr}: ${err.message}`);
          if (['tiktok', 'google'].includes(account.platform)) throw err;
        }
      }

      // Gom tất cả item metadata từ __items__ của các timeRange → apiItemsMap
      // dùng để build targets cho ad_group/ad scope mà không cần query DB
      const apiItemsMap = {}; // external_id → {external_id, name, status, campaign_external_id}
      if (rule.scope !== 'campaign') {
        for (const tr of metricRanges) {
          const items = apiMetricsByRange[tr]?.['__items__'];
          if (items) {
            for (const item of items) {
              if (!apiItemsMap[item.external_id] || (!apiItemsMap[item.external_id].status && item.status)) apiItemsMap[item.external_id] = item;
            }
          }
        }
        // Xoá __items__ khỏi metrics map để không ảnh hưởng đến lookup metrics
        for (const tr of metricRanges) {
          if (apiMetricsByRange[tr]) delete apiMetricsByRange[tr]['__items__'];
        }
      }

      // ──────────────────────────────────────────────────────────────────
      // Bước 2: Lấy danh sách targets
      // - campaign scope: query DB (campaigns được sync thường xuyên)
      // - ad_group/ad scope: ưu tiên dùng API items (apiItemsMap) vì ad_groups/ads
      //   không được sync vào DB; fallback sang DB nếu API không trả __items__
      // ──────────────────────────────────────────────────────────────────
      let targets = [];
      let filteredByParentCampaign = false;
      let parentMatchCount = null;

      const parseTargetIds = (raw) => {
        const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? JSON.parse(raw) : []);
        return list.map(t => Number(typeof t === 'object' ? t.id : t));
      };

      if (rule.scope === 'campaign') {
        const r = await query(
          'SELECT id, external_id, name, status FROM campaigns WHERE account_id = $1',
          [account.id]
        );
        targets = r.rows.filter(c => !savedRanges || metricRanges.some(tr =>
          Object.hasOwn(apiMetricsByRange[tr], String(c.external_id)))).map(c => ({
          ...c,
          status: apiStatusMap[String(c.external_id)] || c.status,
          type: 'campaign',
        }));
      } else if (savedRanges || Object.keys(apiItemsMap).length > 0) {
        // Dùng API items cho ad_group/ad — không cần DB
        const type = rule.scope;

        // Preserve the existing fallback when live metadata has no status.
        // Keep its source in diagnostics so a cached value is not presented as live.
        const itemsNeedingFallback = Object.values(apiItemsMap).filter(item => !item.status);
        let dbStatusMap = {};
        if (itemsNeedingFallback.length > 0) {
          const table = type === 'ad' ? 'ads' : 'ad_groups';
          const dbRes = await query(
            `SELECT external_id, status FROM ${table} WHERE account_id = $1 AND external_id = ANY($2)`,
            [account.id, itemsNeedingFallback.map(i => String(i.external_id))]
          );
          dbRes.rows.forEach(r => { dbStatusMap[String(r.external_id)] = r.status; });
        }

        let apiItems = Object.values(apiItemsMap).map(item => ({
          id: item.external_id, // dùng external_id làm id proxy (không có DB id)
          external_id: item.external_id,
          name: item.name,
          status: item.status || dbStatusMap[String(item.external_id)] || null,
          status_source: item.status ? (savedRanges ? 'google_dataset' : 'api') : dbStatusMap[String(item.external_id)] ? 'db_fallback' : 'unknown',
          type,
        }));

        if (rule.target_mode === 'specific') {
          const campaignDbIds = parseTargetIds(rule.target_ids);
          if (campaignDbIds.length > 0) {
            // Tra cứu external_id của các campaign đã chọn từ DB
            const campRes = await query(
              'SELECT external_id FROM campaigns WHERE id = ANY($1) AND account_id = $2',
              [campaignDbIds, account.id]
            );
            parentMatchCount = campRes.rows.length;
            const allowedCampExtIds = new Set(campRes.rows.map(r => String(r.external_id)));
            apiItems = apiItems.filter(item => {
              const campExtId = apiItemsMap[item.external_id]?.campaign_external_id;
              return campExtId && allowedCampExtIds.has(campExtId);
            });
          } else {
            apiItems = [];
          }
          filteredByParentCampaign = true;
        }

        targets = apiItems;
      } else if (rule.scope === 'ad_group') {
        // Fallback DB cho ad_group (nếu API không trả __items__)
        if (rule.target_mode === 'specific') {
          const campaignIds = parseTargetIds(rule.target_ids);
          if (campaignIds.length > 0) {
            const r = await query(
              'SELECT id, external_id, name, status FROM ad_groups WHERE account_id = $1 AND campaign_id = ANY($2)',
              [account.id, campaignIds]
            );
            targets = r.rows.map(g => ({ ...g, type: 'ad_group' }));
          }
          filteredByParentCampaign = true;
        } else {
          const r = await query(
            'SELECT id, external_id, name, status FROM ad_groups WHERE account_id = $1',
            [account.id]
          );
          targets = r.rows.map(g => ({ ...g, type: 'ad_group' }));
        }
      } else if (rule.scope === 'ad') {
        // Fallback DB cho ad (nếu API không trả __items__)
        if (rule.target_mode === 'specific') {
          const campaignIds = parseTargetIds(rule.target_ids);
          if (campaignIds.length > 0) {
            const r = await query(
              'SELECT id, external_id, name, status FROM ads WHERE account_id = $1 AND campaign_id = ANY($2)',
              [account.id, campaignIds]
            );
            targets = r.rows.map(a => ({ ...a, type: 'ad' }));
          }
          filteredByParentCampaign = true;
        } else {
          const r = await query(
            'SELECT id, external_id, name, status FROM ads WHERE account_id = $1',
            [account.id]
          );
          targets = r.rows.map(a => ({ ...a, type: 'ad' }));
        }
      }

      // ──────────────────────────────────────────────────────────────────
      // Bước 3: Lọc targets theo target_mode và target_status_filter
      // ──────────────────────────────────────────────────────────────────
      if (!filteredByParentCampaign && rule.target_mode === 'specific') {
        const rawIds = parseTargetIds(rule.target_ids);
        if (rawIds.length > 0) {
          const allowedIds = new Set(rawIds);
          targets = targets.filter(t => allowedIds.has(Number(t.id)));
        } else {
          targets = [];
        }
      }

      const targetsBeforeStatusFilter = targets.length;
      const unknownStatusTargets = targets.filter(t => !t.status);
      if (rule.target_status_filter && rule.target_status_filter !== 'all') {
        const ACTIVE  = ['ENABLED', 'ACTIVE', 'ENABLE'];
        const PAUSED  = ['PAUSED', 'PAUSE', 'DISABLED', 'DISABLE'];
        targets = targets.filter(t => {
          const s = String(t.status || '').toUpperCase();
          const matches = rule.target_status_filter === 'active' ? ACTIVE.includes(s)
            : rule.target_status_filter === 'paused' ? PAUSED.includes(s) : true;
          if (!matches && account.platform === 'tiktok') {
            const evaluation = evaluateConditionTree(conditions, rule.conditions_logic || 'AND', t, account, apiMetricsByRange);
            debugEvals.push({
              target: t.name, status: t.status, status_source: t.status_source,
              passed: false, conditionsPassed: evaluation.passed, evaluations: evaluation.evaluations,
              skipped: !t.status
                ? 'Chưa xác định trạng thái quảng cáo (API và DB đều thiếu); không khớp trạng thái áp dụng'
                : `Trạng thái ${t.status} không khớp bộ lọc ${rule.target_status_filter}`,
              liveMetricsAvailable: hasLiveMetrics(evaluation.evaluations),
            });
          }
          return matches;
        });
      }

      // ──────────────────────────────────────────────────────────────────
      // Bước 4: Đánh giá điều kiện và thực thi action từng target
      // ──────────────────────────────────────────────────────────────────
      if (targets.length === 0) {
        debugEvals.push({
          target: '[Không tìm thấy đối tượng]',
          status: null,
          passed: false,
          evaluations: [],
          liveMetricsAvailable: false,
          noTargets: true,
          diagnostics: {
            account_id: account.id,
            api_metric_items: Object.fromEntries(uniqueTimeRanges.map(tr => [tr, Object.keys(apiMetricsByRange[tr] || {}).length])),
            api_metadata_items: Object.keys(apiItemsMap).length,
            matched_selected_campaigns: parentMatchCount,
            targets_before_status_filter: targetsBeforeStatusFilter,
            targets_after_status_filter: targets.length,
            unknown_status_targets: unknownStatusTargets.length,
          },
          noTargetsReason: unknownStatusTargets.length > 0 && unknownStatusTargets.length === targetsBeforeStatusFilter
            ? 'Đã tìm thấy quảng cáo nhưng chưa xác định được trạng thái; xem chi tiết bị loại ở trên'
            : targetsBeforeStatusFilter > 0
            ? 'Có đối tượng nhưng không khớp trạng thái áp dụng đã chọn'
            : parentMatchCount === 0
            ? 'Không tìm thấy chiến dịch đã chọn trong tài khoản này; kiểm tra lại lựa chọn chiến dịch'
            : rule.target_mode === 'specific'
            ? 'Không ghép được quảng cáo có dữ liệu API với chiến dịch đã chọn'
            : 'Không có đối tượng nào trong tài khoản này',
        });
      }

      for (const target of targets) {
        if (!bypassCooldown) {
          const inCooldown = await isTargetInCooldown(rule.id, target.external_id, rule.cooldown_minutes);
          if (inCooldown) {
            totalCooldownSkipped++;
            continue;
          }
        }

        const evalResult = evaluateConditionTree(conditions, rule.conditions_logic || 'AND', target, account, apiMetricsByRange);
        if (savedRanges && !hasCompleteSnapshotValues(evalResult.evaluations)) {
          debugEvals.push({
            target: target.name, status: target.status, passed: false, evaluations: evalResult.evaluations,
            skipped: 'Bộ dữ liệu thiếu số liệu cho đối tượng này', dataSource: 'google_dataset',
          });
          continue;
        }

        // Lưu debug info cho mọi target
        const liveMetricsAvailable = hasLiveMetrics(evalResult.evaluations);
        debugEvals.push({
          target: target.name,
          status: target.status,
          status_source: target.status_source,
          passed: evalResult.passed,
          evaluations: evalResult.evaluations,
          liveMetricsAvailable,
        });

        if (!evalResult.passed) continue;

        const hasPause  = rule.actions.some(a => ['pause',  'tat',  'turn_off'].includes(a.type));
        const hasEnable = rule.actions.some(a => ['enable', 'bat',  'turn_on' ].includes(a.type));

        // Với Google scope campaign/ad_group, campaign.status/ad_group.status không phản ánh
        // đúng thực tế (action luôn cascade xuống quảng cáo con — xem executeAction), nên không
        // thể dựa vào status của target để biết "đã đúng trạng thái" trước khi chạy. Chỉ áp dụng
        // skip theo status cho các trường hợp còn lại (FB/TikTok mọi scope, Google scope ad).
        const isGoogleParentScope = account.platform === 'google' && ['campaign', 'ad_group'].includes(target.type);
        if (!isGoogleParentScope) {
          const s = (target.status || '').toUpperCase();
          const isAlreadyPaused = ['PAUSED', 'PAUSE', 'DISABLED', 'DISABLE'].includes(s);
          const isAlreadyActive = ['ENABLED', 'ACTIVE', 'ENABLE'].includes(s);
          if (hasPause  && isAlreadyPaused) { debugEvals[debugEvals.length - 1].skipped = 'already_paused'; continue; }
          if (hasEnable && isAlreadyActive)  { debugEvals[debugEvals.length - 1].skipped = 'already_active'; continue; }
        }

        // Thực thi actions
        const actionsResults = [];
        for (const action of rule.actions) {
          const r = await executeAction(action, target, account, rule, evalResult.evaluations,
            savedRanges ? googleDatasets.recordAdStatus : undefined);
          actionsResults.push(r);
        }

        // Google parent-scope: nếu cascade xác định không còn gì để đổi (đã tắt/bật hết từ lần
        // chạy trước), coi như skip — không ghi rule_history/không reset cooldown/không tăng
        // total_triggers vì thực chất không có hành động mới nào xảy ra.
        if (isGoogleParentScope && actionsResults.length > 0 && actionsResults.every(r => r.noop)) {
          debugEvals[debugEvals.length - 1].skipped = hasPause ? 'already_paused' : 'already_active';
          continue;
        }

        const allSuccess = actionsResults.every(r => r.success);
        const status   = allSuccess ? 'success' : 'failed';
        const messages = actionsResults.map(r => r.message).join('; ');

        await query(
          `INSERT INTO rule_history
             (rule_id, account_id, target_type, target_id, target_name, status, message, conditions_evaluated, actions_taken)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            rule.id, account.id,
            target.type, String(target.external_id), target.name,
            status, messages,
            JSON.stringify(evalResult.evaluations),
            JSON.stringify(actionsResults),
          ]
        );

        await query(
          'UPDATE rules SET last_triggered_at = CURRENT_TIMESTAMP, total_triggers = total_triggers + 1 WHERE id = $1',
          [rule.id]
        );

        await logEvent({
          userId: rule.user_id, accountId: account.id,
          eventType: EVENT_TYPES.RULE_TRIGGERED,
          level: status === 'success' ? 'success' : 'error',
          message: `Rule "${rule.name}" → ${target.name}: ${messages}`,
          details: { rule_id: rule.id, target: target.name, actions: actionsResults },
        });

        allResults.push({ target: target.name, status, actions: actionsResults });
      }
    }

    return {
      success: true,
      duration: Date.now() - startTime,
      triggered: allResults.length,
      cooldown_skipped: totalCooldownSkipped,
      results: allResults,
      debug: debugEvals,
      dataSource: snapshots ? 'google_dataset' : undefined,
    };

  } catch (err) {
    logger.error(`Rule ${rule.id} execution error:`, err);
    await query(
      `INSERT INTO rule_history (rule_id, status, message) VALUES ($1, 'failed', $2)`,
      [rule.id, err.message]
    );
    return { success: false, message: err.message };
  } finally {
    // Release concurrent lock
    await query('UPDATE rules SET is_running = FALSE, run_started_at = NULL WHERE id = $1', [rule.id]);
  }
};

/**
 * Chạy tất cả rules đang active
 */
const runAllActiveRules = async (options = {}) => {
  const result = await query(`SELECT * FROM rules WHERE is_active = TRUE`);
  logger.info(`Bắt đầu chạy ${result.rowCount} rules đang active`);

  const results = [];
  for (const rule of result.rows) {
    try {
      if (rule.platform === 'google' && options.waitForGoogleDatasets) await options.waitForGoogleDatasets();
      const r = await executeRule(rule, options);
      results.push({ ruleId: rule.id, name: rule.name, ...r });
    } catch (err) {
      logger.error(`Rule ${rule.id} error:`, err);
      results.push({ ruleId: rule.id, success: false, error: err.message });
    }
  }
  return results;
};

module.exports = {
  getDateRange,
  collectUniqueTimeRanges,
  executeRule,
  runAllActiveRules,
  evaluateAllConditions,
  evaluateConditionTree,
  evaluateCondition,
  collectUniqueTimeRanges,
  OPERATORS,
};
