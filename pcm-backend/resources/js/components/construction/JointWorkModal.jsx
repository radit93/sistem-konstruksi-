import React, { useEffect, useState } from 'react';
import { api } from '../../api';
import { formatDateId, toDateInput } from '../../dates';
import { PcmSelect } from '../SearchSelect';
import { DateField } from '../engineering/DrawingJointSheet';
import { loadFillerMaterials, MasterSelect } from '../ConstructionChecklist';
import { JointModal, RepairReasonPanel } from './jointUi';
import { erectionTypeLabel, fabStageChip, fabStageOf, isBoltedJoint, jointLabel } from './fabricationModel';
import { formatJointSpec } from '../ConstructionChecklist';

/** Kolom yang diisi Fabrication. Kolom lain (welder, WPS, fit-up) milik QA/QC. */
const FAB_FIELDS = ['weld_date', 'filler_material', 'preheat', 'interpass_temperature', 'construction_remarks',
    'repair_status', 'repair_method', 'repair_welder', 'repair_date', 'repair_remarks'];

const FITUP_CHECKS = [
    ['fitup_alignment', 'Alignment'],
    ['fitup_root_gap', 'Root Gap'],
    ['fitup_bevel', 'Bevel'],
    ['fitup_hi_low', 'Hi-Lo'],
    ['fitup_tack_weld', 'Tack Weld'],
];

const REPAIR_METHOD_OPTIONS = ['Grinding', 'Weld Build-up', 'Cut & Re-weld'];

const defectLabel = (code) => {
    const value = String(code || '').trim();
    if (!value || value === 'NONE') return '';
    return value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');
};

const formFromJoint = (joint) => FAB_FIELDS.reduce((acc, field) => {
    const value = joint?.[field] ?? '';
    acc[field] = field.endsWith('_date') ? toDateInput(value) : String(value);
    return acc;
}, {});

function ReadValue({ label, value, mono = true, wide = false, className = '' }) {
    return (
        <div className={className || (wide ? 'col-12 col-lg-6' : 'col-6 col-md-4 col-lg-2')}>
            <div className="pcm-cell-sub small">{label}</div>
            <div className={`fw-semibold text-truncate${mono ? ' pcm-code' : ''}`} style={{ color: 'var(--pcm-ink)' }} title={value || undefined}>{value || '-'}</div>
        </div>
    );
}

function Field({ label, htmlFor, required = false, children }) {
    return (
        <div>
            <label className="form-label small fw-semibold" htmlFor={htmlFor}>{label}{required && ' *'}</label>
            {children}
        </div>
    );
}

const withUnit = (value, unit) => (value === null || value === undefined || value === '' ? '' : `${value} ${unit}`);

/**
 * Popup satu joint untuk Fabrication: detail joint dan form kerjanya sekaligus.
 * Data dari QA/QC (welder, WPS, proses las, fit-up) hanya dibaca; Fabrication
 * mengisi pengelasan dan repair, lalu menekan "Selesai Las" untuk menaikkan
 * status ke WELDED. readOnly: joint belum lolos Initial Check atau user tanpa
 * hak ubah, popup hanya menampilkan detail.
 */
export function JointWorkModal({ joint, masters, modeTitle, isoText = '', readOnly = false, onClose, onSaved }) {
    const [form, setForm] = useState(() => formFromJoint(joint));
    const [fillers, setFillers] = useState([]);
    const [saving, setSaving] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        let alive = true;
        loadFillerMaterials()
            .then((options) => { if (alive) setFillers(options); })
            .catch(() => { /* Master filler belum bisa dibaca: dropdown kosong. */ });
        return () => { alive = false; };
    }, []);

    const bolted = isBoltedJoint(joint);
    const stage = fabStageOf(joint);
    const inRepair = stage === 'repair';
    const cutOut = joint.repair_status === 'CUT_OUT';
    const showRepair = inRepair || Boolean(joint.repair_no);
    const canFinish = !bolted && (joint.allowed_transitions || []).includes('WELDED');
    const checks = FITUP_CHECKS.filter(([field]) => joint[field]);
    const failDefect = defectLabel(joint.repair_defect);
    const set = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event?.target ? event.target.value : event }));
    const fillerChoices = form.filler_material && !fillers.includes(form.filler_material) ? [form.filler_material, ...fillers] : fillers;

    const finishProblems = () => {
        if (inRepair) {
            return [!form.repair_method && 'Pilih Metode Perbaikan.', !form.repair_date && 'Isi Tanggal Repair.'].filter(Boolean);
        }
        return [!form.weld_date && 'Isi Tanggal Pengelasan.'].filter(Boolean);
    };

    const save = async (finish) => {
        if (finish) {
            const problems = finishProblems();
            if (problems.length) {
                setError(problems.join(' '));
                return;
            }
        }
        const payload = Object.fromEntries(FAB_FIELDS
            .filter((field) => !(bolted && ['weld_date', 'filler_material', 'preheat', 'interpass_temperature'].includes(field)))
            .filter((field) => showRepair || !field.startsWith('repair_'))
            .map((field) => [field, form[field] === '' ? null : form[field]]));
        if (cutOut) delete payload.repair_status;
        if (finish) payload.status = 'WELDED';

        setError('');
        setSaving(finish ? 'finish' : 'save');
        try {
            const updated = await api.put(`/joints/${joint.id}`, payload);
            onSaved(updated && updated.id ? updated : null);
        } catch (err) {
            setError(err.message || 'Gagal menyimpan joint.');
        } finally {
            setSaving('');
        }
    };

    const spinner = <span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />;
    const [stageTone, stageText] = fabStageChip(joint);
    const footer = readOnly ? (
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose}>Tutup</button>
    ) : (
        <>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose} disabled={Boolean(saving)}>Batal</button>
            <button type="submit" className={`btn btn-sm ${canFinish ? 'btn-outline-primary' : 'btn-primary'}`} disabled={Boolean(saving)}>
                {saving === 'save' && spinner}Simpan
            </button>
            {canFinish && (
                <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(saving)} onClick={() => save(true)}>
                    {saving === 'finish' && spinner}{inRepair ? 'Simpan & Selesai Las Ulang' : 'Simpan & Selesai Las'}
                </button>
            )}
        </>
    );

    return (
        <JointModal
            title={`${jointLabel(joint)} · ${modeTitle}`}
            subtitle={[isoText || joint.drawing_no, joint.line_no, joint.erection_type && joint.erection_type !== 'SHOP_WELD' ? erectionTypeLabel(joint.erection_type) : null].filter(Boolean).join(' · ')}
            error={error}
            onClose={onClose}
            onSubmit={(event) => { event.preventDefault(); if (!readOnly) save(false); }}
            footer={footer}
        >
            {readOnly && stage === 'qc' && (
                <div className="alert alert-secondary py-2 small mb-3" role="status">
                    Joint ini menunggu Initial Check QA/QC. Data pengelasan baru bisa diisi setelah disetujui.
                </div>
            )}
            <RepairReasonPanel joint={joint} formatDate={formatDateId} />

            <div className="pcm-form-section">
                <span className="pcm-form-section__title">JOINT</span>
                <div className="row g-2 align-items-end">
                    <ReadValue label="ISO" value={isoText || joint.drawing_no} className="col-12 col-md-8 col-lg-3" />
                    <ReadValue label="Komponen" value={`${joint.item_a || '-'} \u2192 ${joint.item_b || '-'}`} mono={false} />
                    <ReadValue label="Spec / Size" value={formatJointSpec(joint)} mono={false} />
                    <ReadValue label="Type" value={bolted ? 'Bolted' : joint.joint_type} className="col-6 col-md-4 col-lg-1" />
                    {joint.erection_type && joint.erection_type !== 'SHOP_WELD'
                        ? <ReadValue label="Jenis Pekerjaan" value={erectionTypeLabel(joint.erection_type)} mono={false} />
                        : <ReadValue label="Line" value={joint.line_no} />}
                    <div className="col-6 col-md-4 col-lg-2">
                        <div className="pcm-cell-sub small">Tahap</div>
                        <span className={`pcm-chip pcm-chip--${stageTone}`}>{stageText}</span>
                    </div>
                </div>
            </div>

            <div className="pcm-form-section">
                <span className="pcm-form-section__title" title="Diisi QA/QC lewat Initial Check, hanya bisa dibaca">DATA DARI QA/QC</span>
                <div className="row g-2">
                    {!bolted && <ReadValue label="Welder Stamp" value={joint.welder} />}
                    {!bolted && <ReadValue label="Welding Method" value={joint.welding_process} />}
                    {!bolted && <ReadValue label="WPS" value={joint.wps} />}
                    <ReadValue label="Welding Type" value={bolted ? 'Bolted' : joint.joint_type} />
                    <ReadValue label="Inspector QC" value={joint.fitup_inspector} />
                    <ReadValue label="Tanggal Fit-up" value={joint.fit_date ? formatDateId(joint.fit_date) : ''} />
                </div>
                {checks.length > 0 && (
                    <div className="pcm-cell-sub mt-3">
                        Checklist fit-up: {checks.map(([field, label]) => `${label} ${joint[field]}`).join(' · ')}
                    </div>
                )}
            </div>

            {readOnly ? (
                <div className="pcm-form-section mt-3">
                    <span className="pcm-form-section__title">{bolted ? 'PEMASANGAN' : 'PENGELASAN'}</span>
                    <div className="row g-2">
                        {!bolted && <ReadValue label="Tanggal Pengelasan" value={joint.weld_date ? formatDateId(joint.weld_date) : ''} />}
                        {!bolted && <ReadValue label="Filler Material" value={joint.filler_material} />}
                        {!bolted && <ReadValue label="Preheat" value={withUnit(joint.preheat, '\u00b0C')} />}
                        {!bolted && <ReadValue label="Interpass" value={withUnit(joint.interpass_temperature, '\u00b0C')} />}
                        <ReadValue label="Remarks Fabrication" value={joint.construction_remarks} mono={false} wide={!bolted} />
                    </div>
                </div>
            ) : bolted ? (
                <div className="pcm-form-section mt-3">
                    <span className="pcm-form-section__title">PEMASANGAN</span>
                    <Field label="Remarks Fabrication" htmlFor="fab-remarks">
                        <textarea id="fab-remarks" className="form-control" rows="2" placeholder="Isi Catatan Pemasangan" value={form.construction_remarks} onChange={set('construction_remarks')} />
                    </Field>
                </div>
            ) : (
                <div className="pcm-form-section mt-3">
                    <span className="pcm-form-section__title">PENGELASAN</span>
                    <div className="row g-3">
                        <div className="col-12 col-md-6 col-lg-3">
                            <Field label="Tanggal Pengelasan" htmlFor="fab-weld-date" required={stage === 'ready'}>
                                <DateField id="fab-weld-date" label="Tanggal Pengelasan" value={form.weld_date} onChange={set('weld_date')} min={toDateInput(joint.fit_date) || undefined} />
                            </Field>
                        </div>
                        <div className="col-12 col-md-6 col-lg-3">
                            <Field label="Filler Material" htmlFor="fab-filler">
                                <PcmSelect id="fab-filler" value={form.filler_material} onChange={set('filler_material')} ariaLabel="Filler Material" emptyText="Belum ada Filler di Filler List QA/QC">
                                    <option value="">Pilih Filler Material</option>
                                    {fillerChoices.map((code) => <option key={code} value={code}>{code}</option>)}
                                </PcmSelect>
                            </Field>
                        </div>
                        <div className="col-6 col-lg-3">
                            <Field label="Preheat (°C)" htmlFor="fab-preheat">
                                <input id="fab-preheat" type="text" inputMode="decimal" className="form-control" placeholder="Isi Preheat" value={form.preheat} onChange={set('preheat')} />
                            </Field>
                        </div>
                        <div className="col-6 col-lg-3">
                            <Field label="Interpass (°C)" htmlFor="fab-interpass">
                                <input id="fab-interpass" type="text" inputMode="decimal" className="form-control" placeholder="Isi Interpass" value={form.interpass_temperature} onChange={set('interpass_temperature')} />
                            </Field>
                        </div>
                        <div className="col-12">
                            <Field label="Remarks Fabrication" htmlFor="fab-remarks">
                                <textarea id="fab-remarks" className="form-control" rows="2" placeholder="Isi Catatan Pengelasan" value={form.construction_remarks} onChange={set('construction_remarks')} />
                            </Field>
                        </div>
                    </div>
                </div>
            )}

            {showRepair && readOnly && (
                <div className="pcm-form-section mt-3">
                    <span className="pcm-form-section__title">REPAIR</span>
                    <div className="row g-2">
                        <ReadValue label="No. Repair" value={joint.repair_no} />
                        <ReadValue label="Jenis Defect (QA/QC)" value={failDefect} mono={false} />
                        <ReadValue label="Status Repair" value={joint.repair_status || 'OPEN'} />
                        <ReadValue label="Metode Perbaikan" value={joint.repair_method} mono={false} />
                        <ReadValue label="Welder Repair" value={joint.repair_welder} />
                        <ReadValue label="Tanggal Repair" value={joint.repair_date ? formatDateId(joint.repair_date) : ''} />
                    </div>
                </div>
            )}

            {showRepair && !readOnly && (
                <div className="pcm-form-section mt-3">
                    <span className="pcm-form-section__title">REPAIR</span>
                    <div className="row g-3">
                        <ReadValue label="No. Repair" value={[joint.repair_no, Number(joint.repair_cycle) > 1 ? `ke-${joint.repair_cycle}` : null].filter(Boolean).join(' · ')} />
                        <ReadValue label="Jenis Defect (QA/QC)" value={failDefect} mono={false} />
                        <div className="col-12 col-md-4">
                            <Field label="Status Repair" htmlFor="fab-repair-status">
                                {cutOut ? (
                                    <div className="pcm-chip pcm-chip--danger">CUT OUT · wajib dipotong</div>
                                ) : (
                                    <PcmSelect id="fab-repair-status" value={form.repair_status || 'OPEN'} onChange={set('repair_status')} ariaLabel="Status Repair" searchable={false} clearable={false}>
                                        <option value="OPEN">OPEN (masih berjalan)</option>
                                        <option value="CLOSED">CLOSED (selesai)</option>
                                    </PcmSelect>
                                )}
                            </Field>
                        </div>
                        <div className="col-12 col-md-4">
                            <Field label="Metode Perbaikan" htmlFor="fab-repair-method" required={inRepair}>
                                <PcmSelect id="fab-repair-method" value={form.repair_method} onChange={set('repair_method')} ariaLabel="Metode Perbaikan" searchable={false}>
                                    <option value="">Pilih Metode Perbaikan</option>
                                    {form.repair_method && !REPAIR_METHOD_OPTIONS.includes(form.repair_method) && <option value={form.repair_method}>{form.repair_method}</option>}
                                    {REPAIR_METHOD_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
                                </PcmSelect>
                            </Field>
                        </div>
                        <div className="col-12 col-md-4">
                            <MasterSelect category="welder" label="Welder Repair" value={form.repair_welder} onChange={set('repair_welder')} masters={masters} />
                        </div>
                        <div className="col-12 col-md-4">
                            <Field label="Tanggal Repair" htmlFor="fab-repair-date" required={inRepair}>
                                <DateField id="fab-repair-date" label="Tanggal Repair" value={form.repair_date} onChange={set('repair_date')} />
                            </Field>
                        </div>
                        <div className="col-12">
                            <Field label="Keterangan Repair" htmlFor="fab-repair-remarks">
                                <textarea id="fab-repair-remarks" className="form-control" rows="2" placeholder="Isi Keterangan Repair" value={form.repair_remarks} onChange={set('repair_remarks')} />
                            </Field>
                        </div>
                    </div>
                </div>
            )}
        </JointModal>
    );
}
