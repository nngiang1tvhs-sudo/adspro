import { Link } from 'react-router-dom';
import { useState, useEffect, useMemo, useRef } from 'react';
import PlatformTabs from '../components/PlatformTabs';
import { rulesApi, dashboardApi, campaignsApi } from '../services/api';
import { PLATFORM_LABELS, timeAgo } from '../utils/helpers';
import toast from 'react-hot-toast';
import { makeRuleRunResult, makeRuleRunError, getRuleRunSummary, groupRuleRunDetails } from '../utils/ruleRunResult';
import { Plus, Edit, Trash2, Play, X, Power, Mail, Clock, AlertCircle, Search, CheckSquare, Copy, ChevronDown } from 'lucide-react';

const METRICS_BY_PLATFORM = {
  google: [
    { key: 'name',             label: 'Tên (chứa/không chứa)', type: 'text' },
    { key: 'spend',            label: 'Chi phí' },
    { key: 'impressions',      label: 'Lượt hiển thị' },
    { key: 'clicks',           label: 'Lượt nhấp' },
    { key: 'ctr',              label: 'CTR (%)' },
    { key: 'cpc',              label: 'CPC' },
    { key: 'cpm',              label: 'CPM' },
    { key: 'video_views',      label: 'TrueView' },
    { key: 'cpv',              label: 'CPV' },
    { key: 'conversions',      label: 'Chuyển đổi' },
    { key: 'cpa',              label: 'CPA' },
    { key: 'roas',             label: 'ROAS' },
    { key: 'impression_share', label: 'Impr. Share (%)' },
    { key: 'engagements',      label: 'Tương tác' },
    { key: 'time',             label: 'Thời gian (khung giờ)' },
  ],
  facebook: [
    { key: 'name',           label: 'Tên (chứa/không chứa)', type: 'text' },
    { key: 'spend',          label: 'Chi phí' },
    { key: 'impressions',    label: 'Lượt hiển thị' },
    { key: 'reach',          label: 'Tiếp cận' },
    { key: 'frequency',      label: 'Tần suất' },
    { key: 'clicks',         label: 'Lượt nhấp' },
    { key: 'ctr',            label: 'CTR (%)' },
    { key: 'cpc',            label: 'CPC' },
    { key: 'cpm',            label: 'CPM' },
    { key: 'result',         label: 'Kết quả' },
    { key: 'cpa',            label: 'CP/KQ' },
    { key: 'roas',           label: 'ROAS' },
    { key: 'messages',       label: 'Tin nhắn (Mess)' },
    { key: 'cpp_mess',       label: 'Chi phí/Mess' },
    { key: 'page_likes',     label: 'Follow/Thích trang' },
    { key: 'cpp_follow',     label: 'Chi phí/Follow' },
    { key: 'engagements',    label: 'Tương tác' },
    { key: 'video_views',    label: 'Lượt xem (Views)' },
    { key: 'video_3s_views', label: 'Lượt xem video 3 giây' },
    { key: 'video_2s_views', label: 'Video 2s' },
    { key: 'purchases',      label: 'Đơn hàng' },
    { key: 'time',           label: 'Thời gian (khung giờ)' },
  ],
  tiktok: [
    { key: 'name',            label: 'Tên (chứa/không chứa)', type: 'text' },
    { key: 'spend',           label: 'Chi phí' },
    { key: 'impressions',     label: 'Lượt hiển thị' },
    { key: 'reach',           label: 'Tiếp cận' },
    { key: 'clicks',          label: 'Lượt nhấp' },
    { key: 'ctr',             label: 'CTR (%)' },
    { key: 'cpc',             label: 'CPC' },
    { key: 'cpm',             label: 'CPM' },
    { key: 'video_views',     label: 'Lượt xem video' },
    { key: 'follows',         label: 'Follow' },
    { key: 'cpv',             label: 'CPV (Chi phí/lượt xem)' },
    { key: 'cpf',             label: 'CPF (Chi phí/follow)' },
    { key: 'result',          label: 'Kết quả' },
    { key: 'cost_per_result', label: 'CP/KQ' },
    { key: 'conversions',     label: 'Đơn hàng' },
    { key: 'cpa',             label: 'CPA' },
    { key: 'time',            label: 'Thời gian (khung giờ)' },
  ],
};

const STRING_OPERATORS = [
  { key: 'contains', label: 'chứa' },
  { key: 'not_contains', label: 'không chứa' },
  { key: 'starts_with', label: 'bắt đầu bằng' },
  { key: 'ends_with', label: 'kết thúc bằng' },
  { key: 'equals', label: 'bằng đúng' },
  { key: 'not_equals', label: 'khác' },
];

const TIME_RANGES_BASE = [
  { key: 'today',      label: 'Hôm nay' },
  { key: 'yesterday',  label: 'Hôm qua' },
  { key: '3d',         label: '3 ngày' },
  { key: '5d',         label: '5 ngày' },
  { key: '7d',         label: '7 ngày qua' },
  { key: '14d',        label: '14 ngày qua' },
  { key: '30d',        label: '30 ngày qua' },
  { key: 'this_month', label: 'Tháng này' },
  { key: 'last_month', label: 'Tháng trước' },
  { key: 'all_time',   label: 'Toàn thời gian' },
  { key: 'all',        label: '30 ngày' },
  { key: '180d',       label: '180 ngày' },
  { key: 'lifetime',   label: 'Toàn thời gian' },
];

const TIME_RANGES_BY_PLATFORM = {
  google:   ['today','yesterday','3d','7d','14d','30d','this_month','last_month','all_time'],
  facebook: ['today','yesterday','3d','5d','7d','all','lifetime'],
  tiktok:   ['today','yesterday','3d','5d','7d','all','180d'],
};

const getTimeRanges = (platform) => {
  const keys = TIME_RANGES_BY_PLATFORM[platform] || TIME_RANGES_BY_PLATFORM.google;
  return TIME_RANGES_BASE.filter(t => keys.includes(t.key));
};

// Kept for label lookups (debug modal, RuleCard)
const TIME_RANGES = TIME_RANGES_BASE;

const SCOPE_LABELS = { campaign: 'chiến dịch', ad_group: 'nhóm quảng cáo', ad: 'quảng cáo' };

// Google chỉ tắt/bật ổn định ở cấp quảng cáo — khi rule đo lường ở cấp chiến dịch/nhóm quảng
// cáo, hành động thực chất là tắt/bật TOÀN BỘ quảng cáo bên trong đối tượng đó (xem
// rulesEngine.js executeAction). Nhãn hành động phải nói rõ điều này thay vì ghi chung chung
// "Tắt chiến dịch" (dễ hiểu lầm là tắt bản thân chiến dịch).
const getActionTypes = (scope, platform) => {
  const obj = SCOPE_LABELS[scope] || 'chiến dịch';
  const isGoogleParentScope = platform === 'google' && ['campaign', 'ad_group'].includes(scope);
  const enableLabel = isGoogleParentScope ? `Bật toàn bộ quảng cáo trong ${obj}` : `Bật ${obj}`;
  const pauseLabel  = isGoogleParentScope ? `Tắt toàn bộ quảng cáo trong ${obj}`  : `Tắt ${obj}`;
  return [
    { key: 'enable', label: enableLabel, color: 'green' },
    { key: 'pause', label: pauseLabel, color: 'red' },
    { key: 'notify', label: 'Gửi thông báo email', color: 'blue' },
    { key: 'warn_complete', label: 'Cảnh báo sắp hoàn thành', color: 'amber' },
    { key: 'warn_threshold', label: 'Cảnh báo sắp vượt ngưỡng', color: 'orange' },
  ];
};

// Bảng màu nền luân phiên cho từng nhóm rule để dễ phân biệt bằng mắt
const GROUP_COLORS = [
  { bg: 'bg-blue-50/70', border: 'border-blue-200', text: 'text-blue-700' },
  { bg: 'bg-emerald-50/70', border: 'border-emerald-200', text: 'text-emerald-700' },
  { bg: 'bg-violet-50/70', border: 'border-violet-200', text: 'text-violet-700' },
  { bg: 'bg-amber-50/70', border: 'border-amber-200', text: 'text-amber-700' },
  { bg: 'bg-rose-50/70', border: 'border-rose-200', text: 'text-rose-700' },
  { bg: 'bg-cyan-50/70', border: 'border-cyan-200', text: 'text-cyan-700' },
  { bg: 'bg-orange-50/70', border: 'border-orange-200', text: 'text-orange-700' },
  { bg: 'bg-teal-50/70', border: 'border-teal-200', text: 'text-teal-700' },
];

// Gom rule theo group_name; rule không thuộc nhóm nào hiển thị cuối, không có tiêu đề nhóm
const groupRulesByName = (rules) => {
  const groups = new Map();
  for (const r of rules) {
    const key = r.group_name || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const keys = [...groups.keys()].sort((a, b) => {
    if (!a) return 1;
    if (!b) return -1;
    return a.localeCompare(b);
  });
  return keys.map(k => [k, groups.get(k)]);
};

const normalizeGroupSearch = (name) =>
  name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

export default function RulesPage() {
  const [platform, setPlatform] = useState('google');
  const [accountId, setAccountId] = useState('');
  const [accounts, setAccounts] = useState([]);
  const [rules, setRules] = useState([]);
  const [filterByGroup, setFilterByGroup] = useState(false);
  const [selectedGroups, setSelectedGroups] = useState([]);
  const [groupSearch, setGroupSearch] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const groupPickerRef = useRef(null);

  useEffect(() => {
    const closeGroupPicker = (event) => {
      const picker = groupPickerRef.current;
      if (picker?.open && !picker.contains(event.target)) picker.open = false;
    };
    document.addEventListener('pointerdown', closeGroupPicker);
    document.addEventListener('focusin', closeGroupPicker);
    return () => {
      document.removeEventListener('pointerdown', closeGroupPicker);
      document.removeEventListener('focusin', closeGroupPicker);
    };
  }, []);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [duplicateFrom, setDuplicateFrom] = useState(null);
  const [debugResult, setDebugResult] = useState(null);
  const [debugPage, setDebugPage] = useState(0);
  const [skippedPage, setSkippedPage] = useState(0);
  const [showSkipped, setShowSkipped] = useState(false);
  const detailGroups = useMemo(() => groupRuleRunDetails(debugResult?.debug || []), [debugResult]);

  const groups = useMemo(() => groupRulesByName(rules), [rules]);
  const googleGroupFilter = platform === 'google' && filterByGroup;
  const normalizedGroupSearch = normalizeGroupSearch(groupSearch.trim());
  const matchingGroups = groups.filter(([name]) =>
    normalizeGroupSearch(name || 'Chưa có nhóm').includes(normalizedGroupSearch)
  );

  useEffect(() => {
    loadAccounts();
  }, [platform]);

  useEffect(() => {
    loadRules();
  }, [platform, accountId]);

  const loadAccounts = async () => {
    try {
      const res = await dashboardApi.getAccounts(platform);
      setAccounts(res.data.accounts);
    } catch (err) {
      setAccounts([]);
    }
  };

  const loadRules = async (silent = false, reportError = !silent) => {
    if (!silent) setLoading(true);
    try {
      const res = await rulesApi.list({
        platform,
        account_id: accountId || undefined,
      });
      setRules(res.data.rules);
    } catch (err) {
      if (reportError) toast.error(err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const handleUpdateGroup = async (groupName, changes) => {
    setSavingGroup(true);
    try {
      const res = await rulesApi.updateGroup({ platform, group_name: groupName, ...changes });
      const { rule_ids, group_name, is_active } = res.data;
      const updatedIds = new Set(rule_ids);
      setRules(current => current.map(rule => updatedIds.has(rule.id)
        ? { ...rule, group_name, is_active: is_active ?? rule.is_active }
        : rule));
      if (platform === 'google' && groupName !== group_name) {
        setSelectedGroups(current => [...new Set(current.map(name => name === groupName ? group_name : name))]);
      }
      toast.success(res.message);
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    } finally {
      setSavingGroup(false);
    }
  };

  const handleToggle = async (rule) => {
    try {
      await rulesApi.toggle(rule.id, !rule.is_active);
      toast.success(!rule.is_active ? 'Đã bật rule' : 'Đã tắt rule');
      await loadRules();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleRun = async (rule) => {
    const t = toast.loading('Đang chạy rule...');
    try {
      const res = await rulesApi.run(rule.id);
      const result = makeRuleRunResult(rule.name, res.data);
      setDebugPage(0);
      setSkippedPage(0);
      setShowSkipped(false);
      setDebugResult(result);
      // The database count is authoritative; a locked/skipped run does not increment it.
      if (!result.success) {
        toast.error(result.message || 'Rule không thể chạy', { id: t });
      } else if (result.skipped) {
        toast(result.message || 'Rule đang được thực thi', { id: t, icon: 'ℹ️' });
      } else if (result.triggered > 0) {
        toast.success(`Rule đã trigger ${result.triggered} đối tượng`, { id: t });
      } else {
        toast(getRuleRunSummary(result), { id: t, icon: 'ℹ️' });
      }
    } catch (err) {
      const result = makeRuleRunError(rule.name, err);
      setDebugPage(0);
      setSkippedPage(0);
      setShowSkipped(false);
      setDebugResult(result);
      toast.error(result.message, { id: t });
    } finally {
      await loadRules(true);
    }
  };

  const handleDelete = async (rule) => {
    if (!confirm(`Xóa rule "${rule.name}"?`)) return;
    try {
      await rulesApi.delete(rule.id);
      toast.success('Đã xóa');
      await loadRules();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleEdit = (rule) => {
    setEditingRule(rule);
    setDuplicateFrom(null);
    setShowForm(true);
  };

  const handleNew = () => {
    setEditingRule(null);
    setDuplicateFrom(null);
    setShowForm(true);
  };

  const handleDuplicate = (rule) => {
    setEditingRule(null);
    setDuplicateFrom({ ...rule, name: `${rule.name} (Copy)` });
    setShowForm(true);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Quản lý Rule</h1>
          <p className="text-sm text-slate-500 mt-0.5">Tự động hóa quản lý chiến dịch theo điều kiện</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {platform === 'google' && <Link to="/rules/google-datasets" className="btn btn-outline">Bộ dữ liệu Google Ads</Link>}
          <button onClick={handleNew} className="btn btn-primary">
            <Plus size={16} /> Tạo Rule mới
          </button>
        </div>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <PlatformTabs value={platform} onChange={setPlatform} />
        <select
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          className="input py-2 w-52"
        >
          <option value="">Tất cả tài khoản</option>
          {accounts.map(a => (
            <option key={a.id} value={a.id}>{a.account_name}</option>
          ))}
        </select>
      </div>

      {platform === 'google' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
          <div role="group" aria-label="Chế độ xem nhóm" className="inline-flex rounded-lg bg-slate-100 p-1">
            <button type="button" aria-pressed={!filterByGroup} onClick={() => setFilterByGroup(false)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${filterByGroup ? 'text-slate-600 hover:text-slate-900' : 'bg-white text-blue-700 shadow-sm'}`}>
              Tất cả nhóm
            </button>
            <button type="button" aria-pressed={filterByGroup} onClick={() => setFilterByGroup(true)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${filterByGroup ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
              Lọc theo nhóm
            </button>
          </div>
          {filterByGroup && (
            <>
              <details
                ref={groupPickerRef}
                className="group relative w-full sm:w-auto"
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && event.currentTarget.open) {
                    event.stopPropagation();
                    event.currentTarget.open = false;
                    event.currentTarget.querySelector('summary')?.focus();
                  }
                }}
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:border-blue-300 [&::-webkit-details-marker]:hidden">
                  Chọn nhóm
                  <ChevronDown size={15} aria-hidden="true" className="text-slate-500 group-open:rotate-180" />
                </summary>
                <div className="absolute left-0 top-full z-30 mt-2 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:w-80">
                  <div className="border-b border-slate-100 p-3">
                    <div className="relative">
                      <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        aria-label="Tìm tên nhóm"
                        placeholder="Tìm tên nhóm"
                        value={groupSearch}
                        onChange={(event) => setGroupSearch(event.target.value)}
                        className="input py-2 pl-9"
                      />
                    </div>
                  </div>
                  <div className="max-h-56 space-y-0.5 overflow-y-auto p-2">
                    {matchingGroups.length === 0 && (
                      <p className="px-2 py-3 text-sm text-slate-500">Không tìm thấy nhóm</p>
                    )}
                    {matchingGroups.map(([name, groupRules]) => {
                      const checked = selectedGroups.includes(name);
                      return (
                        <label key={name} className={`flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm ${checked ? 'bg-blue-50 text-blue-800' : 'text-slate-700 hover:bg-slate-50'}`}>
                          <input
                            type="checkbox"
                            className="size-4 shrink-0 accent-blue-600"
                            checked={checked}
                            onChange={(event) => {
                              const isChecked = event.target.checked;
                              setSelectedGroups(current => isChecked
                                ? [...current, name]
                                : current.filter(group => group !== name));
                            }}
                          />
                          <span className="min-w-0 flex-1 break-words">{name || 'Chưa có nhóm'}</span>
                          <span className="text-xs tabular-nums text-slate-500">{groupRules.length}</span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2">
                    <span className="text-xs text-slate-500">Đã chọn {selectedGroups.length} nhóm</span>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => {
                      const picker = groupPickerRef.current;
                      picker.open = false;
                      picker.querySelector('summary')?.focus();
                    }}>
                      Xong
                    </button>
                  </div>
                </div>
              </details>
              {selectedGroups.length > 0 && (
                <div aria-label="Các nhóm đã chọn" className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {selectedGroups.map(name => (
                    <button
                      key={name}
                      type="button"
                      aria-label={`Bỏ chọn ${name || 'Chưa có nhóm'}`}
                      title={name || 'Chưa có nhóm'}
                      onClick={() => setSelectedGroups(current => current.filter(group => group !== name))}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100"
                    >
                      <span className="max-w-40 truncate">{name || 'Chưa có nhóm'}</span>
                      <X size={12} aria-hidden="true" className="shrink-0" />
                    </button>
                  ))}
                  {selectedGroups.length > 1 && (
                    <button type="button" className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 hover:underline" onClick={() => setSelectedGroups([])}>
                      Bỏ chọn tất cả
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {loading ? (
        <div className="text-center py-12 text-slate-400">Đang tải...</div>
      ) : googleGroupFilter && selectedGroups.length === 0 ? (
        <div className="card p-6 text-center text-sm text-slate-500">Chọn một hoặc nhiều nhóm để xem rule.</div>
      ) : googleGroupFilter && !groups.some(([name]) => selectedGroups.includes(name)) ? (
        <div className="card p-6 text-center text-sm text-slate-500">Các nhóm đã chọn chưa có rule trong tài khoản đang xem.</div>
      ) : rules.length === 0 ? (
        <div className="card p-12 text-center">
          <AlertCircle size={32} className="text-slate-300 mx-auto mb-3" />
          <div className="text-sm text-slate-500 mb-1">Chưa có rule nào</div>
          <div className="text-xs text-slate-400 mb-4">Tạo rule đầu tiên để tự động hóa quản lý chiến dịch</div>
          <button onClick={handleNew} className="btn btn-primary btn-sm mx-auto">
            <Plus size={14} /> Tạo Rule
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {(() => {
            let colorIdx = -1;
            return groups.map(([groupName, groupRules]) => {
              const color = groupName ? GROUP_COLORS[(colorIdx += 1) % GROUP_COLORS.length] : null;
              if (googleGroupFilter && !selectedGroups.includes(groupName)) return null;
              return (
                <div
                  key={JSON.stringify([platform, groupName])}
                  className={color ? `rounded-xl border ${color.bg} ${color.border} p-3` : ''}
                >
                  {groupName && (
                    <RuleGroupHeader
                      name={groupName}
                      count={groupRules.length}
                      textColor={color.text}
                      accountFiltered={Boolean(accountId)}
                      busy={savingGroup}
                      onUpdate={changes => handleUpdateGroup(groupName, changes)}
                    />
                  )}
                  <div className="grid gap-3">
                    {groupRules.map(rule => (
                      <RuleCard key={rule.id} rule={rule} onToggle={handleToggle} onRun={handleRun} onEdit={handleEdit} onDelete={handleDelete} onDuplicate={handleDuplicate} />
                    ))}
                  </div>
                </div>
              );
            });
          })()}
        </div>
      )}

      {showForm && (
        <RuleFormModal
          rule={editingRule}
          initialData={duplicateFrom}
          platform={platform}
          accounts={accounts}
          existingGroups={[...new Set(rules.map(r => r.group_name).filter(Boolean))]}
          onClose={() => { setShowForm(false); setEditingRule(null); setDuplicateFrom(null); }}
          onSaved={() => { setShowForm(false); setEditingRule(null); setDuplicateFrom(null); loadRules(true, true); }}
        />
      )}

      {debugResult && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl my-8">
            <div className="p-4 border-b flex items-center justify-between">
              <h2 className="font-semibold text-slate-800">Kết quả chạy: {debugResult.ruleName}</h2>
              <button onClick={() => setDebugResult(null)} className="p-1 hover:bg-slate-100 rounded"><X size={16} /></button>
            </div>
            <div className="p-4 space-y-3 max-h-[70vh] overflow-y-auto">
              <div className="text-sm text-slate-500">
                Trigger: <span className="font-semibold text-slate-800">{debugResult.triggered ?? 'Chưa xác định'}</span> |
                Thời gian: <span className="font-semibold text-slate-800">{debugResult.duration == null ? 'Chưa xác định' : `${debugResult.duration}ms`}</span>
              </div>
              {debugResult.message && (
                <div role="status" className={`text-sm rounded-lg p-3 ${debugResult.success ? 'bg-blue-50 text-blue-800' : 'bg-red-50 text-red-800'}`}>
                  {debugResult.message}
                </div>
              )}
              {debugResult.dataSource === 'google_dataset' && (
                <p className="text-sm text-indigo-800">Nguồn số liệu: Bộ dữ liệu Google Ads</p>
              )}
              {debugResult.debug.length === 0 && (
                <p className="text-sm text-slate-500">Không có chi tiết đánh giá đối tượng được trả về.</p>
              )}
              {detailGroups.evaluated.length > 0 && (
                <RuleDebugList items={detailGroups.evaluated} dataSource={debugResult.dataSource} page={debugPage} onPageChange={setDebugPage} />
              )}
              {detailGroups.skipped.length > 0 && (
                <div className="border-t border-slate-200 pt-3 space-y-3">
                  <button
                    type="button"
                    aria-expanded={showSkipped}
                    aria-controls="skipped-rule-results"
                    onClick={() => setShowSkipped(value => !value)}
                    className="w-full text-left text-sm font-medium text-amber-800 bg-amber-50 rounded-lg p-3 hover:bg-amber-100"
                  >
                    {showSkipped ? 'Ẩn' : 'Hiện'} đối tượng bị bỏ qua ({detailGroups.skipped.length})
                  </button>
                  {showSkipped && (
                    <div id="skipped-rule-results" className="space-y-3">
                      <RuleDebugList items={detailGroups.skipped} dataSource={debugResult.dataSource} page={skippedPage} onPageChange={setSkippedPage} />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Each section has its own page so skipped rows never crowd out active evaluations.
function RuleDebugList({ items, page, onPageChange, dataSource }) {
  const pageSize = 50;
  return (
    <>
      {items.length > pageSize && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <button type="button" className="btn-outline" disabled={page === 0} onClick={() => onPageChange(page - 1)}>Trang trước</button>
          <span>Trang {page + 1}/{Math.ceil(items.length / pageSize)} · {items.length} kết quả</span>
          <button type="button" className="btn-outline" disabled={(page + 1) * pageSize >= items.length} onClick={() => onPageChange(page + 1)}>Trang sau</button>
        </div>
      )}
      {items.slice(page * pageSize, (page + 1) * pageSize).map((detail, index) => (
        <RuleDebugRow key={page * pageSize + index} d={detail} dataSource={dataSource} />
      ))}
    </>
  );
}

function RuleDebugRow({ d, dataSource }) {
  return (
                <div className={`border rounded-lg p-3 text-sm ${
                  d.noTargets ? 'border-orange-300 bg-orange-50'
                  : d.passed && !d.skipped ? 'border-emerald-300 bg-emerald-50'
                  : d.skipped ? 'border-amber-300 bg-amber-50'
                  : 'border-slate-200'
                }`}>
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    <span className="font-medium text-slate-800">{d.target}</span>
                    {d.status && <span className="text-xs text-slate-400">({d.status}{d.status_source === 'db_fallback' ? ' · trạng thái lưu trong DB' : ''})</span>}
                    {d.noTargets && <span className="text-xs bg-orange-500 text-white px-2 py-0.5 rounded">⚠ Không tìm thấy đối tượng</span>}
                    {!d.noTargets && d.passed && !d.skipped && <span className="text-xs bg-emerald-600 text-white px-2 py-0.5 rounded">✓ TRIGGER</span>}
                    {!d.noTargets && d.skipped && <span className="text-xs bg-amber-500 text-white px-2 py-0.5 rounded">BỎ QUA: {d.skipped}</span>}
                    {!d.noTargets && !d.passed && !d.skipped && <span className="text-xs bg-slate-400 text-white px-2 py-0.5 rounded">✗ Không thỏa</span>}
                    {!d.noTargets && (
                      <span className={`text-xs ml-auto ${d.liveMetricsAvailable ? 'text-emerald-600' : 'text-red-500'}`}>
                        {dataSource === 'google_dataset' ? 'Bộ dữ liệu' : 'API'}: {d.liveMetricsAvailable ? '✓ Có dữ liệu' : '✗ Không có dữ liệu trong khoảng đã chọn'}
                      </span>
                    )}
                  </div>
                  {d.noTargets && d.noTargetsReason && (
                    <div className="text-xs text-orange-700 bg-orange-100 rounded px-2 py-1">{d.noTargetsReason}</div>
                  )}
                  {d.diagnostics && (
                    <div className="text-xs text-slate-600 rounded bg-slate-50 p-2 space-y-1">
                      <p>Quảng cáo có dữ liệu chi phí: {Object.entries(d.diagnostics.api_metric_items || {}).map(([range, count]) => `${range}: ${count}`).join(', ')}</p>
                      <p>Thông tin quảng cáo từ {dataSource === 'google_dataset' ? 'bộ dữ liệu' : 'API'}: {d.diagnostics.api_metadata_items}</p>
                      {d.diagnostics.matched_selected_campaigns !== null && <p>Chiến dịch đã chọn tìm thấy: {d.diagnostics.matched_selected_campaigns}</p>}
                      <p>Đối tượng sau lọc chiến dịch: {d.diagnostics.targets_before_status_filter} · Sau lọc trạng thái: {d.diagnostics.targets_after_status_filter} · Thiếu trạng thái: {d.diagnostics.unknown_status_targets}</p>
                    </div>
                  )}
                  {d.evaluations?.map((ev, j) => (
                    ev.type === 'group' ? (
                      <div key={j} className={`border rounded-lg p-2 mb-1 ${ev.result ? 'border-emerald-200 bg-emerald-25' : 'border-red-200 bg-red-25'}`}>
                        <div className="text-[10px] font-semibold text-slate-500 mb-1 uppercase">
                          {ev.result ? '✓' : '✗'} Nhóm ({ev.logic})
                        </div>
                        {ev.evaluations?.map((ge, k) => (
                          <div key={k} className={`flex items-center gap-2 text-xs py-1 px-2 rounded mb-0.5 flex-wrap ${ge.result ? 'bg-emerald-100 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
                            <span>{ge.result ? '✓' : '✗'}</span>
                            <span className="font-mono">{ge.condition?.metric} {ge.condition?.operator} {ge.condition?.value}</span>
                            <span className="text-slate-500">({TIME_RANGES.find(t => t.key === (ge.condition?.timeRange || 'today'))?.label || ge.condition?.timeRange || 'today'})</span>
                            <span>→ <strong>{ge.actualValue ?? 'null'}</strong></span>
                            <span className="ml-auto text-slate-400 italic">[{ge.source}]</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div key={j} className={`flex items-center gap-2 text-xs py-1 px-2 rounded flex-wrap ${ev.result ? 'bg-emerald-100 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
                        <span>{ev.result ? '✓' : '✗'}</span>
                        <span className="font-mono">{ev.condition?.metric} {ev.condition?.operator} {ev.condition?.value}</span>
                        <span className="text-slate-500">({TIME_RANGES.find(t => t.key === (ev.condition?.timeRange || 'today'))?.label || ev.condition?.timeRange || 'today'})</span>
                        <span>→ Giá trị thực: <strong>{ev.actualValue ?? 'null'}</strong></span>
                        <span className="ml-auto text-slate-400 italic">[{ev.source}]</span>
                      </div>
                    )
                  ))}
                </div>
  );
}

// ── Chip display for a single condition (used in RuleCard) ──
function ConditionChips({ c, getMetricLabel }) {
  if (c.metric === 'time') return (
    <>
      <span className="bg-white px-2 py-1 rounded border border-slate-200">Thời gian</span>
      <span className="bg-white px-2 py-1 rounded border border-slate-200">{c.timeStart} → {c.timeEnd}</span>
    </>
  );
  if (c.metric === 'name') return (
    <>
      <span className="bg-violet-50 text-violet-700 px-2 py-1 rounded border border-violet-200">Tên</span>
      <span className="bg-white px-2 py-1 rounded border border-slate-200 text-slate-600">
        {STRING_OPERATORS.find(o => o.key === c.operator)?.label || c.operator}
      </span>
      <span className="bg-white px-2 py-1 rounded border border-slate-200 font-medium italic">"{c.value}"</span>
    </>
  );
  return (
    <>
      <span className="bg-white px-2 py-1 rounded border border-slate-200">{getMetricLabel(c.metric)}</span>
      <span className="bg-white px-2 py-1 rounded border border-slate-200 font-mono">{c.operator}</span>
      <span className="bg-white px-2 py-1 rounded border border-slate-200 font-medium">{c.value}</span>
      <span className="bg-blue-50 text-blue-700 px-2 py-1 rounded border border-blue-100">
        {TIME_RANGES.find(t => t.key === c.timeRange)?.label || c.timeRange}
      </span>
    </>
  );
}

// ============== Rule Card ==============
function RuleGroupHeader({ name, count, textColor, accountFiltered, busy, onUpdate }) {
  const [draft, setDraft] = useState(null);

  const saveName = async (event) => {
    event.preventDefault();
    const newName = draft.trim();
    if (busy || !newName || newName === name) return;
    if (await onUpdate({ name: newName })) setDraft(null);
  };

  return (
    <div className="mb-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`break-all text-xs font-semibold uppercase tracking-wide ${textColor}`}>{name}</span>
        <span className="text-xs text-slate-500">({count})</span>
        <div role="group" aria-label={`Thao tác nhóm ${name}`} className="flex flex-wrap gap-2 sm:ml-auto">
          <button type="button" className="btn btn-outline btn-sm" disabled={busy}
            onClick={() => setDraft(name)}>Đổi tên</button>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy}
            onClick={() => onUpdate({ is_active: true })}>Bật tất cả</button>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy}
            onClick={() => onUpdate({ is_active: false })}>Tắt tất cả</button>
        </div>
      </div>
      {accountFiltered && <p className="text-xs text-slate-500">Thao tác nhóm áp dụng cho mọi tài khoản trên nền tảng này.</p>}
      {draft !== null && (
        <form onSubmit={saveName} className="flex flex-wrap items-center gap-2">
          <input autoFocus aria-label="Tên nhóm mới" className="input w-full sm:w-64" value={draft}
            onChange={event => setDraft(event.target.value)} maxLength={100} required disabled={busy} />
          <button type="submit" className="btn btn-primary btn-sm"
            disabled={busy || !draft.trim() || draft.trim() === name}>Lưu tên</button>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy}
            onClick={() => setDraft(null)}>Hủy</button>
        </form>
      )}
    </div>
  );
}

function RuleCard({ rule, onToggle, onRun, onEdit, onDelete, onDuplicate }) {
  const conditions = rule.conditions || [];
  const actions = rule.actions || [];

  const getMetricLabel = (key) => {
    for (const platform of Object.values(METRICS_BY_PLATFORM)) {
      const m = platform.find(x => x.key === key);
      if (m) return m.label;
    }
    return key;
  };

  return (
    <div className="card p-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <h3 className="font-semibold text-slate-800">{rule.name}</h3>
            <span className={`badge ${rule.is_active ? 'badge-success' : 'badge-warning'}`}>
              {rule.is_active ? 'Đang chạy' : 'Tạm dừng'}
            </span>
            <span className="badge badge-info text-[10px]">
              {rule.scope === 'campaign' ? 'Chiến dịch' : rule.scope === 'ad_group' ? 'Nhóm QC' : 'QC'}
            </span>
            {rule.target_mode === 'specific' && rule.target_ids?.length > 0 && (
              <span className="badge badge-warning text-[10px]">
                {rule.target_ids.length} {rule.scope === 'campaign' ? 'chiến dịch' : rule.scope === 'ad_group' ? 'nhóm QC' : 'QC'} đã chọn
              </span>
            )}
            {rule.target_status_filter && rule.target_status_filter !== 'all' && (
              <span className={`badge text-[10px] ${rule.target_status_filter === 'active' ? 'badge-success' : 'badge-warning'}`}>
                {rule.target_status_filter === 'active' ? 'Đang chạy' : 'Đã tắt'}
              </span>
            )}
            {rule.email_notify && (
              <span className="badge badge-info text-[10px]"><Mail size={10} className="inline mr-1" /> Email</span>
            )}
          </div>
          {rule.description && <p className="text-xs text-slate-500 mb-1">{rule.description}</p>}
          <div className="text-xs text-slate-400 flex items-center gap-3 flex-wrap">
            <span><Clock size={10} className="inline mr-1" /> Cooldown: {rule.cooldown_minutes} phút</span>
            {rule.account_name && <span>Tài khoản: {rule.account_name}</span>}
            {rule.last_triggered_at && <span>Trigger gần nhất: {timeAgo(rule.last_triggered_at)}</span>}
            <span>Chạy {rule.total_runs || 0} lần · Trigger {rule.total_triggers || 0} lần</span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => onToggle(rule)}
            className={`p-2 rounded-lg ${rule.is_active ? 'text-emerald-600 bg-emerald-50' : 'text-slate-400 bg-slate-50'} hover:opacity-80`}
            title={rule.is_active ? 'Tắt rule' : 'Bật rule'}
          >
            <Power size={14} />
          </button>
          <button onClick={() => onRun(rule)} className="p-2 text-blue-600 bg-blue-50 rounded-lg hover:opacity-80" title="Chạy ngay">
            <Play size={14} />
          </button>
          <button onClick={() => onEdit(rule)} className="p-2 text-slate-600 bg-slate-50 rounded-lg hover:opacity-80" title="Sửa">
            <Edit size={14} />
          </button>
          <button onClick={() => onDuplicate(rule)} className="p-2 text-slate-600 bg-slate-50 rounded-lg hover:opacity-80" title="Sao chép rule">
            <Copy size={14} />
          </button>
          <button onClick={() => onDelete(rule)} className="p-2 text-red-600 bg-red-50 rounded-lg hover:opacity-80" title="Xóa">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Conditions */}
      <div className="bg-slate-50 rounded-lg p-3 space-y-2 mb-2">
        <div className="text-[11px] uppercase text-slate-500 font-medium tracking-wide">Điều kiện ({rule.conditions_logic})</div>
        {conditions.map((c, i) => {
          if (c.type === 'group') {
            return (
              <div key={i}>
                {i > 0 && <div className="text-[10px] font-semibold text-slate-400 py-0.5">{rule.conditions_logic}</div>}
                <div className="border border-violet-200 bg-violet-50 rounded-lg p-2">
                  <div className="text-[10px] text-violet-600 font-semibold mb-1 uppercase">Nhóm {i + 1} ({c.logic || 'AND'})</div>
                  <div className="space-y-1">
                    {(c.conditions || []).map((gc, j) => (
                      <div key={j} className="flex items-center gap-1.5 text-xs flex-wrap">
                        {j > 0 && <span className="text-violet-400 font-medium text-[10px]">{c.logic || 'AND'}</span>}
                        <ConditionChips c={gc} getMetricLabel={getMetricLabel} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          }
          return (
            <div key={i} className="flex items-center gap-2 text-xs flex-wrap">
              {i > 0 && <span className="text-slate-400 font-medium">{rule.conditions_logic}</span>}
              <ConditionChips c={c} getMetricLabel={getMetricLabel} />
            </div>
          );
        })}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] uppercase text-slate-500 font-medium tracking-wide mr-1">Hành động:</span>
        {actions.map((a, i) => {
          const at = getActionTypes(rule.scope, rule.platform).find(t => t.key === a.type);
          const colorClass = {
            green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            red: 'bg-red-50 text-red-700 border-red-200',
            blue: 'bg-blue-50 text-blue-700 border-blue-200',
            amber: 'bg-amber-50 text-amber-700 border-amber-200',
            orange: 'bg-orange-50 text-orange-700 border-orange-200',
          }[at?.color] || 'bg-slate-50 text-slate-700 border-slate-200';
          return (
            <span key={i} className={`text-xs px-2 py-1 rounded border ${colorClass}`}>
              {at?.label || a.type}
            </span>
          );
        })}
      </div>
    </div>
  );
}

// ============== Condition Row Inputs (reused by flat + group mode) ==============
function ConditionRowInputs({ c, metrics, platform, onChange, onMetricChange, onRemove }) {
  const timeRanges = getTimeRanges(platform || 'google');
  return (
    <>
      <select
        value={c.metric || 'spend'}
        onChange={(e) => onMetricChange(e.target.value)}
        className="border border-slate-200 rounded-md px-2 py-1.5 text-xs bg-white min-w-[160px]"
      >
        {metrics.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
      </select>

      {c.metric === 'time' ? (
        <>
          <span className="text-xs text-slate-500">từ</span>
          <input type="time" value={c.timeStart || '06:00'} onChange={(e) => onChange('timeStart', e.target.value)} className="border border-slate-200 rounded-md px-2 py-1.5 text-xs" />
          <span className="text-xs text-slate-500">đến</span>
          <input type="time" value={c.timeEnd || '22:00'} onChange={(e) => onChange('timeEnd', e.target.value)} className="border border-slate-200 rounded-md px-2 py-1.5 text-xs" />
        </>
      ) : c.metric === 'name' ? (
        <>
          <select value={c.operator || 'contains'} onChange={(e) => onChange('operator', e.target.value)} className="border border-slate-200 rounded-md px-2 py-1.5 text-xs bg-white w-36">
            {STRING_OPERATORS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <input
            type="text" value={c.value || ''} onChange={(e) => onChange('value', e.target.value)}
            className="border border-slate-200 rounded-md px-2 py-1.5 text-xs flex-1 min-w-[140px]"
            placeholder='VD: "camp_abc", "test", "video"'
          />
          <span className="text-[10px] text-slate-400 whitespace-nowrap">(không phân biệt hoa thường)</span>
        </>
      ) : (
        <>
          <select value={c.operator || '>'} onChange={(e) => onChange('operator', e.target.value)} className="border border-slate-200 rounded-md px-2 py-1.5 text-xs bg-white font-mono w-16">
            <option value=">">{'>'}</option>
            <option value="<">{'<'}</option>
            <option value="=">=</option>
            <option value=">=">≥</option>
            <option value="<=">≤</option>
            <option value="!=">≠</option>
          </select>
          <input
            type="number" step="any" value={c.value ?? 0}
            onChange={(e) => onChange('value', Number(e.target.value))}
            className="border border-slate-200 rounded-md px-2 py-1.5 text-xs w-24" placeholder="Giá trị"
          />
          <select value={c.timeRange || 'today'} onChange={(e) => onChange('timeRange', e.target.value)} className="border border-slate-200 rounded-md px-2 py-1.5 text-xs bg-blue-50 text-blue-700 w-36">
            {timeRanges.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
        </>
      )}

      <button type="button" onClick={onRemove} className="p-1 text-red-500 hover:bg-red-50 rounded-md ml-auto flex-shrink-0">
        <X size={14} />
      </button>
    </>
  );
}

// ============== Rule Form Modal ==============
function RuleFormModal({ rule, initialData, platform, accounts, existingGroups = [], onClose, onSaved }) {
  // Khi sao chép rule: prefill từ initialData nhưng vẫn tạo mới (rule = null)
  const source = rule || initialData;
  const [name, setName] = useState(source?.name || '');
  const [description, setDescription] = useState(source?.description || '');
  const [groupName, setGroupName] = useState(source?.group_name || '');
  const [scope, setScope] = useState(source?.scope || 'campaign');
  const [accountId, setAccountId] = useState(source?.account_id || '');
  const [cooldown, setCooldown] = useState(source?.cooldown_minutes || 60);
  const [isActive, setIsActive] = useState(source?.is_active !== false);
  const [emailNotify, setEmailNotify] = useState(source?.email_notify !== false);
  const [conditionsLogic, setConditionsLogic] = useState(source?.conditions_logic || 'AND');
  const [conditions, setConditions] = useState(() => {
    const conds = source?.conditions || [{ metric: 'spend', operator: '>', value: 0, timeRange: 'today' }];
    return Array.isArray(conds) ? conds : [{ metric: 'spend', operator: '>', value: 0, timeRange: 'today' }];
  });
  const [useGroupMode, setUseGroupMode] = useState(() =>
    Array.isArray(source?.conditions) && source.conditions.some(c => c.type === 'group')
  );
  const [action, setAction] = useState((source?.actions || [{ type: 'notify' }])[0]?.type || 'notify');
  const [saving, setSaving] = useState(false);
  const [targetMode, setTargetMode] = useState(source?.target_mode || 'all');
  const [selectedTargets, setSelectedTargets] = useState(source?.target_ids || []);
  const [statusFilter, setStatusFilter] = useState(source?.target_status_filter || 'all');
  const [showPicker, setShowPicker] = useState(false);

  const metrics = METRICS_BY_PLATFORM[platform];

  // ── Flat mode functions ──
  const addCondition = () =>
    setConditions(prev => [...prev, { metric: 'spend', operator: '>', value: 0, timeRange: 'today' }]);

  const removeCondition = (idx) =>
    setConditions(prev => prev.filter((_, i) => i !== idx));

  const updateCondition = (idx, field, value) =>
    setConditions(prev => { const n = [...prev]; n[idx] = { ...n[idx], [field]: value }; return n; });

  // ── Group mode functions ──
  const enableGroupMode = () => {
    const flatConds = conditions.filter(c => !c.type);
    setConditions([{
      type: 'group', logic: 'AND',
      conditions: flatConds.length > 0 ? flatConds : [{ metric: 'spend', operator: '>', value: 0, timeRange: 'today' }],
    }]);
    setUseGroupMode(true);
  };

  const disableGroupMode = () => {
    const allFlat = conditions.flatMap(c => c.type === 'group' ? (c.conditions || []) : [c]);
    setConditions(allFlat.length > 0 ? allFlat : [{ metric: 'spend', operator: '>', value: 0, timeRange: 'today' }]);
    setUseGroupMode(false);
  };

  const addGroup = () =>
    setConditions(prev => [...prev, {
      type: 'group', logic: 'AND',
      conditions: [{ metric: 'spend', operator: '>', value: 0, timeRange: 'today' }],
    }]);

  const removeGroup = (gi) =>
    setConditions(prev => prev.filter((_, i) => i !== gi));

  const updateGroupLogic = (gi, logic) =>
    setConditions(prev => { const n = [...prev]; n[gi] = { ...n[gi], logic }; return n; });

  const addConditionToGroup = (gi) =>
    setConditions(prev => {
      const n = [...prev];
      n[gi] = { ...n[gi], conditions: [...(n[gi].conditions || []), { metric: 'spend', operator: '>', value: 0, timeRange: 'today' }] };
      return n;
    });

  const removeConditionFromGroup = (gi, ci) =>
    setConditions(prev => {
      const n = [...prev];
      n[gi] = { ...n[gi], conditions: n[gi].conditions.filter((_, i) => i !== ci) };
      return n;
    });

  const updateConditionInGroup = (gi, ci, field, value) =>
    setConditions(prev => {
      const n = [...prev];
      const gc = [...n[gi].conditions];
      gc[ci] = { ...gc[ci], [field]: value };
      n[gi] = { ...n[gi], conditions: gc };
      return n;
    });

  const handleMetricChange = (newMetric, currentCond, updateFn) => {
    if (newMetric === 'name') return updateFn({ metric: 'name', operator: 'contains', value: '' });
    if (newMetric === 'time') return updateFn({ metric: 'time', timeStart: '06:00', timeEnd: '22:00' });
    if (currentCond.metric === 'name' || currentCond.metric === 'time')
      return updateFn({ metric: newMetric, operator: '>', value: 0, timeRange: 'today' });
    return updateFn({ ...currentCond, metric: newMetric });
  };

  const handleSubmit = async () => {
    if (!name) return toast.error('Vui lòng nhập tên rule');
    if (conditions.length === 0) return toast.error('Vui lòng thêm ít nhất 1 điều kiện');
    setSaving(true);
    try {
      const data = {
        platform,
        account_id: accountId || null,
        name, description, scope,
        group_name: groupName || null,
        conditions, conditions_logic: conditionsLogic,
        actions: [{ type: action }],
        cooldown_minutes: Number(cooldown),
        is_active: isActive,
        email_notify: emailNotify,
        target_mode: targetMode,
        target_ids: selectedTargets,
        target_status_filter: statusFilter,
      };

      if (rule) {
        await rulesApi.update(rule.id, data);
        toast.success('Đã cập nhật rule');
      } else {
        await rulesApi.create(data);
        toast.success('Đã tạo rule');
      }
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl my-8">
        <div className="p-5 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white rounded-t-2xl z-10">
          <h2 className="text-lg font-semibold">{rule ? 'Sửa Rule' : initialData ? 'Sao chép Rule' : 'Tạo Rule mới'}</h2>
          <button onClick={onClose} className="p-1 hover:bg-slate-100 rounded-md"><X size={18} /></button>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Tên rule *</label>
              <input value={name} onChange={(e) => setName(e.target.value)} className="input" placeholder="VD: Tắt camp khi CPV > 500đ" />
            </div>
            <div>
              <label className="label">Tài khoản</label>
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="input">
                <option value="">Áp dụng tất cả tài khoản {PLATFORM_LABELS[platform]}</option>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.account_name}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Mô tả</label>
              <input value={description} onChange={(e) => setDescription(e.target.value)} className="input" placeholder="Mô tả ngắn về rule này" />
            </div>
            <div>
              <label className="label">Nhóm rule (không bắt buộc)</label>
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                className="input"
                placeholder="VD: Camp ABC - Ngưỡng chi phí"
                list="rule-group-suggestions"
              />
              <datalist id="rule-group-suggestions">
                {existingGroups.map(g => <option key={g} value={g} />)}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="label">Phạm vi *</label>
              <select value={scope} onChange={(e) => setScope(e.target.value)} className="input">
                <option value="campaign">Chiến dịch</option>
                <option value="ad_group">Nhóm quảng cáo</option>
                <option value="ad">Quảng cáo</option>
              </select>
            </div>
            <div>
              <label className="label">Trạng thái áp dụng</label>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="input">
                <option value="all">Tất cả</option>
                <option value="active">Đang chạy</option>
                <option value="paused">Đã tắt</option>
              </select>
            </div>
            <div>
              <label className="label">Cooldown (phút)</label>
              <input type="number" value={cooldown} onChange={(e) => setCooldown(e.target.value)} className="input" min="1" />
            </div>
            <div className="flex items-end gap-3 flex-wrap">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                Kích hoạt ngay
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={emailNotify} onChange={(e) => setEmailNotify(e.target.checked)} />
                Gửi email
              </label>
            </div>
          </div>

          {platform === 'google' && scope !== 'ad' && (
            <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Google Ads chỉ hỗ trợ tắt/bật ổn định ở cấp quảng cáo. Rule vẫn đo lường điều kiện ở cấp {scope === 'campaign' ? 'chiến dịch' : 'nhóm quảng cáo'} như đã chọn,
              nhưng khi trigger, AdsPro sẽ tự động tắt/bật toàn bộ quảng cáo bên trong {scope === 'campaign' ? 'chiến dịch' : 'nhóm quảng cáo'} đó thay vì tắt/bật trực tiếp {scope === 'campaign' ? 'chiến dịch' : 'nhóm quảng cáo'}.
            </div>
          )}

          {/* Target selection */}
          <div>
            <label className="label">Áp dụng cho</label>
            <div className="flex gap-2 mb-2 flex-wrap">
              <button
                type="button"
                onClick={() => { setTargetMode('all'); setSelectedTargets([]); }}
                className={`px-3 py-1.5 rounded-lg text-sm border-2 transition-colors ${targetMode === 'all' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600'}`}
              >
                Tất cả {scope === 'campaign' ? 'chiến dịch' : scope === 'ad_group' ? 'nhóm quảng cáo' : 'quảng cáo'}
              </button>
              <button
                type="button"
                onClick={() => { setTargetMode('specific'); setShowPicker(true); }}
                className={`px-3 py-1.5 rounded-lg text-sm border-2 transition-colors ${targetMode === 'specific' ? 'border-violet-500 bg-violet-50 text-violet-700' : 'border-slate-200 bg-white text-slate-600'}`}
              >
                Chọn chiến dịch cụ thể
              </button>
            </div>

            {targetMode === 'specific' && (
              <div className="bg-violet-50 border border-violet-200 rounded-lg p-3">
                {scope !== 'campaign' && (
                  <div className="text-xs text-violet-500 mb-2 bg-violet-100 rounded px-2 py-1">
                    Rule sẽ áp dụng cho tất cả {scope === 'ad_group' ? 'nhóm quảng cáo' : 'quảng cáo'} trong các chiến dịch đã chọn
                  </div>
                )}
                {selectedTargets.length === 0 ? (
                  <div className="text-sm text-violet-600 text-center py-2">
                    Chưa chọn chiến dịch nào
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1 mb-2">
                    {selectedTargets.slice(0, 5).map(t => (
                      <span key={t.id} className="bg-white text-violet-700 text-xs px-2 py-1 rounded border border-violet-200 flex items-center gap-1 max-w-[200px]">
                        <span className="truncate">{t.name}</span>
                        <button type="button" onClick={() => setSelectedTargets(selectedTargets.filter(x => x.id !== t.id))} className="flex-shrink-0 text-violet-400 hover:text-violet-700">
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                    {selectedTargets.length > 5 && (
                      <span className="text-xs text-violet-600 px-2 py-1">+{selectedTargets.length - 5} khác</span>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setShowPicker(true)}
                  className="text-xs text-violet-600 hover:text-violet-800 underline"
                >
                  {selectedTargets.length === 0 ? '+ Chọn chiến dịch' : 'Sửa danh sách chiến dịch'}
                </button>
              </div>
            )}
          </div>

          {/* Conditions */}
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-2">
              <label className="label !mb-0">Điều kiện *</label>
              <div className="flex items-center gap-2 flex-wrap">
                <select value={conditionsLogic} onChange={(e) => setConditionsLogic(e.target.value)} className="text-xs border border-slate-200 rounded px-2 py-1">
                  <option value="AND">VÀ (Tất cả phải đúng)</option>
                  <option value="OR">HOẶC (Một trong các điều kiện)</option>
                </select>
                {!useGroupMode ? (
                  <>
                    <button type="button" onClick={addCondition} className="btn btn-outline btn-sm">
                      <Plus size={12} /> Thêm
                    </button>
                    <button type="button" onClick={enableGroupMode} className="btn btn-outline btn-sm text-violet-600 border-violet-300 hover:bg-violet-50">
                      Nhóm điều kiện
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" onClick={addGroup} className="btn btn-outline btn-sm text-violet-600 border-violet-300 hover:bg-violet-50">
                      <Plus size={12} /> Thêm nhóm
                    </button>
                    <button type="button" onClick={disableGroupMode} className="text-xs text-slate-400 hover:text-slate-600 underline">
                      Chế độ đơn giản
                    </button>
                  </>
                )}
              </div>
            </div>

            {!useGroupMode ? (
              // ── Flat mode ──
              <div className="space-y-2 bg-slate-50 p-3 rounded-lg">
                {conditions.map((c, idx) => (
                  <div key={idx} className="flex items-center gap-2 flex-wrap">
                    {idx > 0 && <span className="text-xs font-medium text-slate-500">{conditionsLogic}</span>}
                    <ConditionRowInputs
                      c={c} metrics={metrics} platform={platform}
                      onChange={(field, val) => {
                        if (field === '__full__') { const n = [...conditions]; n[idx] = val; setConditions(n); }
                        else updateCondition(idx, field, val);
                      }}
                      onMetricChange={(newMetric) =>
                        handleMetricChange(newMetric, c, (next) => { const n = [...conditions]; n[idx] = next; setConditions(n); })
                      }
                      onRemove={() => removeCondition(idx)}
                    />
                  </div>
                ))}
              </div>
            ) : (
              // ── Group mode ──
              <div className="space-y-3">
                {conditions.map((group, gi) => (
                  <div key={gi}>
                    {gi > 0 && (
                      <div className="flex items-center gap-2 py-1 px-3">
                        <div className="flex-1 h-px bg-slate-200" />
                        <span className="text-xs font-semibold text-slate-400 uppercase">{conditionsLogic}</span>
                        <div className="flex-1 h-px bg-slate-200" />
                      </div>
                    )}
                    <div className="border-2 border-violet-200 bg-violet-50/40 rounded-xl p-3">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-violet-700">Nhóm {gi + 1}</span>
                          <select
                            value={group.logic || 'AND'}
                            onChange={(e) => updateGroupLogic(gi, e.target.value)}
                            className="text-xs border border-violet-300 bg-white rounded px-2 py-1 text-violet-700"
                          >
                            <option value="AND">VÀ</option>
                            <option value="OR">HOẶC</option>
                          </select>
                        </div>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => addConditionToGroup(gi)} className="text-xs text-violet-600 hover:text-violet-800 px-2 py-1 rounded hover:bg-violet-100">
                            <Plus size={11} className="inline mr-0.5" />Thêm
                          </button>
                          {conditions.length > 1 && (
                            <button type="button" onClick={() => removeGroup(gi)} className="p-1 text-red-400 hover:text-red-600 hover:bg-red-50 rounded">
                              <X size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="space-y-2">
                        {(group.conditions || []).map((c, ci) => (
                          <div key={ci} className="flex items-center gap-2 flex-wrap">
                            {ci > 0 && <span className="text-xs font-medium text-violet-400">{group.logic || 'AND'}</span>}
                            <ConditionRowInputs
                              c={c} metrics={metrics} platform={platform}
                              onChange={(field, val) => {
                                if (field === '__full__') updateConditionInGroup(gi, ci, '__full__', val);
                                else updateConditionInGroup(gi, ci, field, val);
                              }}
                              onMetricChange={(newMetric) =>
                                handleMetricChange(newMetric, c, (next) => {
                                  const n = [...conditions];
                                  const gc = [...n[gi].conditions];
                                  gc[ci] = next;
                                  n[gi] = { ...n[gi], conditions: gc };
                                  setConditions(n);
                                })
                              }
                              onRemove={() => removeConditionFromGroup(gi, ci)}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Actions - single select */}
          <div>
            <label className="label">Hành động *</label>
            <div className="grid grid-cols-2 gap-2">
              {getActionTypes(scope, platform).map(at => {
                const isSelected = action === at.key;
                const colorClass = {
                  green: isSelected ? 'bg-emerald-50 border-emerald-400 text-emerald-700' : 'bg-white border-slate-200 text-slate-600',
                  red: isSelected ? 'bg-red-50 border-red-400 text-red-700' : 'bg-white border-slate-200 text-slate-600',
                  blue: isSelected ? 'bg-blue-50 border-blue-400 text-blue-700' : 'bg-white border-slate-200 text-slate-600',
                  amber: isSelected ? 'bg-amber-50 border-amber-400 text-amber-700' : 'bg-white border-slate-200 text-slate-600',
                  orange: isSelected ? 'bg-orange-50 border-orange-400 text-orange-700' : 'bg-white border-slate-200 text-slate-600',
                }[at.color];
                return (
                  <button
                    key={at.key}
                    type="button"
                    onClick={() => setAction(at.key)}
                    className={`p-3 rounded-lg border-2 text-left transition-colors flex items-center gap-2 ${colorClass}`}
                  >
                    <span className={`w-4 h-4 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${isSelected ? 'border-current' : 'border-slate-300'}`}>
                      {isSelected && <span className="w-2 h-2 rounded-full bg-current" />}
                    </span>
                    <span className="text-sm font-medium">{at.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="p-5 border-t border-slate-100 flex justify-end gap-2 sticky bottom-0 bg-white rounded-b-2xl">
          <button onClick={onClose} className="btn btn-outline">Hủy</button>
          <button onClick={handleSubmit} disabled={saving} className="btn btn-primary">
            {saving ? 'Đang lưu...' : (rule ? 'Cập nhật' : 'Tạo Rule')}
          </button>
        </div>

        {showPicker && (
          <TargetPickerModal
            platform={platform}
            accountId={accountId}
            scope="campaign"
            selected={selectedTargets}
            onClose={() => setShowPicker(false)}
            onSave={(targets) => { setSelectedTargets(targets); setShowPicker(false); }}
          />
        )}
      </div>
    </div>
  );
}

// ============== Target Picker Modal ==============
function TargetPickerModal({ platform, accountId, scope, selected, onClose, onSave }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [checked, setChecked] = useState(() => new Map(selected.map(t => [t.id, t])));

  useEffect(() => {
    const t = setTimeout(() => loadItems(search), search ? 300 : 0);
    return () => clearTimeout(t);
  }, [search]);

  const loadItems = async (searchTerm) => {
    setLoading(true);
    try {
      const res = await campaignsApi.getTargets({
        platform,
        account_id: accountId || undefined,
        scope,
        search: searchTerm || undefined,
      });
      setItems(res.data.targets || []);
    } catch (err) {
      toast.error('Không thể tải danh sách');
    } finally {
      setLoading(false);
    }
  };

  // Backend đã lọc theo search khi có searchTerm; giữ filter phía client chỉ để phản hồi tức thì.
  const filtered = items.filter(item =>
    !search || item.name.toLowerCase().includes(search.toLowerCase())
  );

  const toggle = (item) => {
    const next = new Map(checked);
    if (next.has(item.id)) {
      next.delete(item.id);
    } else {
      next.set(item.id, { id: item.id, name: item.name, status: item.status });
    }
    setChecked(next);
  };

  const toggleAll = () => {
    if (filtered.every(item => checked.has(item.id))) {
      const next = new Map(checked);
      filtered.forEach(item => next.delete(item.id));
      setChecked(next);
    } else {
      const next = new Map(checked);
      filtered.forEach(item => next.set(item.id, { id: item.id, name: item.name, status: item.status }));
      setChecked(next);
    }
  };

  const isActive = (status) => ['ENABLED', 'ACTIVE', 'ENABLE', 'enable', 'active'].includes(status);

  const selectedList = [...checked.values()];
  const scopeLabel = scope === 'campaign' ? 'chiến dịch' : scope === 'ad_group' ? 'nhóm quảng cáo' : 'quảng cáo';

  return (
    <div className="fixed inset-0 bg-black/60 z-[60] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl flex flex-col" style={{ maxHeight: '82vh' }}>
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between flex-shrink-0">
          <div>
            <h3 className="font-semibold text-slate-800">Chọn {scopeLabel}</h3>
            <p className="text-xs text-slate-400 mt-0.5">{checked.size > 0 ? `Đã chọn ${checked.size} ${scopeLabel}` : `Chọn ${scopeLabel} để áp dụng rule`}</p>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-400"><X size={18} /></button>
        </div>

        <div className="flex flex-col sm:flex-row flex-1 min-h-0 overflow-hidden">
          {/* Left: list */}
          <div className="flex-1 flex flex-col min-h-0 min-w-0">
            {/* Search + count row */}
            <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-3 flex-shrink-0">
              <div className="relative flex-1">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`Tìm kiếm theo tên ${scopeLabel}...`}
                  className="w-full pl-8 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-400 bg-slate-50"
                />
              </div>
              <span className="text-xs text-slate-400 whitespace-nowrap flex-shrink-0">
                {loading ? 'Đang tải...' : `${filtered.length}/${items.length}`}
              </span>
              {!loading && filtered.length > 0 && (
                <button type="button" onClick={toggleAll} className="text-xs text-blue-600 hover:underline whitespace-nowrap flex-shrink-0">
                  {filtered.every(item => checked.has(item.id)) ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                </button>
              )}
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {loading ? (
                <div className="text-center py-10 text-slate-400 text-sm">Đang tải...</div>
              ) : filtered.length === 0 ? (
                <div className="text-center py-10 text-slate-400 text-sm px-6">
                  {items.length === 0 ? `Chưa có ${scopeLabel} nào trong DB. Hãy đồng bộ dữ liệu trước.` : 'Không tìm thấy kết quả'}
                </div>
              ) : (
                filtered.map(item => (
                  <label
                    key={item.id}
                    className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors ${
                      checked.has(item.id)
                        ? 'bg-blue-50 border-l-2 border-blue-400'
                        : 'hover:bg-slate-50 border-l-2 border-transparent'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked.has(item.id)}
                      onChange={() => toggle(item)}
                      className="w-4 h-4 rounded accent-blue-600 flex-shrink-0"
                    />
                    <span className={`w-2 h-2 rounded-full flex-shrink-0 ${isActive(item.status) ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-slate-700 truncate leading-snug">{item.name}</div>
                      {item.parent_name && (
                        <div className="text-xs text-slate-400 truncate mt-0.5">{item.parent_name}</div>
                      )}
                    </div>
                  </label>
                ))
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="h-px w-full sm:h-auto sm:w-px bg-slate-100 flex-shrink-0" />

          {/* Right: selected panel */}
          <div className="w-full sm:w-56 max-h-40 sm:max-h-none flex flex-col min-h-0 flex-shrink-0 bg-slate-50">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between flex-shrink-0">
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                Đã chọn ({checked.size})
              </span>
              {checked.size > 0 && (
                <button type="button" onClick={() => setChecked(new Map())} className="text-xs text-red-500 hover:text-red-700">
                  Xoá tất cả
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto">
              {checked.size === 0 ? (
                <div className="text-center py-8 px-3 text-xs text-slate-400">Chưa chọn mục nào</div>
              ) : (
                selectedList.map(t => (
                  <div key={t.id} className="flex items-start gap-2 px-3 py-2.5 border-b border-slate-200 group hover:bg-white transition-colors">
                    <span className={`w-2 h-2 rounded-full flex-shrink-0 mt-1 ${isActive(t.status) ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                    <span className="flex-1 text-xs text-slate-700 leading-relaxed line-clamp-2">{t.name}</span>
                    <button type="button" onClick={() => toggle(t)} className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-500 flex-shrink-0 mt-0.5 transition-opacity">
                      <X size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-100 flex items-center justify-between flex-shrink-0">
          <span className="text-xs text-slate-400">{checked.size > 0 ? `${checked.size} ${scopeLabel} được chọn` : 'Chưa có lựa chọn nào'}</span>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="btn btn-outline btn-sm">Hủy</button>
            <button type="button" onClick={() => onSave(selectedList)} className="btn btn-primary btn-sm" disabled={checked.size === 0}>
              Xong {checked.size > 0 ? `(${checked.size})` : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
