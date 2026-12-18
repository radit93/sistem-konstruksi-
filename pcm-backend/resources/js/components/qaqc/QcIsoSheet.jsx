import React, { useEffect, useMemo, useState } from 'react';
import { api, notify } from '../../api';
import { localDate, formatDateId } from '../../dates';
import { SearchSelect, PcmSelect } from '../SearchSelect';
import { useJointMasters } from '../ConstructionChecklist';
import { DateField, JOINT_TYPES } from '../engineering/DrawingJointSheet';
import { useModalDismiss, backdropProps } from '../material/useModalDismiss';
import { QC_PAGE_SIZE, TablePagination } from './QcLayout';

/**
 * Lembar QC satu isometrik, satu tahap per menu:
 * - check (Initial Check): QC mengecek tiap joint milik Engineer:
 *   Welder Stamp, Welding Type, Welding Method, WPS, Date, Result (Setujui / Tolak).
 * - test (Post-Weld Test): Visual Date & Result, lalu RT / UT / PT / MT / PMI
 *   masing-masing Date & Result (satu joint bisa beberapa jenis sekaligus).
 * Inspector QC dipilih sekali di atas lembar (otomatis, tanpa kolom, bila master hanya berisi satu). Joint disimpan sekaligus lewat
 * PUT /drawings/{id}/qc-sheet (satu transaksi).
 */

const QC_JOINT_TYPES = [...JOINT_TYPES, ['BOLTED', 'Bolted (BOLTED)']];
const NDT_KINDS = ['RT', 'UT', 'PT', 'MT', 'PMI'];

const STAGE_ROWS = { check: ['pre', 'weld', 'post', 'repair', 'done'], test: ['post', 'repair', 'done'] };

const STAGE_CHIP = {
    pre: ['neutral', 'Menunggu cek'],
    weld: ['success', 'Disetujui · siap las'],
    post: ['primary', 'Perlu test'],
    repair: ['warning', 'Repair di Fabrication'],
    done: ['success', 'Lolos'],
};

const qcJointTitle = (row) => [row.spool_no, row.joint_no].filter(Boolean).join(' ');

function Choice({ value, onChange, options, disabled, ariaLabel }) {
    return (
        <div className="pcm-qc-choice" role="group" aria-label={ariaLabel}>
            {options.map(([key, label, tone]) => (
                <button
                    key={key}
                    type="button"
                    className={`pcm-qc-choice__item pcm-qc-choice__item--${tone}${value === key ? ' is-active' : ''}`}
                    aria-pressed={value === key}
                    disabled={disabled}
                    onClick={() => onChange(value === key ? '' : key)}
                >
                    {label}
                </button>
            ))}
        </div>
    );
}

const RESULT_CHOICES = [['PASS', 'OK', 'success'], ['FAIL', 'Reject', 'danger']];
const DECISION_CHOICES = [['APPROVED', 'Setujui', 'success'], ['REJECTED', 'Tolak', 'danger']];

function SavedResult({ entry }) {
    if (!entry) return <span className="pcm-cell-sub">-</span>;
    const ok = entry.result === 'PASS';
    return (
        <div>
            <span className={`pcm-chip pcm-chip--${ok ? 'success' : 'danger'}`}>{ok ? 'OK' : 'Reject'}</span>
            {entry.report_no && <div className="pcm-code pcm-cell-sub mt-1">{entry.report_no}</div>}
        </div>
    );
}

const SavedDate = ({ entry }) => <span className="pcm-code small">{entry ? formatDateId(entry.date) : '-'}</span>;

const initialDraft = (row) => ({
    pre: {
        decision: '',
        welder: row.welder || '',
        joint_type: row.joint_type || '',
        welding_process: row.welding_process || '',
        wps: row.wps || '',
        date: localDate(),
        note: '',
    },
    visual: { date: localDate(), result: '' },
    ndt: Object.fromEntries(NDT_KINDS.map((kind) => [kind, { date: localDate(), result: '' }])),
});

const draftPayload = (row, draft, inspector) => {
    const out = { joint_id: row.joint_id };
    const missing = [];
    const pre = draft.pre;
    const chosenInspector = inspector || row.fitup_inspector || '';
    if (pre?.decision) {
        const bolted = String(pre.joint_type || row.joint_type || '').toUpperCase() === 'BOLTED';
        out.pre = { ...pre, inspector: chosenInspector, note: pre.note || null };
        if (!chosenInspector) missing.push('Pilih Inspector QC di bagian atas.');
        if (!pre.date) missing.push('Isi Date.');
        if (pre.decision === 'APPROVED' && !bolted && !pre.welder) missing.push('Pilih Welder Stamp.');
        if (pre.decision === 'APPROVED' && !pre.joint_type) missing.push('Pilih Welding Type.');
        if (pre.decision === 'APPROVED' && !bolted && !pre.welding_process) missing.push('Pilih Welding Method.');
        if (pre.decision === 'REJECTED' && !String(pre.note || '').trim()) missing.push('Alasan penolakan wajib diisi.');
    }
    if (draft.visual?.result) {
        out.visual = { result: draft.visual.result, date: draft.visual.date, inspector: chosenInspector };
        if (!draft.visual.date) missing.push('Isi Visual Date.');
    }
    const ndt = NDT_KINDS
        .filter((kind) => draft.ndt?.[kind]?.result)
        .map((kind) => ({ kind, result: draft.ndt[kind].result, date: draft.ndt[kind].date, inspector: chosenInspector }));
    ndt.forEach((entry) => { if (!entry.date) missing.push(`Isi ${entry.kind} Date.`); });
    if (ndt.length) out.ndt = ndt;
    const rejects = ndt.filter((entry) => entry.result === 'FAIL').length + (out.visual?.result === 'FAIL' ? 1 : 0);
    if (rejects > 1) missing.push('Satu joint hanya boleh satu hasil Reject per simpan.');
    if ((out.visual || ndt.length) && !chosenInspector) missing.push('Pilih Inspector QC di bagian atas.');
    return { row: out.pre || out.visual || out.ndt ? out : null, missing: [...new Set(missing)] };
};

export function QcIsoSheet({ drawing, stage = 'check', canEdit, user = null, onClose, onSaved }) {
    const masters = useJointMasters();
    const isCheck = stage === 'check';
    const [rows, setRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [errors, setErrors] = useState({});
    const [page, setPage] = useState(1);
    const [drafts, setDrafts] = useState({});
    const [inspector, setInspector] = useState('');

    useModalDismiss(true, onClose);

    // Default inspector otomatis dari user login jika namanya terdaftar di master Inspector QC.
    useEffect(() => {
        if (inspector) return;
        const list = masters?.qc_inspector || [];
        if (list.length === 0) return;
        const userName = String(user?.name || '').trim().toLowerCase();
        const match = userName ? list.find((opt) => String(opt.value || opt).trim().toLowerCase() === userName) : null;
        if (match) setInspector(match.value ?? match);
        else if (list.length === 1) setInspector(list[0].value ?? list[0]);
    }, [masters, user, inspector]);

    const reset = (data) => {
        const list = data?.rows || [];
        setRows(list);
        setDrafts(Object.fromEntries(list.map((row) => [row.joint_id, initialDraft(row)])));
        setErrors({});
    };

    useEffect(() => {
        let alive = true;
        setLoading(true);
        setPage(1);
        api.get(`/drawings/${drawing.id}/qc-sheet`)
            .then((data) => { if (alive) reset(data); })
            .catch((err) => { if (alive) setError(err.message || 'Gagal memuat lembar QC.'); })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [drawing.id]);

    // Urutan dari server = urutan form isometrik Engineering (spool, lalu nomor joint);
    // baris tidak berpindah setelah disimpan, hanya chip statusnya yang berubah.
    const shown = useMemo(() => rows.filter((row) => STAGE_ROWS[stage].includes(row.stage)), [rows, stage]);

    const notWelded = useMemo(() => rows.filter((row) => ['pre', 'weld'].includes(row.stage)).length, [rows]);

    const totalPages = Math.max(1, Math.ceil(shown.length / QC_PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const pagedRows = useMemo(() => {
        const start = (safePage - 1) * QC_PAGE_SIZE;
        return shown.slice(start, start + QC_PAGE_SIZE);
    }, [shown, safePage]);

    const setDraft = (jointId) => (patch) => {
        setDrafts((prev) => ({ ...prev, [jointId]: { ...prev[jointId], ...patch } }));
    };

    const jumpToErroredPage = (errorMap) => {
        const firstIdx = shown.findIndex((r) => (errorMap[r.joint_id] || []).length > 0);
        if (firstIdx >= 0) setPage(Math.floor(firstIdx / QC_PAGE_SIZE) + 1);
    };

    const save = async () => {
        const payload = [];
        const local = {};
        rows.forEach((row) => {
            const draft = drafts[row.joint_id] || {};
            // Tiap lembar hanya mengirim isian tahapnya sendiri.
            const scoped = isCheck ? { pre: draft.pre } : { visual: draft.visual, ndt: draft.ndt };
            const { row: item, missing } = draftPayload(row, scoped, inspector);
            if (missing.length) local[row.joint_id] = missing;
            if (item) payload.push(item);
        });
        if (Object.keys(local).length) {
            setErrors(local);
            jumpToErroredPage(local);
            setError('Lengkapi isian yang ditandai merah.');
            return;
        }
        if (payload.length === 0) {
            setError(isCheck ? 'Belum ada joint yang dicek. Pilih Setujui atau Tolak pada joint.' : 'Belum ada hasil test yang diisi.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const data = await api.put(`/drawings/${drawing.id}/qc-sheet`, { rows: payload });
            reset(data);
            notify(`${payload.length} joint tersimpan`);
            onSaved?.(data?.rows || []);
        } catch (err) {
            const byJoint = {};
            Object.entries(err.errors || {}).forEach(([key, messages]) => {
                const match = key.match(/^rows\.(\d+)\./);
                const jointId = match ? payload[Number(match[1])]?.joint_id : null;
                if (jointId) byJoint[jointId] = [...(byJoint[jointId] || []), ...messages];
            });
            setErrors(byJoint);
            jumpToErroredPage(byJoint);
            setError(err.message || 'Gagal menyimpan lembar QC.');
        } finally {
            setSaving(false);
        }
    };

    const options = (key) => masters?.[key] || [];
    // Hanya satu Inspector QC di master: dipakai otomatis tanpa kolom pilihan.
    // Kolom tampil bila ada 2+ inspector (satu akun dipakai bergantian) atau master masih kosong.
    const showInspector = canEdit && masters !== null && options('qc_inspector').length !== 1;

    const jointCell = (row, extra = null) => {
        const rejected = row.stage === 'pre' && row.fitup_qc_status === 'REJECTED';
        const [tone, text] = rejected ? ['danger', 'Ditolak'] : (STAGE_CHIP[row.stage] || STAGE_CHIP.done);
        const rowErr = errors[row.joint_id] || [];
        return (
            <td className="pcm-qc-sticky">
                <div className="fw-bold pcm-code" style={{ color: 'var(--pcm-ink)' }}>{qcJointTitle(row)}</div>
                {extra}
                <span className={`pcm-chip pcm-chip--${tone} mt-1`}>{text}</span>
                {rejected && row.fitup_qc_note && <div className="pcm-cell-sub text-danger mt-1">{row.fitup_qc_note}</div>}
                {rowErr.map((m) => <div key={m} className="small text-danger mt-1">{m}</div>)}
            </td>
        );
    };

    const checkTable = () => (
        <table className="table align-middle pcm-table mb-0" style={{ minWidth: '1100px' }}>
            <thead>
                <tr>
                    <th scope="col" className="pcm-qc-sticky" style={{ width: '140px' }}><span className="pcm-th-title">Joint</span></th>
                    <th scope="col" style={{ width: '150px' }}><span className="pcm-th-title">Welder Stamp</span></th>
                    <th scope="col" style={{ width: '150px' }}><span className="pcm-th-title">Welding Type</span></th>
                    <th scope="col" style={{ width: '165px' }}><span className="pcm-th-title">Welding Method</span></th>
                    <th scope="col" style={{ width: '155px' }}><span className="pcm-th-title">WPS</span></th>
                    <th scope="col" style={{ width: '178px', minWidth: '178px' }}><span className="pcm-th-title">Date</span></th>
                    <th scope="col" style={{ width: '170px' }}><span className="pcm-th-title">Result</span></th>
                </tr>
            </thead>
            <tbody>
                {pagedRows.map((row) => {
                    // Joint yang sudah disetujui hanya dibaca; koreksi lewat Engineer / Fabrication.
                    const editable = canEdit && row.stage === 'pre';
                    const draft = drafts[row.joint_id] || {};
                    const pre = draft.pre || {};
                    const setPre = (patch) => setDraft(row.joint_id)({ pre: { ...pre, ...patch } });
                    const bolted = String((pre.joint_type ?? row.joint_type) || '').toUpperCase() === 'BOLTED';
                    const id = (f) => `qc-pre-${row.joint_id}-${f}`;
                    const rowErr = errors[row.joint_id] || [];
                    const readText = (value) => <span className="pcm-code small" style={{ color: 'var(--pcm-ink)' }}>{value || '-'}</span>;

                    return (
                        <tr key={row.joint_id} style={rowErr.length ? { backgroundColor: 'var(--pcm-danger-soft)' } : undefined}>
                            {jointCell(row)}
                            <td>
                                {editable ? (
                                    <SearchSelect inputId={id('welder')} value={pre.welder ?? ''} onChange={(val) => setPre({ welder: val || '' })} options={options('welder')} placeholder={bolted ? '-' : 'Welder Stamp'} ariaLabel="Welder Stamp" disabled={bolted} emptyText="Belum ada Welder" />
                                ) : readText(row.welder)}
                            </td>
                            <td>
                                {editable ? (
                                    <PcmSelect id={id('type')} ariaLabel="Welding Type" value={pre.joint_type ?? ''} onChange={(e) => setPre({ joint_type: e.target.value })}>
                                        <option value="">Welding Type</option>
                                        {QC_JOINT_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                                    </PcmSelect>
                                ) : readText(row.joint_type)}
                            </td>
                            <td>
                                {editable ? (
                                    <SearchSelect inputId={id('method')} value={pre.welding_process ?? ''} onChange={(val) => setPre({ welding_process: val || '' })} options={options('welding_process')} placeholder={bolted ? '-' : 'Welding Method'} ariaLabel="Welding Method" disabled={bolted} emptyText="Belum ada Method" />
                                ) : readText(row.welding_process)}
                            </td>
                            <td>
                                {editable ? (
                                    <SearchSelect inputId={id('wps')} value={pre.wps ?? ''} onChange={(val) => setPre({ wps: val || '' })} options={options('wps')} placeholder={bolted ? '-' : 'Pilih WPS'} ariaLabel="WPS" disabled={bolted} emptyText="Belum ada WPS" />
                                ) : readText(row.wps)}
                            </td>
                            <td>
                                {editable ? (
                                    <div className="pcm-qc-date"><DateField id={id('date')} label="Date" value={pre.date || ''} onChange={(val) => setPre({ date: val })} /></div>
                                ) : readText(row.stage === 'pre' && row.fitup_qc_status !== 'REJECTED' ? null : formatDateId(row.fitup_inspection_date || row.fit_date))}
                            </td>
                            <td>
                                {editable ? (
                                    <div>
                                        <Choice
                                            value={pre.decision || ''}
                                            onChange={(val) => setPre({ decision: val })}
                                            options={DECISION_CHOICES}
                                            ariaLabel="Result checking joint"
                                        />
                                        {pre.decision === 'REJECTED' && (
                                            <input
                                                type="text"
                                                className="form-control form-control-sm mt-1"
                                                value={pre.note || ''}
                                                onChange={(e) => setPre({ note: e.target.value })}
                                                placeholder="Alasan penolakan..."
                                                maxLength={255}
                                            />
                                        )}
                                    </div>
                                ) : row.stage === 'pre' ? (
                                    <span className="pcm-cell-sub">-</span>
                                ) : (
                                    <span className="pcm-chip pcm-chip--success">Disetujui</span>
                                )}
                            </td>
                        </tr>
                    );
                })}
            </tbody>
        </table>
    );

    const testTable = () => (
        <table className="table align-middle pcm-table pcm-qc-test-table mb-0" style={{ minWidth: `${170 + (NDT_KINDS.length + 1) * 310}px` }}>
            <thead>
                <tr>
                    <th scope="col" rowSpan={2} className="pcm-qc-sticky" style={{ width: '170px' }}><span className="pcm-th-title">Joint</span></th>
                    {['Visual', ...NDT_KINDS].map((label) => (
                        <th key={label} scope="colgroup" colSpan={2} className="text-center pcm-qc-group">
                            <span className="pcm-th-title">{label}</span>
                        </th>
                    ))}
                </tr>
                <tr>
                    {['Visual', ...NDT_KINDS].map((label) => (
                        <React.Fragment key={label}>
                            <th scope="col" style={{ width: '178px', minWidth: '178px' }}><span className="pcm-th-title">Date</span></th>
                            <th scope="col" style={{ width: '135px' }}><span className="pcm-th-title">Result</span></th>
                        </React.Fragment>
                    ))}
                </tr>
            </thead>
            <tbody>
                {pagedRows.map((row) => {
                    const bolted = String(row.joint_type || '').toUpperCase() === 'BOLTED';
                    const visualPassed = row.visual?.result === 'PASS' && ['VISUAL_OK', 'NDT_OK', 'TESTED'].includes(row.status);
                    // NDT tambahan (mis. PMI) tetap bisa diisi untuk joint lolos visual yang belum masuk uji tekan.
                    const editable = canEdit && (row.stage === 'post' || (row.stage === 'done' && ['VISUAL_OK', 'NDT_OK'].includes(row.status)));
                    const draft = drafts[row.joint_id] || {};
                    const visualDraft = draft.visual || {};
                    const ndtDraft = draft.ndt || {};
                    const showVisualInput = editable && !visualPassed;
                    const ndtOpen = editable && !bolted && (visualPassed || visualDraft.result === 'PASS');
                    const rowErr = errors[row.joint_id] || [];
                    const id = (f) => `qc-test-${row.joint_id}-${f}`;
                    const setNdt = (kind, patch) => setDraft(row.joint_id)({ ndt: { ...ndtDraft, [kind]: { ...ndtDraft[kind], ...patch } } });
                    const sub = (
                        <div className="pcm-cell-sub">
                            {[row.welder, row.joint_type].filter(Boolean).join(' · ') || '-'}
                            {!bolted ? (row.ndt_required ? ' · NDT wajib' : ' · NDT opsional') : ''}
                        </div>
                    );

                    return (
                        <tr key={row.joint_id} style={rowErr.length ? { backgroundColor: 'var(--pcm-danger-soft)' } : undefined}>
                            {jointCell(row, sub)}
                            <td>
                                {showVisualInput ? (
                                    <div className="pcm-qc-date"><DateField id={id('vt-date')} label="Visual Date" value={visualDraft.date || ''} onChange={(val) => setDraft(row.joint_id)({ visual: { ...visualDraft, date: val } })} /></div>
                                ) : <SavedDate entry={row.visual} />}
                            </td>
                            <td>
                                {showVisualInput ? (
                                    <Choice
                                        value={visualDraft.result || ''}
                                        onChange={(val) => setDraft(row.joint_id)(val === 'PASS'
                                            ? { visual: { ...visualDraft, result: val } }
                                            : { visual: { ...visualDraft, result: val }, ndt: initialDraft(row).ndt })}
                                        options={RESULT_CHOICES}
                                        ariaLabel="Visual Result"
                                    />
                                ) : <SavedResult entry={row.visual} />}
                            </td>
                            {NDT_KINDS.map((kind) => {
                                const saved = row.ndt_tests?.[kind] || null;
                                const input = ndtOpen && saved?.result !== 'PASS';
                                const entry = ndtDraft[kind] || {};
                                if (bolted) {
                                    return (
                                        <React.Fragment key={kind}>
                                            <td><span className="pcm-cell-sub">-</span></td>
                                            <td><span className="pcm-cell-sub">Tanpa NDT</span></td>
                                        </React.Fragment>
                                    );
                                }
                                return (
                                    <React.Fragment key={kind}>
                                        <td>
                                            {input ? (
                                                <div className="pcm-qc-date"><DateField id={id(`${kind}-date`)} label={`${kind} Date`} value={entry.date || ''} onChange={(val) => setNdt(kind, { date: val })} /></div>
                                            ) : <SavedDate entry={saved} />}
                                        </td>
                                        <td>
                                            {input ? (
                                                <Choice value={entry.result || ''} onChange={(val) => setNdt(kind, { result: val })} options={RESULT_CHOICES} ariaLabel={`${kind} Result`} />
                                            ) : saved ? <SavedResult entry={saved} /> : (
                                                <span className="pcm-cell-sub">{editable && !ndtOpen && kind === NDT_KINDS[0] ? 'Isi setelah Visual OK' : '-'}</span>
                                            )}
                                        </td>
                                    </React.Fragment>
                                );
                            })}
                        </tr>
                    );
                })}
            </tbody>
        </table>
    );

    const title = isCheck ? 'Initial Check' : 'Post-Weld Test';
    const emptyText = isCheck
        ? ['Belum ada joint', 'Tambahkan joint di form isometrik Engineering terlebih dahulu.']
        : ['Belum ada joint yang selesai dilas', `${notWelded} joint masih menunggu Initial Check atau dilas Fabrication.`];

    return (
        <div className="modal show d-block pcm-modal" tabIndex="-1" role="dialog" aria-modal="true" aria-labelledby="pcm-qc-sheet-title" {...backdropProps(onClose)}>
            <div className="modal-dialog modal-dialog-centered modal-xl modal-dialog-scrollable" style={{ maxWidth: isCheck ? '1180px' : '1400px', width: '96vw' }}>
                <div className="modal-content">
                    <div className="modal-header py-3 px-4 flex-wrap gap-2">
                        <div style={{ minWidth: 0 }}>
                            <h2 className="h4 fw-bold mb-0" style={{ color: 'var(--pcm-ink)' }} id="pcm-qc-sheet-title">{title}</h2>
                            <div className="pcm-cell-sub pcm-code text-truncate">{[drawing.drawing_no, drawing.sheet, drawing.line_no].filter(Boolean).join(' · ')}</div>
                        </div>
                        <button type="button" className="btn-close" aria-label="Tutup" onClick={onClose} />
                    </div>

                    <div className="modal-body px-4 pt-3">
                        {showInspector && (
                            <div className="mb-3" style={{ maxWidth: '340px' }}>
                                <label className="pcm-form-label mb-1" htmlFor="qc-sheet-inspector">Inspector QC</label>
                                <SearchSelect
                                    inputId="qc-sheet-inspector"
                                    value={inspector}
                                    onChange={(val) => setInspector(val || '')}
                                    options={options('qc_inspector')}
                                    placeholder="Pilih Inspector QC"
                                    ariaLabel="Inspector QC"
                                    emptyText="Belum ada di Master Parameter > Inspector QC"
                                />
                            </div>
                        )}
                        {error && <div className="alert alert-danger py-2 small mb-3">{error}</div>}
                        {loading ? (
                            <div className="d-flex flex-column align-items-center justify-content-center text-muted py-5 gap-2" role="status" aria-live="polite">
                                <span className="spinner-border text-primary" style={{ width: '2rem', height: '2rem', borderWidth: '.2em' }} aria-hidden="true" />
                                <span className="small">Memuat joint…</span>
                            </div>
                        ) : (
                            <>
                                {shown.length === 0 ? (
                                    <div className="pcm-state border-0 bg-transparent py-5">
                                        <p className="pcm-state__title">{emptyText[0]}</p>
                                        <p className="pcm-state__text">{emptyText[1]}</p>
                                    </div>
                                ) : (
                                    <div className="pcm-card">
                                        <div className="table-responsive">
                                            {isCheck ? checkTable() : testTable()}
                                        </div>
                                        <TablePagination page={safePage} totalItems={shown.length} unit="joint" onPageChange={setPage} />
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    <div className="modal-footer d-flex justify-content-end gap-2">
                        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose}>Tutup</button>
                        {canEdit && (
                            <button type="button" className="btn btn-primary btn-sm fw-bold px-3 d-inline-flex align-items-center gap-2" onClick={save} disabled={saving || loading} aria-busy={saving}>
                                {saving && <span className="spinner-border spinner-border-sm" aria-hidden="true" />}
                                {saving ? 'Menyimpan…' : isCheck ? 'Simpan Joint' : 'Simpan Test'}
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
