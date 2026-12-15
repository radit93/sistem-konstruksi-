import React, { useEffect, useMemo, useState } from 'react';
import { api, notify } from '../../api';
import { localDate, formatDateId } from '../../dates';
import { SearchSelect, PcmSelect } from '../SearchSelect';
import { useJointMasters } from '../ConstructionChecklist';
import { Field, DateField, JOINT_TYPES } from '../engineering/DrawingJointSheet';
import { useModalDismiss, backdropProps } from '../material/useModalDismiss';

/**
 * Lembar QC satu isometrik, bentuknya sama dengan form Edit Isometrik:
 * kartu per joint, dua tab.
 * - Sebelum Las: QC menentukan Welder Stamp, Welding Type, Welding Method, lalu Setujui / Tolak.
 * - Sesudah Las: Visual (tanggal + hasil), lalu NDT RT/MT/PT/UT/PMI (tanggal + hasil).
 * Disimpan sekaligus lewat PUT /drawings/{id}/qc-sheet (satu transaksi).
 */

const QC_JOINT_TYPES = [...JOINT_TYPES, ['BOLTED', 'Bolted (BOLTED)']];
const NDT_KINDS = ['RT', 'MT', 'PT', 'UT', 'PMI'];

/** Tahap mana yang tampil di tab mana. */
const TAB_STAGES = { pre: ['pre', 'weld'], post: ['post', 'repair', 'done'] };

const STAGE_CHIP = {
    pre: ['warning', 'Menunggu QC'],
    weld: ['success', 'Disetujui · menunggu las'],
    post: ['primary', 'Perlu diperiksa'],
    repair: ['warning', 'Repair di Fabrication'],
    done: ['success', 'Selesai'],
};

export const qcJointTitle = (row) => [row.spool_no, row.joint_no].filter(Boolean).join(' ');

const materialText = (m) => [m?.item, m?.spec, m?.size, m?.sch && `Sch ${String(m.sch).replace(/^sch\s*/i, '')}`, m?.class]
    .filter(Boolean).join(' · ');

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

function ResultSaved({ label, entry }) {
    const ok = entry.result === 'PASS';
    return (
        <Field label={label}>
            <div className="d-flex flex-wrap align-items-center gap-2 small">
                <span className={`pcm-chip pcm-chip--${ok ? 'success' : 'danger'}`}>{entry.kind && entry.kind !== 'VISUAL' ? `${entry.kind} · ` : ''}{ok ? 'OK' : 'Reject'}</span>
                <span>{formatDateId(entry.date)}</span>
                <span className="text-muted">{entry.inspector || '-'}</span>
                <span className="pcm-code text-muted text-truncate">{entry.report_no}</span>
            </div>
        </Field>
    );
}

function ResultInput({ id, label, draft, onChange, inspectorOptions, kind, disabled }) {
    return (
        <div className="pcm-qc-result border rounded p-2 mb-2">
            <div className="fw-bold small mb-2">{label}</div>
            {kind && (
                <Field label="Jenis">
                    <Choice value={draft.kind || ''} onChange={(value) => onChange({ kind: value })} options={NDT_KINDS.map((k) => [k, k, 'primary'])} disabled={disabled} ariaLabel={`Jenis ${label}`} />
                </Field>
            )}
            <Field label="Tanggal" htmlFor={`${id}-date`}>
                <DateField id={`${id}-date`} label={`Tanggal ${label}`} value={draft.date || ''} onChange={(value) => onChange({ date: value })} disabled={disabled} />
            </Field>
            <Field label="Inspector" htmlFor={`${id}-inspector`}>
                <SearchSelect inputId={`${id}-inspector`} value={draft.inspector || ''} onChange={(value) => onChange({ inspector: value || '' })} options={inspectorOptions} placeholder="Pilih Inspector" ariaLabel={`Inspector ${label}`} disabled={disabled} emptyText="Belum ada di Master Parameter > Inspector QC" />
            </Field>
            <Field label="Hasil">
                <Choice value={draft.result || ''} onChange={(value) => onChange({ result: value })} options={RESULT_CHOICES} disabled={disabled} ariaLabel={`Hasil ${label}`} />
            </Field>
        </div>
    );
}

function QcJointCard({ row, tab, draft, setDraft, open, toggle, masters, errors, canEdit }) {
    const [tone, text] = row.stage === 'pre' && row.fitup_qc_status === 'REJECTED'
        ? ['danger', 'Ditolak']
        : (STAGE_CHIP[row.stage] || STAGE_CHIP.done);
    const id = (field) => `qc-${row.joint_id}-${field}`;
    const editable = canEdit && (tab === 'pre' ? ['pre', 'weld'].includes(row.stage) : row.stage === 'post');
    const bolted = String((draft.pre?.joint_type ?? row.joint_type) || '').toUpperCase() === 'BOLTED';
    const pre = draft.pre || {};
    const setPre = (patch) => setDraft({ pre: { ...pre, ...patch } });
    const options = (key) => masters?.[key] || [];
    const visualPassed = row.visual?.result === 'PASS' && ['VISUAL_OK', 'NDT_OK', 'TESTED'].includes(row.status);
    const showNdt = !bolted && (visualPassed || draft.visual?.result === 'PASS');

    return (
        <div className={`border rounded bg-white pcm-qc-card pcm-qc-card--${tone}`} style={errors.length ? { borderColor: 'var(--pcm-danger)' } : undefined}>
            <button
                type="button"
                className={`btn btn-link w-100 text-start text-decoration-none d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2${open ? ' border-bottom' : ''}`}
                aria-expanded={open}
                onClick={toggle}
            >
                <span className="d-flex flex-column flex-sm-row align-items-sm-center gap-sm-2" style={{ minWidth: 0 }}>
                    <span className="fw-bold text-dark text-nowrap pcm-code">{qcJointTitle(row)}</span>
                    {!open && <span className="pcm-cell-sub text-truncate">{[row.material_a?.item, row.material_b?.item].filter(Boolean).join(' → ')}{row.welder ? ` · ${row.welder}` : ''}</span>}
                </span>
                <span className={`pcm-chip pcm-chip--${tone}`}>{text}</span>
            </button>

            {open && (
                <div className="p-3">
                    {errors.length > 0 && <div className="alert alert-danger py-2 small mb-3">{errors.map((m) => <div key={m}>{m}</div>)}</div>}
                    <div className="pcm-qc-material small mb-3">
                        <div><span className="pcm-qc-material__tag">A</span>{materialText(row.material_a) || '-'}</div>
                        <div><span className="pcm-qc-material__tag">B</span>{materialText(row.material_b) || '-'}</div>
                    </div>

                    {tab === 'pre' && (
                        <>
                            {row.fitup_qc_status === 'REJECTED' && row.stage === 'pre' && (
                                <div className="alert alert-warning py-2 small mb-2">Ditolak sebelumnya{row.fitup_qc_note ? `: ${row.fitup_qc_note}` : ''}</div>
                            )}
                            <div className="row gx-md-4 gy-0">
                                <div className="col-12 col-md-6">
                                    <Field label="Welder Stamp" htmlFor={id('welder')}>
                                        <SearchSelect inputId={id('welder')} value={pre.welder ?? ''} onChange={(value) => setPre({ welder: value || '' })} options={options('welder')} placeholder={bolted ? 'Tidak perlu (bolted)' : 'Pilih Welder'} ariaLabel="Welder Stamp" disabled={!editable || bolted} emptyText="Belum ada di Master Parameter > Welder" />
                                    </Field>
                                    <Field label="Welding Type" htmlFor={id('type')}>
                                        <PcmSelect id={id('type')} ariaLabel="Welding Type" value={pre.joint_type ?? ''} onChange={(e) => setPre({ joint_type: e.target.value })} disabled={!editable}>
                                            <option value="">Pilih Type</option>
                                            {QC_JOINT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                        </PcmSelect>
                                    </Field>
                                    <Field label="Method" htmlFor={id('method')}>
                                        <SearchSelect inputId={id('method')} value={pre.welding_process ?? ''} onChange={(value) => setPre({ welding_process: value || '' })} options={options('welding_process')} placeholder={bolted ? 'Tidak perlu (bolted)' : 'Pilih Method'} ariaLabel="Welding Method" disabled={!editable || bolted} emptyText="Belum ada di Master Parameter > Proses Las" />
                                    </Field>
                                </div>
                                <div className="col-12 col-md-6">
                                    <Field label="Inspector" htmlFor={id('inspector')}>
                                        <SearchSelect inputId={id('inspector')} value={pre.inspector ?? ''} onChange={(value) => setPre({ inspector: value || '' })} options={options('qc_inspector')} placeholder="Pilih Inspector" ariaLabel="Inspector" disabled={!editable} emptyText="Belum ada di Master Parameter > Inspector QC" />
                                    </Field>
                                    <Field label="Tanggal" htmlFor={id('date')}>
                                        <DateField id={id('date')} label="Tanggal periksa" value={pre.date || ''} onChange={(value) => setPre({ date: value })} disabled={!editable} />
                                    </Field>
                                    <Field label="Hasil">
                                        <Choice
                                            value={pre.decision || ''}
                                            onChange={(value) => setPre({ decision: value })}
                                            options={row.stage === 'weld' ? [['APPROVED', 'Setujui', 'success']] : [['APPROVED', 'Setujui', 'success'], ['REJECTED', 'Tolak', 'danger']]}
                                            disabled={!editable}
                                            ariaLabel="Keputusan sebelum las"
                                        />
                                    </Field>
                                    {pre.decision === 'REJECTED' && (
                                        <Field label="Alasan" htmlFor={id('note')}>
                                            <input id={id('note')} className="form-control form-control-sm" value={pre.note || ''} onChange={(e) => setPre({ note: e.target.value })} placeholder="Contoh: root gap terlalu lebar" maxLength={255} />
                                        </Field>
                                    )}
                                </div>
                            </div>
                        </>
                    )}

                    {tab === 'post' && (
                        <>
                            <div className="d-flex flex-wrap gap-2 small mb-3">
                                <span className="pcm-chip pcm-chip--neutral">Welder {row.welder || '-'}</span>
                                {row.welding_process && <span className="pcm-chip pcm-chip--neutral">{row.welding_process}</span>}
                                {row.joint_type && <span className="pcm-chip pcm-chip--neutral">{row.joint_type}</span>}
                                <span className="pcm-chip pcm-chip--neutral">Dilas {formatDateId(row.weld_date) || '-'}</span>
                                {!bolted && <span className={`pcm-chip pcm-chip--${row.ndt_required ? 'primary' : 'neutral'}`}>NDT {row.ndt_required ? 'wajib (sampel)' : 'opsional'}</span>}
                            </div>
                            {row.stage === 'repair' && (
                                <div className="alert alert-warning py-2 small mb-2">Joint sedang repair{row.repair_no ? ` (${row.repair_no})` : ''}. Visual terbuka lagi setelah Fabrication mengelas ulang.</div>
                            )}
                            {visualPassed || (row.visual && !editable)
                                ? (row.visual && <ResultSaved label="Visual" entry={row.visual} />)
                                : editable && <ResultInput id={id('vt')} label="Visual" draft={draft.visual || {}} onChange={(patch) => setDraft({ visual: { ...(draft.visual || {}), ...patch } })} inspectorOptions={options('qc_inspector')} />}
                            {showNdt && (row.status === 'NDT_OK' || row.status === 'TESTED' || !editable
                                ? (row.ndt && <ResultSaved label="NDT" entry={row.ndt} />)
                                : <ResultInput id={id('ndt')} label="NDT" kind draft={draft.ndt || {}} onChange={(patch) => setDraft({ ndt: { ...(draft.ndt || {}), ...patch } })} inspectorOptions={options('qc_inspector')} />)}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

/** Draf awal per joint: nilai tersimpan atau default yang wajar. */
const initialDraft = (row, inspector) => ({
    pre: {
        decision: '',
        welder: row.welder || '',
        joint_type: row.joint_type || '',
        welding_process: row.welding_process || '',
        inspector: row.fitup_inspector || inspector,
        date: localDate(),
        note: '',
    },
    visual: { date: localDate(), inspector, result: '' },
    ndt: { kind: '', date: localDate(), inspector, result: '' },
});

/** Ubah draf jadi baris payload; null = tidak ada yang diisi. Pesan = isian wajib yang kosong. */
const draftPayload = (row, draft) => {
    const out = { joint_id: row.joint_id };
    const missing = [];
    const pre = draft.pre;
    if (pre?.decision) {
        const bolted = String(pre.joint_type || row.joint_type || '').toUpperCase() === 'BOLTED';
        out.pre = { ...pre, note: pre.note || null };
        if (!pre.inspector) missing.push('Pilih Inspector.');
        if (!pre.date) missing.push('Isi tanggal periksa.');
        if (pre.decision === 'APPROVED' && !bolted && !pre.welder) missing.push('Pilih Welder Stamp.');
        if (pre.decision === 'APPROVED' && !bolted && !pre.welding_process) missing.push('Pilih Method.');
        if (pre.decision === 'APPROVED' && !pre.joint_type) missing.push('Pilih Welding Type.');
        if (pre.decision === 'REJECTED' && !String(pre.note || '').trim()) missing.push('Alasan penolakan wajib diisi.');
    }
    [['visual', 'Visual'], ['ndt', 'NDT']].forEach(([key, label]) => {
        const entry = draft[key];
        if (!entry?.result) return;
        out[key] = key === 'ndt' ? entry : { result: entry.result, date: entry.date, inspector: entry.inspector };
        if (key === 'ndt' && !entry.kind) missing.push('Pilih jenis NDT.');
        if (!entry.date) missing.push(`Isi tanggal ${label}.`);
        if (!entry.inspector) missing.push(`Pilih Inspector ${label}.`);
    });
    return { row: out.pre || out.visual || out.ndt ? out : null, missing };
};

export function QcIsoSheet({ drawing, initialTab = 'pre', canEdit, onClose, onSaved }) {
    const masters = useJointMasters();
    const [rows, setRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [errors, setErrors] = useState({});
    const [tab, setTab] = useState(initialTab);
    const [drafts, setDrafts] = useState({});
    const [openIds, setOpenIds] = useState({});
    const [lastInspector, setLastInspector] = useState('');

    useModalDismiss(true, onClose);

    const reset = (data) => {
        const list = data?.rows || [];
        setRows(list);
        setDrafts(Object.fromEntries(list.map((row) => [row.joint_id, initialDraft(row, lastInspector)])));
        // Yang perlu dikerjakan langsung terbuka; yang selesai tertutup.
        setOpenIds(Object.fromEntries(list.map((row) => [row.joint_id, ['pre', 'post'].includes(row.stage)])));
        setErrors({});
    };

    useEffect(() => {
        let alive = true;
        setLoading(true);
        api.get(`/drawings/${drawing.id}/qc-sheet`)
            .then((data) => { if (alive) reset(data); })
            .catch((err) => { if (alive) setError(err.message || 'Gagal memuat lembar QC.'); })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [drawing.id]); // eslint-disable-line react-hooks/exhaustive-deps

    const counts = useMemo(() => ({
        pre: rows.filter((row) => row.stage === 'pre').length,
        post: rows.filter((row) => row.stage === 'post').length,
    }), [rows]);
    const shown = useMemo(() => {
        const order = TAB_STAGES[tab];
        return rows
            .filter((row) => order.includes(row.stage))
            .sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage));
    }, [rows, tab]);

    const setDraft = (jointId) => (patch) => {
        setDrafts((prev) => ({ ...prev, [jointId]: { ...prev[jointId], ...patch } }));
        const inspector = patch.pre?.inspector || patch.visual?.inspector || patch.ndt?.inspector;
        if (inspector) setLastInspector(inspector);
    };

    const save = async () => {
        const payload = [];
        const local = {};
        rows.forEach((row) => {
            const { row: item, missing } = draftPayload(row, drafts[row.joint_id] || {});
            if (missing.length) local[row.joint_id] = missing;
            if (item) payload.push(item);
        });
        if (Object.keys(local).length) {
            setErrors(local);
            setOpenIds((prev) => ({ ...prev, ...Object.fromEntries(Object.keys(local).map((key) => [key, true])) }));
            setError('Lengkapi isian yang ditandai merah.');
            return;
        }
        if (payload.length === 0) {
            setError('Belum ada yang diisi. Pilih hasil pada joint yang diperiksa.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const data = await api.put(`/drawings/${drawing.id}/qc-sheet`, { rows: payload });
            reset(data);
            notify(`${payload.length} joint tersimpan`);
            onSaved?.();
        } catch (err) {
            const byJoint = {};
            Object.entries(err.errors || {}).forEach(([key, messages]) => {
                const match = key.match(/^rows\.(\d+)\./);
                const jointId = match ? payload[Number(match[1])]?.joint_id : null;
                if (jointId) byJoint[jointId] = [...(byJoint[jointId] || []), ...messages];
            });
            setErrors(byJoint);
            setOpenIds((prev) => ({ ...prev, ...Object.fromEntries(Object.keys(byJoint).map((key) => [key, true])) }));
            setError(err.message || 'Gagal menyimpan lembar QC.');
        } finally {
            setSaving(false);
        }
    };

    const tabButton = (key, label) => (
        <button
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`pcm-qc-tab${tab === key ? ' is-active' : ''}`}
            onClick={() => setTab(key)}
        >
            {label}
            <span className="pcm-qc-tab__count">{counts[key]}</span>
        </button>
    );

    return (
        <div className="modal show d-block pcm-modal" tabIndex="-1" aria-modal="true" aria-labelledby="pcm-qc-sheet-title" {...backdropProps(onClose)}>
            <div className="modal-dialog modal-dialog-centered modal-xl modal-dialog-scrollable" style={{ maxWidth: '1140px', width: '92vw' }}>
                <div className="modal-content border-0">
                    <div className="modal-header py-3 px-4 flex-wrap gap-2">
                        <div style={{ minWidth: 0 }}>
                            <h2 className="h4 fw-bold text-dark mb-0" id="pcm-qc-sheet-title">QC Isometrik</h2>
                            <div className="pcm-cell-sub pcm-code text-truncate">{[drawing.drawing_no, drawing.sheet, drawing.line_no].filter(Boolean).join(' · ')}</div>
                        </div>
                        <button type="button" className="btn-close" aria-label="Tutup" onClick={onClose} />
                    </div>
                    <div className="px-4 pt-3">
                        <div className="pcm-qc-tabs" role="tablist" aria-label="Tahap QC">
                            {tabButton('pre', 'Sebelum Las')}
                            {tabButton('post', 'Sesudah Las')}
                        </div>
                    </div>
                    <div className="modal-body px-4 pt-3">
                        {error && <div className="alert alert-danger py-2 small">{error}</div>}
                        {loading ? (
                            <div className="text-center text-muted py-5">Memuat joint…</div>
                        ) : shown.length === 0 ? (
                            <div className="text-center text-muted py-5">
                                {tab === 'pre' ? 'Tidak ada joint yang menunggu pemeriksaan sebelum las.' : 'Belum ada joint yang selesai dilas.'}
                            </div>
                        ) : (
                            <div className="d-flex flex-column gap-2">
                                {shown.map((row) => (
                                    <QcJointCard
                                        key={row.joint_id}
                                        row={row}
                                        tab={tab}
                                        draft={drafts[row.joint_id] || {}}
                                        setDraft={setDraft(row.joint_id)}
                                        open={Boolean(openIds[row.joint_id])}
                                        toggle={() => setOpenIds((prev) => ({ ...prev, [row.joint_id]: !prev[row.joint_id] }))}
                                        masters={masters}
                                        errors={errors[row.joint_id] || []}
                                        canEdit={canEdit}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="modal-footer d-flex justify-content-end gap-2">
                        <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Tutup</button>
                        {canEdit && (
                            <button type="button" className="btn btn-primary fw-bold px-4" onClick={save} disabled={saving || loading}>
                                {saving ? 'Menyimpan…' : 'Simpan Semua'}
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
