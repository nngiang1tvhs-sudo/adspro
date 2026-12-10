import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Database, Plus, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { dashboardApi, googleDatasetsApi } from '../services/api';

const scopes = { campaign: 'Chiến dịch', ad_group: 'Nhóm quảng cáo', ad: 'Quảng cáo' };
const ranges = {
  today: 'Hôm nay', '3d': '3 ngày qua', '7d': '7 ngày qua', all_time: 'Toàn thời gian',
  yesterday: 'Hôm qua', '5d': '5 ngày qua', '14d': '14 ngày qua', '30d': '30 ngày qua',
  this_month: 'Tháng này', last_month: 'Tháng trước', all: '31 ngày gồm hôm nay', '180d': '180 ngày qua',
};
const intervals = [5, 10, 15, 30, 60, 120, 360, 720, 1440];
const time = value => value ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—';
const intervalLabel = interval => interval < 60 ? `${interval} phút` : `${interval / 60} giờ`;
const fieldsFor = ({ name, account_id, scope, time_range, interval_minutes, enabled }) =>
  ({ name, account_id, scope, time_range, interval_minutes, enabled });

export default function GoogleDatasetsPage() {
  const [accounts, setAccounts] = useState([]);
  const [datasets, setDatasets] = useState(null);
  const [retryAt, setRetryAt] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const requestNumber = useRef(0);

  const load = async () => {
    const request = ++requestNumber.current;
    try {
      const { data } = await googleDatasetsApi.list();
      if (request !== requestNumber.current) return;
      setDatasets(data.datasets);
      setRetryAt(data.retry_at);
      setLoadError('');
    } catch (err) {
      if (request === requestNumber.current) setLoadError(err.message);
    }
  };

  useEffect(() => {
    dashboardApi.getAccounts('google')
      .then(({ data }) => setAccounts(data.accounts))
      .catch(err => toast.error(err.message));
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  const perform = async (action, inline = false) => {
    setBusy(true);
    setFormError('');
    try {
      await action();
    } catch (err) {
      if (inline) setFormError(err.message);
      else toast.error(err.message);
    } finally {
      await load();
      setBusy(false);
    }
  };

  const submit = event => {
    event.preventDefault();
    perform(async () => {
      const data = fieldsFor(draft);
      const res = draft.id ? await googleDatasetsApi.update(draft.id, data) : await googleDatasetsApi.create(data);
      toast.success(res.message);
      setDraft(null);
    }, true);
  };

  const edit = dataset => {
    setFormError('');
    setDraft({ ...dataset, originalEnabled: dataset.enabled });
  };

  const updateField = (key, value) => setDraft(current => ({ ...current, [key]: value }));

  return (
    <div className="space-y-4">
      <header className="rounded-2xl bg-gradient-to-br from-indigo-950 via-indigo-900 to-teal-800 p-5 text-white shadow-sm sm:p-7">
        <Link to="/rules" className="inline-flex items-center gap-2 rounded-md text-sm text-indigo-100 hover:text-white">
          <ArrowLeft size={16} /> Quản lý Rule
        </Link>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <Database size={25} className="text-teal-200" aria-hidden="true" />
              <h1 className="text-2xl font-bold sm:text-3xl">Bộ dữ liệu Google Ads</h1>
            </div>
            <p className="mt-2 text-sm text-indigo-100">Quản lý nguồn số liệu cho các rule Google Ads.</p>
          </div>
          <button className="btn bg-teal-200 text-teal-950 hover:bg-teal-100" disabled={busy || !accounts.length} onClick={() => edit({
            name: '', account_id: accounts[0].id, scope: 'campaign', time_range: 'today', interval_minutes: 5, enabled: true,
          })}><Plus size={16} /> Thêm bộ dữ liệu</button>
        </div>
      </header>

      {retryAt && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Google yêu cầu chờ đến {time(retryAt)} (giờ Việt Nam).</p>}
      {loadError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{loadError}</p>}

      {draft && (
        <form onSubmit={submit} className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 shadow-sm">
          <h2 className="font-semibold text-slate-800">{draft.id ? 'Sửa bộ dữ liệu' : 'Thêm bộ dữ liệu'}</h2>
          <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-sm">Tên bộ dữ liệu
              <input className="input mt-1" required maxLength={100} value={draft.name}
                onChange={event => updateField('name', event.target.value)} />
            </label>
            <label className="text-sm">Tài khoản Google Ads
              <select className="input mt-1" disabled={Boolean(draft.rules?.length)} value={draft.account_id} onChange={event => updateField('account_id', Number(event.target.value))}>
                {accounts.map(account => <option key={account.id} value={account.id}>{account.account_name}</option>)}
              </select>
            </label>
            <label className="text-sm">Cấp đối tượng
              <select className="input mt-1" disabled={Boolean(draft.rules?.length)} value={draft.scope} onChange={event => updateField('scope', event.target.value)}>
                {Object.entries(scopes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="text-sm">Khoảng ngày
              <select className="input mt-1" disabled={Boolean(draft.rules?.length)} value={draft.time_range} onChange={event => updateField('time_range', event.target.value)}>
                {Object.entries(ranges).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="text-sm">Chu kỳ đồng bộ
              <select className="input mt-1" value={draft.interval_minutes} onChange={event => updateField('interval_minutes', Number(event.target.value))}>
                {intervals.map(interval => <option key={interval} value={interval}>Mỗi {intervalLabel(interval)}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.enabled} disabled={Boolean(draft.originalEnabled && draft.rules?.length)}
                onChange={event => updateField('enabled', event.target.checked)} /> Bật lịch đồng bộ
            </label>
          </fieldset>
          {draft.rules?.length > 0 && <p className="text-sm text-amber-800">Có rule dùng bộ dữ liệu này. Hãy chỉnh rule trước khi đổi tài khoản, cấp, khoảng ngày hoặc tắt lịch.</p>}
          {formError && <p role="alert" className="text-sm text-red-700">{formError}</p>}
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={busy}>Lưu</button>
            <button type="button" className="btn btn-outline" disabled={busy} onClick={() => setDraft(null)}>Hủy</button>
          </div>
        </form>
      )}

      {datasets === null && !loadError && <p className="text-sm text-slate-500">Đang tải bộ dữ liệu…</p>}
      {datasets?.length === 0 && <p className="card p-5 text-sm text-slate-600">Chưa có bộ dữ liệu. {accounts.length ? 'Thêm bộ đầu tiên để kiểm tra dữ liệu Google Ads.' : 'Kết nối tài khoản Google Ads trước khi tạo bộ dữ liệu.'}</p>}
      {datasets?.some(dataset => dataset.enabled) && (
        <p className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          Theo lịch đã bật · {datasets.reduce((total, dataset) => total + (dataset.enabled ? 1440 / dataset.interval_minutes : 0), 0).toLocaleString('vi-VN')} lượt đọc số liệu dự kiến mỗi ngày.
        </p>
      )}
      {datasets?.map(dataset => (
        <section key={dataset.id} className="space-y-4 rounded-xl border border-indigo-100 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold text-indigo-950">{dataset.name}</h2>
              <p className="text-sm text-slate-500">{dataset.account_name} · {scopes[dataset.scope]} · {ranges[dataset.time_range]}</p>
            </div>
            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${dataset.enabled ? 'bg-teal-100 text-teal-900' : 'bg-slate-100 text-slate-600'}`}>
              {dataset.enabled ? `Mỗi ${intervalLabel(dataset.interval_minutes)}` : 'Đã tắt lịch'}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-3 rounded-lg bg-indigo-50/70 p-3 text-sm text-indigo-950 lg:grid-cols-4">
            <div><dt className="text-slate-500">Lần đọc gần nhất</dt><dd>{time(dataset.last_attempt_at)}</dd></div>
            <div><dt className="text-slate-500">Lần lưu thành công</dt><dd>{time(dataset.last_success_at)}</dd></div>
            <div><dt className="text-slate-500">Lượt đọc đã thử</dt><dd>{dataset.read_attempts}</dd></div>
            <div><dt className="text-slate-500">Dòng đã lưu</dt><dd>{dataset.item_count ?? '—'}</dd></div>
          </dl>
          {dataset.running_since && Date.now() - Date.parse(dataset.running_since) < 600000 &&
            <p role="status" className="text-sm text-blue-700">Đang lấy dữ liệu…</p>}
          {dataset.last_error && <p className="break-words text-sm text-red-700">{dataset.last_error}</p>}
          {dataset.rules.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-slate-700">{dataset.rules.length} rule dùng bộ dữ liệu · Khóa tắt và xóa</summary>
              <ul className="mt-2 list-disc pl-5 text-slate-600">
                {dataset.rules.map(rule => <li key={rule.id}>{rule.name} ({rule.is_active ? 'Đang bật' : 'Đang tắt'})</li>)}
              </ul>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => edit(dataset)}>Chỉnh sửa</button>
            <button className="btn btn-sm bg-indigo-700 text-white hover:bg-indigo-800" disabled={busy || Boolean(retryAt)}
              onClick={() => perform(async () => toast.success((await googleDatasetsApi.sync(dataset.id)).message))}>
              <RefreshCw size={14} /> Đồng bộ ngay
            </button>
            <button className="btn btn-outline btn-sm" disabled={busy || !dataset.last_success_at}
              onClick={() => perform(async () => {
                const { data } = await googleDatasetsApi.preview(dataset.id);
                setPreview({ id: dataset.id, ...data });
              })}>Xem dữ liệu</button>
            <button className="btn btn-outline btn-sm text-red-700" disabled={busy || dataset.rules.length > 0}
              onClick={() => {
                if (window.confirm(`Xóa bộ dữ liệu “${dataset.name}” và bản đã lưu?`)) {
                  perform(async () => {
                    toast.success((await googleDatasetsApi.delete(dataset.id)).message);
                    if (draft?.id === dataset.id) setDraft(null);
                  });
                }
              }}>Xóa</button>
          </div>
          {preview?.id === dataset.id && <DatasetPreview preview={preview} onClose={() => setPreview(null)} />}
        </section>
      ))}
    </div>
  );
}

function DatasetPreview({ preview, onClose }) {
  return (
    <div className="border-t border-slate-200 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">
          {preview.snapshot_range?.from === 'ALL_TIME' ? 'Toàn thời gian' :
            `${preview.snapshot_range?.from} → ${preview.snapshot_range?.to}`}
          {' · '}{time(preview.last_success_at)}{' · '}{preview.items.length}/{preview.item_count} dòng
        </p>
        <button className="btn btn-outline btn-sm" onClick={onClose}>Đóng</button>
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-indigo-50 text-indigo-950"><tr>{['Tên', 'ID', 'Trạng thái', 'Chi phí', 'Hiển thị', 'Lượt xem'].map(label =>
            <th className="p-2" key={label}>{label}</th>)}</tr></thead>
          <tbody>{preview.items.map(item => (
            <tr key={item.external_id} className="border-t border-slate-100">
              {[item.name, item.external_id, item.status, item.metrics?.spend, item.metrics?.impressions, item.metrics?.video_views]
                .map((value, i) => <td className="p-2" key={i}>{typeof value === 'number' ? value.toLocaleString('vi-VN') : value ?? '—'}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}
