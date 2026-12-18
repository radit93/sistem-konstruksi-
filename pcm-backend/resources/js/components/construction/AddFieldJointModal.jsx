import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { PcmSelect } from '../SearchSelect';
import { JointModal } from './jointUi';
import { ERECTION_TYPES } from './fabricationModel';
import { drawingLabel, jointDrawingResolver } from '../drawingRef';

const JOINT_TYPE_OPTIONS = [
    ['BW', 'Butt Weld (BW)'],
    ['SW', 'Socket Weld (SW)'],
    ['FW', 'Fillet Weld (FW)'],
    ['THD', 'Threaded (THD)'],
];

/** Label baris BOM di dropdown material: spool, item, komponen, ukuran, spec. */
const bomOptionLabel = (row) => [
    row.spool_no,
    row.item_no ? `Item ${row.item_no}` : null,
    [row.component_type, row.size, row.rating_sch].filter(Boolean).join(' '),
    row.material_spec,
].filter(Boolean).join(' · ');

/** Material isometrik dari BOM Engineering, dibaca ulang setiap kali drawing berganti. */
function useDrawingBom(drawingId) {
    const [state, setState] = useState({ rows: [], loading: false, error: '' });

    useEffect(() => {
        if (!drawingId) {
            setState({ rows: [], loading: false, error: '' });
            return undefined;
        }
        let alive = true;
        setState({ rows: [], loading: true, error: '' });
        api.get(`/bill-of-materials?drawing_id=${encodeURIComponent(drawingId)}`)
            .then((data) => {
                if (!alive) return;
                const rows = (Array.isArray(data) ? data : [])
                    .filter((row) => String(row.drawing_id) === String(drawingId))
                    .sort((a, b) => String(a.spool_no || '').localeCompare(String(b.spool_no || ''), undefined, { numeric: true })
                        || String(a.item_no || '').localeCompare(String(b.item_no || ''), undefined, { numeric: true }));
                setState({ rows, loading: false, error: '' });
            })
            .catch((err) => {
                if (alive) setState({ rows: [], loading: false, error: err.message || 'BOM gagal dimuat.' });
            });
        return () => {
            alive = false;
        };
    }, [drawingId]);

    return state;
}

/**
 * Tambah joint lapangan (Fill Weld, Assembly, Bolted). Material wajib dari BOM
 * isometrik; joint baru berstatus PLANNED dan menunggu Initial Check QA/QC.
 */
export function AddFieldJointModal({ workTypes, drawings, projectJoints, projectId, initialDrawingId = '', onClose, onSaved }) {
    const workTypeOptions = ERECTION_TYPES.filter((type) => workTypes.includes(type.value));
    const [form, setForm] = useState(() => {
        const drawing = drawings.find((item) => String(item.id) === String(initialDrawingId));
        return {
            drawing_id: drawing ? String(drawing.id) : '',
            line_no: drawing?.line_no || '',
            spool_no: '',
            seq: '',
            bom_a_id: '',
            bom_b_id: '',
            erection_type: workTypeOptions[0]?.value || 'ASSEMBLY',
            joint_type: 'BW',
        };
    });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const drawing = drawings.find((item) => String(item.id) === String(form.drawing_id)) || null;
    const drawingOf = useMemo(() => jointDrawingResolver(drawings), [drawings]);
    const bom = useDrawingBom(drawing?.id || '');
    const bomSpools = useMemo(() => [...new Set(bom.rows.map((row) => row.spool_no).filter(Boolean))], [bom.rows]);
    const bomById = (id) => bom.rows.find((row) => String(row.id) === String(id)) || null;
    const materialA = bomById(form.bom_a_id);
    const materialB = bomById(form.bom_b_id);
    const bomEmpty = Boolean(drawing) && !bom.loading && !bom.error && bom.rows.length === 0;
    const bolted = form.erection_type === 'BOLTED';

    /** Nomor joint berlanjut satu drawing (tidak mulai lagi per spool), sama dengan form Engineering. */
    const nextSeq = (drawingId) => {
        const used = projectJoints.filter((joint) => String(drawingOf(joint)?.id || '') === String(drawingId)).map((joint) => Number(joint.seq) || 0);
        return String((used.length ? Math.max(...used) : 0) + 1);
    };

    const submit = async (event) => {
        event.preventDefault();
        if (!drawing) {
            setError('Pilih ISO Drawing.');
            return;
        }
        if (!form.bom_a_id || !form.bom_b_id) {
            setError('Pilih Material A dan Material B dari BOM.');
            return;
        }
        setError('');
        setSaving(true);
        try {
            await api.post('/joints', {
                ...form,
                drawing_id: Number(drawing.id),
                drawing_no: drawing.drawing_no,
                status: 'PLANNED',
                project_id: projectId,
                seq: form.seq === '' ? null : Number(form.seq),
                bom_a_id: Number(form.bom_a_id),
                bom_b_id: Number(form.bom_b_id),
                joint_type: bolted ? 'BOLTED' : form.joint_type,
            });
            onSaved(drawing.drawing_no);
        } catch (err) {
            setError(err.message || 'Gagal menambah joint.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <JointModal
            title={`Tambah Joint ${workTypeOptions.length === 1 ? workTypeOptions[0].label : 'Field Erection'}`}
            subtitle="Joint baru menunggu Initial Check QA/QC sebelum dikerjakan."
            error={error}
            onClose={onClose}
            onSubmit={submit}
            submitting={saving}
            submitLabel="Simpan Joint"
            submitDisabled={!drawing || bom.loading || bom.rows.length === 0 || !form.bom_a_id || !form.bom_b_id}
        >
            <div className="row g-3">
                <div className="col-12 col-md-6">
                    <label className="form-label small fw-semibold" htmlFor="add-joint-iso">ISO Drawing *</label>
                    <PcmSelect
                        id="add-joint-iso"
                        value={form.drawing_id}
                        onChange={(event) => {
                            const next = drawings.find((item) => String(item.id) === String(event.target.value));
                            setForm({ ...form, drawing_id: event.target.value, line_no: next?.line_no || '', spool_no: '', seq: '', bom_a_id: '', bom_b_id: '' });
                        }}
                        ariaLabel="ISO Drawing"
                    >
                        <option value="">Pilih ISO Drawing</option>
                        {drawings.map((item) => <option key={item.id} value={String(item.id)}>{drawingLabel(item)}{item.line_no ? ` · ${item.line_no}` : ''}</option>)}
                    </PcmSelect>
                </div>
                <div className="col-12 col-md-6">
                    <label className="form-label small fw-semibold" htmlFor="add-joint-line">Line No</label>
                    <input id="add-joint-line" type="text" className="form-control pcm-code bg-light" value={form.line_no} placeholder="Terisi dari ISO Drawing" readOnly />
                </div>
                <div className="col-6">
                    <label className="form-label small fw-semibold" htmlFor="add-joint-work">Work Type *</label>
                    <PcmSelect id="add-joint-work" value={form.erection_type} onChange={(event) => setForm({ ...form, erection_type: event.target.value })} ariaLabel="Work Type" searchable={false} clearable={false} disabled={workTypeOptions.length <= 1}>
                        {workTypeOptions.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                    </PcmSelect>
                </div>
                <div className="col-6">
                    <label className="form-label small fw-semibold" htmlFor="add-joint-type">Joint Type *</label>
                    {bolted ? (
                        <input id="add-joint-type" type="text" className="form-control bg-light" value="Bolted Connection" readOnly />
                    ) : (
                        <PcmSelect id="add-joint-type" value={form.joint_type} onChange={(event) => setForm({ ...form, joint_type: event.target.value })} ariaLabel="Joint Type" searchable={false} clearable={false}>
                            {JOINT_TYPE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </PcmSelect>
                    )}
                </div>
                <div className="col-12">
                    <div className="pcm-form-section">
                        <span className="pcm-form-section__title">MATERIAL (BOM)</span>
                        {!drawing && <p className="pcm-cell-sub mb-0">Pilih ISO Drawing untuk menampilkan BOM.</p>}
                        {drawing && bom.loading && (
                            <p className="pcm-cell-sub mb-0 d-flex align-items-center gap-2">
                                <span className="spinner-border spinner-border-sm" aria-hidden="true" />Memuat BOM {drawing.drawing_no}...
                            </p>
                        )}
                        {drawing && bom.error && <div className="pcm-alert mb-0" role="alert">{bom.error}</div>}
                        {bomEmpty && (
                            <div className="pcm-alert mb-0" role="alert">
                                BOM {drawing.drawing_no} belum tersedia. Engineering perlu melengkapi BOM sebelum joint dapat dibuat.
                            </div>
                        )}
                        {drawing && bom.rows.length > 0 && (
                            <div className="row g-3">
                                <div className="col-6">
                                    <label className="form-label small fw-semibold" htmlFor="add-joint-spool">Spool No</label>
                                    <PcmSelect
                                        id="add-joint-spool"
                                        value={form.spool_no}
                                        onChange={(event) => setForm({ ...form, spool_no: event.target.value, seq: event.target.value ? nextSeq(form.drawing_id) : '' })}
                                        ariaLabel="Spool No"
                                    >
                                        <option value="">Pilih Spool</option>
                                        {bomSpools.map((spool) => <option key={spool} value={spool}>{spool}</option>)}
                                    </PcmSelect>
                                </div>
                                <div className="col-6">
                                    <label className="form-label small fw-semibold" htmlFor="add-joint-seq">Joint Seq</label>
                                    <input id="add-joint-seq" type="number" min="1" className="form-control" value={form.seq} placeholder="Terisi setelah Spool dipilih" onChange={(event) => setForm({ ...form, seq: event.target.value })} />
                                </div>
                                <div className="col-12 col-md-6">
                                    <label className="form-label small fw-semibold" htmlFor="add-joint-mat-a">Material A *</label>
                                    <PcmSelect id="add-joint-mat-a" value={form.bom_a_id} onChange={(event) => setForm({ ...form, bom_a_id: event.target.value })} ariaLabel="Material A">
                                        <option value="">Pilih Item BOM</option>
                                        {bom.rows.map((row) => <option key={row.id} value={String(row.id)}>{bomOptionLabel(row)}</option>)}
                                    </PcmSelect>
                                </div>
                                <div className="col-12 col-md-6">
                                    <label className="form-label small fw-semibold" htmlFor="add-joint-mat-b">Material B *</label>
                                    <PcmSelect id="add-joint-mat-b" value={form.bom_b_id} onChange={(event) => setForm({ ...form, bom_b_id: event.target.value })} ariaLabel="Material B">
                                        <option value="">Pilih Item BOM</option>
                                        {bom.rows.map((row) => <option key={row.id} value={String(row.id)}>{bomOptionLabel(row)}</option>)}
                                    </PcmSelect>
                                </div>
                                <div className="col-6">
                                    <label className="form-label small fw-semibold" htmlFor="add-joint-size">Size (NPS)</label>
                                    <input id="add-joint-size" type="text" className="form-control pcm-code bg-light" value={materialA?.size || materialB?.size || ''} placeholder="Terisi dari BOM" readOnly />
                                </div>
                                <div className="col-6">
                                    <label className="form-label small fw-semibold" htmlFor="add-joint-rating">Rating / Sch</label>
                                    <input id="add-joint-rating" type="text" className="form-control pcm-code bg-light" value={materialA?.rating_sch || materialB?.rating_sch || ''} placeholder="Terisi dari BOM" readOnly />
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </JointModal>
    );
}
