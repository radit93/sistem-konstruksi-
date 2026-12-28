import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SearchSelect, PcmSelect } from '../SearchSelect';
import { parseInch, naturalCompare } from './materialCascade';
import { calculateJointDiaInch, extractJointNpsOptions, needsManualJointSize } from './tdiCalculator';
import { JointStatusChip } from '../construction/jointUi';
import { QuickMasterDialog } from './QuickMasterDialog';
import { AddLink, EditLink, FieldLabel } from './IsometricMaterials';

/**
 * Bagian 4/5 form Tambah/Ubah Drawing: input Joint & Welding per joint, urut
 * seperti form kertas lapangan (Drawing No, Joint No, Material A/B, Welding
 * Joint (Shop/Field), Type). Fit Up Date, Method, Welder Stamp ditentukan QA/QC
 * dan Welding Date diisi Fabrication; di sini hanya ditampilkan.
 * Disimpan lewat PUT /drawings/{id}/joint-sheet setelah drawing tersimpan.
 */

const matchOption = (raw, options) => {
    const text = String(raw || '').trim().toLowerCase();
    if (!text) return '';
    return options.find((opt) => String(opt.value || '').trim().toLowerCase() === text)?.value || '';
};

/** Penjelasan kolom pengelasan yang masih terkunci (tooltip). */

const WELDING_JOINTS = [
    ['Shop', 'Shop'],
    ['Field', 'Field'],
];

export const JOINT_TYPES = [
    ['BW', 'Butt Weld (BW)'],
    ['SW', 'Socket Weld (SW)'],
    ['FW', 'Fillet Weld (FW)'],
    ['THD', 'Threaded (THD)'],
];

const parseJointIdentity = (jointNo) => {
    const match = String(jointNo || '').match(/(\d+)\s*([A-Za-z]{1,8})?/);
    return match ? { seq: Number(match[1]), suffix: String(match[2] || '').toUpperCase() } : { seq: 0, suffix: '' };
};

const jointSeq = (jointNo) => parseJointIdentity(jointNo).seq;
const jointSuffix = (jointNo) => parseJointIdentity(jointNo).suffix;

const formatJointNo = (seq, suffix = '') => `J-${String(seq).padStart(2, '0')}${String(suffix || '').toUpperCase()}`;

const suffixRank = (suffix) => {
    let rank = 0;
    for (const ch of String(suffix || '').toUpperCase()) {
        rank = (rank * 26) + (ch.charCodeAt(0) - 64);
    }
    return rank;
};

const nextLetterSuffix = (suffix) => {
    const s = String(suffix || '').toUpperCase();
    if (!s) return 'A';
    const chars = s.split('');
    for (let i = chars.length - 1; i >= 0; i -= 1) {
        if (chars[i] !== 'Z') {
            chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
            return chars.join('');
        }
        chars[i] = 'A';
    }
    return `A${chars.join('')}`;
};

export const nextInsertedJointNo = (rows, anchorRow) => {
    const baseSeq = jointSeq(anchorRow?.joint_no);
    if (!baseSeq) return nextJointNo(rows);
    const anchorSpool = String(anchorRow?.spool_no || '').trim().toUpperCase();
    const sameSeqSuffixes = (rows || [])
        .filter((r) => !anchorSpool || String(r.spool_no || '').trim().toUpperCase() === anchorSpool)
        .map((r) => parseJointIdentity(r.joint_no))
        .filter((id) => id.seq === baseSeq)
        .map((id) => id.suffix);
    const maxSuffix = sameSeqSuffixes.reduce(
        (best, cur) => (suffixRank(cur) > suffixRank(best) ? cur : best),
        '',
    );
    return formatJointNo(baseSeq, nextLetterSuffix(maxSuffix));
};

let keyCounter = 0;
export const newSheetKey = () => `js-${Date.now()}-${++keyCounter}`;

/** Joint baru tanpa nilai dropdown bawaan: semua dipilih sendiri oleh pengisi. */
export const emptyJointRow = () => ({
    _key: newSheetKey(),
    id: null,
    spool_no: '',
    joint_no: '',
    location: '',
    joint_type: '',
    joint_size: '',
    mat_a_item: '', mat_a_group: '', mat_a_category: '', mat_a_spec: '', mat_a_size: '', mat_a_sch: '', mat_a_class: '',
    mat_b_item: '', mat_b_group: '', mat_b_category: '', mat_b_spec: '', mat_b_size: '', mat_b_sch: '', mat_b_class: '',
    fit_date: '',
    welding_process: '',
    welder: '',
    weld_date: '',
    collapsed: false,
});

/** Item material Flange dan Valve punya Class di samping Schedule (sama dengan server). */
export const hasClassItem = (item) => /flange|valve/.test(String(item || '').toLowerCase());

/** Opsi Class Flange / Valve aktif dari Master Parameter (category=flange_class). */
export const buildFlangeClassOptions = (systemParameters) => (systemParameters || [])
    .filter((p) => p.category === 'flange_class' && p.is_active !== false && p.is_active !== 0)
    .sort((a, b) => ((a.sort_order ?? 0) - (b.sort_order ?? 0)) || naturalCompare(a.name, b.name))
    .map((p) => ({ value: p.name, label: p.name }));

/** Spool diketik bebas lalu diseragamkan: "1", "sp1", "SP 01" -> "SP-01". */
export const normalizeSpool = (value) => {
    const text = String(value || '').trim().toUpperCase();
    const match = text.match(/^(?:SP)?\s*-?\s*(\d+)$/);
    return match ? `SP-${String(Number(match[1])).padStart(2, '0')}` : text;
};

/** Isian yang diisi role lain: tampil sebagai teks, dengan penanda pemiliknya. */
function ReadOnlyField({ label, value, owner }) {
    return (
        <Field label={label}>
            <div className="d-flex align-items-center gap-2">
                <div className="form-control form-control-sm bg-light pcm-code text-truncate" aria-readonly="true" title={`Diisi ${owner}`}>{value || '-'}</div>
                <span className="pcm-chip pcm-chip--neutral flex-shrink-0" style={{ fontSize: '0.6875rem' }}>{owner}</span>
            </div>
        </Field>
    );
}

/** Judul kartu joint: "SP-01 J-01". */
export const jointTitle = (row) => [row.spool_no, row.joint_no].filter(Boolean).join(' ') || 'Joint baru';

/** Nomor joint bebas berikutnya pada spool tertentu. */
/** Nomor joint berlanjut dalam satu drawing (tidak mulai lagi per spool): nomor terbesar + 1. */
export const nextJointNo = (rows) => {
    const used = rows.map((row) => jointSeq(row.joint_no)).filter((seq) => seq > 0);
    return formatJointNo((used.length ? Math.max(...used) : 0) + 1);
};

/** Payload untuk server: kolom turunan (size, dia-inch) dihitung di sini. */
export const jointSheetPayload = (rows) => rows.map((row) => {
    const a = row.mat_a_size;
    const b = row.mat_b_size;
    const inchA = parseInch(a);
    const inchB = parseInch(b);
    const payload = {
        spool_no: row.spool_no,
        joint_no: row.joint_no,
        location: row.location || null,
        joint_type: row.joint_type || null,
        joint_size: row.joint_size || null,
        size: row.joint_size || (a && b && a !== b ? `${a} x ${b}` : (a || b || '')),
        mat_a_key: row.mat_a_key || null, mat_b_key: row.mat_b_key || null,
        length_mm: row.length_mm || null, thickness: row.thickness || null,
        dia_inch: calculateJointDiaInch(row),
    };
    ['a', 'b'].forEach((side) => {
        ['item', 'group', 'category', 'spec', 'size', 'sch', 'class'].forEach((field) => {
            payload[`mat_${side}_${field}`] = row[`mat_${side}_${field}`] || null;
        });
    });
    if (row.id) payload.id = row.id;
    // Joint lapangan tanpa welding map: welding map dibuat dan ditempelkan ke joint ini.
    else if (row.joint_id) payload.joint_id = row.joint_id;
    return payload;
});

/** Cek isian wajib sebelum drawing disimpan; kunci sama dengan error server. */
export const validateJointRows = (rows) => {
    const errors = {};
    const required = [
        ['spool_no', 'Pilih spool.'],
        ['joint_no', 'Isi nomor joint.'],
        ['location', 'Pilih Welding Joint (Shop atau Field).'],
        ['joint_type', 'Pilih Type sambungan.'],
    ];
    rows.forEach((row, index) => {
        required.forEach(([field, message]) => {
            if (!String(row[field] || '').trim()) errors[`joints.${index}.${field}`] = [message];
        });
        if (row.mat_a_item && !String(row.mat_a_size || '').trim()) {
            errors[`joints.${index}.mat_a_size`] = ['Pilih Size (NPS) untuk Material A.'];
        }
        if (row.mat_b_item && !String(row.mat_b_size || '').trim()) {
            errors[`joints.${index}.mat_b_size`] = ['Pilih Size (NPS) untuk Material B.'];
        }
        if ((needsManualJointSize(row) || extractJointNpsOptions(row).length > 0) && !String(row.joint_size || '').trim()) {
            errors[`joints.${index}.joint_size`] = ['Pilih Ukuran Joint (NPS) yang disambung.'];
        }
    });
    return errors;
};

/**
 * Sinkronkan material yang dipilih dari Master (atau + Baru) pada Material A/B
 * ke daftar Point 4 (4. Material Isometric) hanya saat drawing disimpan.
 */
export const syncJointMaterialsToPoint4 = (jointRows = [], isoMaterials = []) => {
    const materials = [...(isoMaterials || [])];
    const sig = (m) => [
        m.component_type,
        m.material_spec,
        m.size,
        m.schedule,
        hasClassItem(m.component_type) ? m.class : '',
        m.spool_no,
    ].map((v) => String(v || '').trim().toLowerCase()).join('|');

    const joints = (jointRows || []).map((row) => {
        let nextRow = null;
        ['a', 'b'].forEach((side) => {
            const k = `mat_${side}_key`;
            const curKey = row[k] || '';
            const item = row[`mat_${side}_item`] || '';
            const spec = row[`mat_${side}_spec`] || '';
            if (!item && !spec) return;

            const existingByKey = curKey && !String(curKey).startsWith('std:')
                ? materials.find((m) => m.key === curKey)
                : null;
            if (existingByKey) return;

            const candidate = {
                material_standard_id: row[`mat_${side}_std_id`] || null,
                component_type: item,
                category: row[`mat_${side}_category`] || item,
                material_spec: spec,
                material_group: row[`mat_${side}_group`] || 'Carbon Steel',
                size: row[`mat_${side}_size`] || '',
                schedule: row[`mat_${side}_sch`] || '',
                class: hasClassItem(item) ? (row[`mat_${side}_class`] || '') : '',
                spool_no: row.spool_no || '',
            };
            const matched = materials.find((m) => sig(m) === sig(candidate));
            const targetKey = matched ? matched.key : newSheetKey();
            if (!matched) {
                materials.push({ ...candidate, key: targetKey });
            }
            nextRow = nextRow || { ...row };
            nextRow[k] = targetKey;
        });
        return nextRow || row;
    });

    return { materials, joints };
};

/** Pesan error server per baris: kunci `joints.{i}.{field}`. */
const rowErrors = (errors, index) => {
    const prefix = `joints.${index}.`;
    return Object.entries(errors || {})
        .filter(([key]) => key.startsWith(prefix))
        .map(([, messages]) => (Array.isArray(messages) ? messages[0] : messages));
};

export function Field({ label, htmlFor, children, action, hint, title, locked = false }) {
    return (
        <div className="d-flex flex-column flex-sm-row align-items-sm-center gap-1 gap-sm-3 mb-2" title={title} style={locked ? { opacity: 0.55 } : undefined}>
            <label className="pcm-form-label mb-0 flex-shrink-0" style={{ width: 112 }} htmlFor={htmlFor}>{label}</label>
            <div className="flex-grow-1" style={{ minWidth: 0 }}>
                <div className="d-flex align-items-center gap-1">
                    <div className="flex-grow-1" style={{ minWidth: 0 }}>{children}</div>
                    {action}
                </div>
                {hint && <div className="pcm-cell-sub mt-1">{hint}</div>}
            </div>
        </div>
    );
}

/**
 * Tombol ikon "+" di samping dropdown: tambah data baru ke master.
 * Sengaja tanpa class .btn: tema Acorn menyembunyikan/mengecilkan isi tombol .btn kecil.
 */
function AddMasterButton({ label, open, onClick, disabled }) {
    return (
        <button
            type="button"
            className="flex-shrink-0 d-inline-flex align-items-center justify-content-center"
            style={{
                width: 38, height: 38, padding: 0, fontSize: 22, fontWeight: 700, lineHeight: 1, cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.5 : 1,
                border: '1px solid #1e40af', borderRadius: 6,
                background: open ? '#1e40af' : '#ffffff', color: open ? '#ffffff' : '#1e40af',
            }}
            onClick={onClick}
            disabled={disabled}
            aria-label={label}
            aria-expanded={open}
            title={label}
        >
            +
        </button>
    );
}

/** Penjelasan kolom pengelasan yang masih terkunci (tooltip). */

/** Fit-up dianggap disetujui QC bila server berkata demikian (status FITUP_OK ke atas atau REPAIR). */
const FITUP_DONE = ['FITUP_OK', 'WELDED', 'VISUAL_OK', 'NDT_OK', 'TESTED', 'REINSTATED', 'REPAIR'];
export const isFitupApproved = (row) => Boolean(row.fitup_approved) || FITUP_DONE.includes(String(row.joint_status || '').toUpperCase());

/** Label keputusan fit-up QC untuk kartu joint. */
function FitupQcChip({ row }) {
    if (isFitupApproved(row)) {
        return <span className="pcm-chip border fw-bold" style={{ background: 'var(--pcm-success-soft, #dcfce7)', color: 'var(--pcm-success, #166534)' }}>Fit-up QC disetujui</span>;
    }
    if (row.fitup_qc_status === 'REJECTED') {
        return <span className="pcm-chip border fw-bold" style={{ background: 'var(--pcm-danger-soft, #fee2e2)', color: 'var(--pcm-danger, #991b1b)' }} title={row.fitup_qc_note || ''}>Fit-up ditolak QC</span>;
    }
    return null;
}

/* ------------------------------------------------------------------ tanggal */

const pad2 = (n) => String(n).padStart(2, '0');

/** yyyy-mm-dd -> dd/mm/yyyy (tampilan). */
const isoToDisplay = (iso) => {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};

/** Angka yang diketik -> dd/mm/yyyy bertahap; garis miring disisipkan otomatis. */
const maskDigits = (text) => {
    const digits = String(text || '').replace(/\D/g, '').slice(0, 8);
    return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean).join('/');
};

/** dd/mm/yyyy (atau yyyy-mm-dd hasil tempel) -> yyyy-mm-dd; null bila tanggal tidak ada. */
const displayToIso = (text) => {
    const raw = String(text || '').trim();
    const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const m = isoMatch ? [null, isoMatch[3], isoMatch[2], isoMatch[1]] : raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return null;
    const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return `${year}-${pad2(month)}-${pad2(day)}`;
};

/**
 * Tanggal yang bisa diketik (dd/mm/yyyy, placeholder hanya "/ /") atau dipilih
 * dari kalender. Nilai ke luar tetap yyyy-mm-dd seperti input date biasa.
 */
export function DateField({ id, value, onChange, min, label, disabled = false, lockedText = '' }) {
    const [text, setText] = useState(isoToDisplay(value));
    const [invalid, setInvalid] = useState(false);
    const pickerRef = useRef(null);

    useEffect(() => {
        setText(isoToDisplay(value));
        setInvalid(false);
    }, [value]);

    const commit = (next) => {
        if (next === '') {
            setInvalid(false);
            if (value) onChange('');
            return;
        }
        const iso = displayToIso(next);
        setInvalid(!iso);
        if (iso && iso !== value) onChange(iso);
    };

    const openCalendar = () => {
        const picker = pickerRef.current;
        if (!picker) return;
        try {
            if (typeof picker.showPicker === 'function') picker.showPicker();
            else picker.click();
        } catch (e) {
            picker.focus();
        }
    };

    return (
        <div className="input-group position-relative">
            <input
                id={id}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                className={`form-control pcm-code${invalid ? ' is-invalid' : ''}`}
                placeholder={lockedText || '\u2002\u2002/\u2002\u2002/'}
                value={text}
                maxLength={10}
                disabled={disabled}
                aria-describedby={invalid ? `${id}-hint` : undefined}
                onChange={(e) => {
                    const pasted = displayToIso(e.target.value);
                    const next = pasted ? isoToDisplay(pasted) : maskDigits(e.target.value);
                    setText(next);
                    if (next === '' || next.length === 10) commit(next);
                }}
                onBlur={() => commit(text)}
            />
            <button type="button" className="btn btn-outline-secondary px-2" onClick={openCalendar} disabled={disabled} aria-label={`Pilih ${label} dari kalender`} title="Pilih dari kalender">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="5" width="18" height="16" rx="2" />
                    <path d="M16 3v4M8 3v4M3 10h18" />
                </svg>
            </button>
            <input
                ref={pickerRef}
                type="date"
                tabIndex={-1}
                aria-hidden="true"
                value={value || ''}
                min={min || undefined}
                onChange={(e) => onChange(e.target.value)}
                style={{ position: 'absolute', right: 0, bottom: 0, width: 1, height: 1, opacity: 0, pointerEvents: 'none', border: 0, padding: 0 }}
            />
            {invalid && <div id={`${id}-hint`} className="invalid-feedback">Tanggal tidak valid. Isi dd/mm/yyyy.</div>}
        </div>
    );
}

/** Pilihan dropdown dari master; nilai lama yang tidak ada di master tetap tampil. */
export const withCurrent = (options, value) => (value && !options.some((o) => o.value === value)
    ? [{ value, label: value }, ...options]
    : options);

const uniqueSorted = (values) => Array.from(new Set(values.map((v) => String(v || '').trim()).filter(Boolean)))
    .sort(naturalCompare)
    .map((value) => ({ value, label: value }));

/**
 * Material A/B: empat kolom sederhana (Item, Spec, Size, Schedule), masing-masing
 * dropdown master yang bisa dicari. Spec disaring oleh Item bila Item sudah dipilih;
 * tidak ada isian yang terkunci oleh isian lain.
 */
function MaterialSide({ side, title, row, rowIndex, update, masterOptions, materialIndex, materialStandards, pipeStandards, onMasterAdded, canAddMaster, disabled }) {
    const [adding, setAdding] = useState(null); // 'item' | 'spec' | 'size' | null
    const key = (field) => `mat_${side}_${field}`;
    const id = (field) => `js-${rowIndex}-${side}-${field}`;
    const item = row[key('item')] || '';
    const specOptions = item && masterOptions.specsByItem[item]?.length ? masterOptions.specsByItem[item] : masterOptions.specs;

    const withClass = hasClassItem(item);
    // Flange/Valve punya Class (master flange_class) di samping Schedule; Class dikosongkan bila item bukan Flange/Valve lagi.
    const setItem = (value) => update({
        [key('item')]: value || '',
        [key('category')]: value || '',
        ...(hasClassItem(value) ? {} : { [key('class')]: '' }),
    });
    const setSpec = (value) => {
        const master = materialIndex.find((r) => r.spec === value);
        update({ [key('spec')]: value || '', [key('group')]: master?.group || '' });
    };
    const addButton = (kind, label, needsItem = false) => (canAddMaster
        ? <AddMasterButton label={needsItem && !item ? 'Pilih Item terlebih dahulu untuk menambah Spec' : label} open={adding === kind} onClick={() => setAdding(kind)} disabled={disabled || (needsItem && !item)} />
        : null);

    /** Item baru ikut mengisi Spec; Spec baru hanya Spec; Size baru hanya Size. */
    const onSaved = (saved, created) => {
        if (adding === 'size') {
            update({ [key('size')]: saved.nps || '' });
        } else if (adding === 'item') {
            update({
                [key('item')]: saved.category || '',
                [key('category')]: saved.category || '',
                [key('spec')]: saved.specification || saved.code || '',
                [key('group')]: saved.material_group || '',
            });
        } else {
            update({ [key('spec')]: saved.specification || saved.code || '', [key('group')]: saved.material_group || '' });
        }
        if (created) onMasterAdded?.(adding === 'size' ? 'pipe' : 'material', saved);
        setAdding(null);
    };

    return (
        <>
            <Field label={title} htmlFor={id('item')} action={addButton('item', `Tambah Item baru beserta Spec (${title})`)}>
                <SearchSelect inputId={id('item')} value={item} onChange={setItem} options={withCurrent(masterOptions.items, item)} placeholder="Pilih Item" ariaLabel={title} disabled={disabled} emptyText="Belum ada di Master Material" />
            </Field>
            <Field label="Spec" htmlFor={id('spec')} action={addButton('spec', `Tambah Spec baru untuk ${item || 'Item ini'} (${title})`, true)}>
                <SearchSelect inputId={id('spec')} value={row[key('spec')] || ''} onChange={setSpec} options={withCurrent(specOptions, row[key('spec')])} placeholder="Pilih Spec" ariaLabel={`Spec ${title}`} disabled={disabled} emptyText="Belum ada di Master Material" />
            </Field>
            <Field label="Size" htmlFor={id('size')} action={addButton('size', `Tambah Size baru (${title})`)}>
                <SearchSelect inputId={id('size')} value={row[key('size')] || ''} onChange={(value) => update({ [key('size')]: value || '' })} options={withCurrent(masterOptions.sizes, row[key('size')])} placeholder="Pilih Size (NPS)" ariaLabel={`Size ${title}`} disabled={disabled} emptyText="Belum ada di Master Diameter" />
            </Field>
            <Field label={withClass ? 'Schedule / Class' : 'Schedule'} htmlFor={id('sch')} action={canAddMaster ? <span style={{ width: 38 }} className="flex-shrink-0" aria-hidden="true" /> : null}>
                <div className="d-flex flex-wrap gap-1">
                    <div className="flex-grow-1" style={{ minWidth: 0, flexBasis: 130 }}>
                        <SearchSelect inputId={id('sch')} value={row[key('sch')] || ''} onChange={(value) => update({ [key('sch')]: value || '' })} options={withCurrent(masterOptions.schedules, row[key('sch')])} placeholder="Pilih Schedule" ariaLabel={`Schedule ${title}`} disabled={disabled} emptyText="Belum ada di Master Diameter" />
                    </div>
                    {withClass && (
                        <div className="flex-grow-1" style={{ minWidth: 0, flexBasis: 130 }}>
                            <SearchSelect inputId={id('class')} value={row[key('class')] || ''} onChange={(value) => update({ [key('class')]: value || '' })} options={withCurrent(masterOptions.flangeClasses || [], row[key('class')])} placeholder="Pilih Class" ariaLabel={`Class ${title}`} disabled={disabled} emptyText="Belum ada di Master Parameter > Class Flange / Valve" />
                        </div>
                    )}
                </div>
            </Field>
            {adding && (
                <QuickMasterDialog
                    kind={adding}
                    item={item}
                    materialStandards={materialStandards}
                    pipeStandards={pipeStandards}
                    onSaved={onSaved}
                    onClose={() => setAdding(null)}
                />
            )}
        </>
    );
}

function JointIsoMaterialSelector({
    side,
    title,
    row,
    rowIndex,
    isoMaterials,
    setIsoMaterials,
    setRows,
    update,
    masterOptions,
    materialStandards,
    pipeStandards,
    systemParameters,
    onMasterAdded,
    canAddMaster,
}) {
    const [dialog, setDialog] = useState(null); // { kind: 'item'|'size'|'schedule', mode: 'create'|'edit', initialRecord }
    const key = (field) => `mat_${side}_${field}`;
    const inputId = `js-${rowIndex}-${side}-iso-mat`;
    const selectedKey = row[key('key')] || '';
    const linkedIsoItem = useMemo(
        () => (isoMaterials || []).find((m) => m.key === selectedKey) || null,
        [isoMaterials, selectedKey]
    );

    const matchedStd = useMemo(() => {
        const stdId = row[key('std_id')] || linkedIsoItem?.material_standard_id;
        if (stdId) {
            const byId = (materialStandards || []).find((s) => String(s.id) === String(stdId));
            if (byId) return byId;
        }
        const comp = String(row[key('item')] || linkedIsoItem?.component_type || '').trim().toLowerCase();
        const spec = String(row[key('spec')] || linkedIsoItem?.material_spec || '').trim().toLowerCase();
        const cls = String(row[key('class')] || linkedIsoItem?.class || '').trim().toLowerCase();
        if (!comp || !spec) return null;
        return (materialStandards || []).find((s) => (
            String(s.category || '').trim().toLowerCase() === comp
            && (String(s.specification || '').trim().toLowerCase() === spec || String(s.code || '').trim().toLowerCase() === spec)
            && (!cls || String(s.class || '').trim().toLowerCase() === cls)
        )) || null;
    }, [linkedIsoItem, materialStandards, row, side]);

    const combinedOptions = useMemo(() => {
        const isoOpts = (isoMaterials || []).map((m, i) => ({
            value: m.key,
            label: `Item ${i + 1}: ${[m.component_type, m.material_spec, hasClassItem(m.component_type) ? m.class : '', m.size, m.schedule].filter(Boolean).join(' · ')}`,
            hint: 'Point 4 · Material Isometric',
        }));
        const masterOpts = (materialStandards || [])
            .map((s) => ({
                value: `std:${s.id}`,
                label: [
                    s.category,
                    s.specification,
                    hasClassItem(s.category) && s.class && s.class !== 'N/A' ? s.class : '',
                    s.code ? `(${s.code})` : '',
                ].filter(Boolean).join(' · '),
                hint: 'Master Material · otomatis sinkron ke Point 4 saat simpan',
            }))
            .sort((a, b) => naturalCompare(a.label, b.label));
        return [...isoOpts, ...masterOpts];
    }, [isoMaterials, materialStandards]);

    const normalizeGroupValue = (raw) => {
        const clean = String(raw || '').trim();
        return !clean || /^(n\/a|na|-)$/i.test(clean) ? '' : clean;
    };

    const applyIsoItemToJoint = (m) => {
        if (!m) return;
        update({
            [key('key')]: m.key,
            [key('std_id')]: m.material_standard_id || '',
            [key('item')]: m.component_type || '',
            [key('spec')]: m.material_spec || '',
            [key('size')]: m.size || '',
            [key('sch')]: m.schedule || '',
            [key('class')]: hasClassItem(m.component_type) ? (m.class || '') : '',
            [key('group')]: normalizeGroupValue(m.material_group),
            [key('category')]: m.category || m.component_type || '',
        });
    };

    const applyMasterToJoint = (std) => {
        if (!std) return;
        const isClassed = hasClassItem(std.category);
        const autoSchedule = matchOption(std.schedule, masterOptions.schedules || []);
        const autoClass = isClassed ? matchOption(std.class, masterOptions.flangeClasses || []) : '';
        update({
            [key('key')]: `std:${std.id}`,
            [key('std_id')]: std.id,
            [key('item')]: std.category || '',
            [key('category')]: std.category || '',
            [key('spec')]: std.specification || std.code || '',
            [key('group')]: normalizeGroupValue(std.material_group) || 'Carbon Steel',
            [key('size')]: row[key('size')] || '',
            [key('sch')]: autoSchedule || (std.schedule && std.schedule !== 'N/A' ? std.schedule : ''),
            [key('class')]: autoClass || '',
        });
    };

    const handleSelectMaterial = (val) => {
        if (!val) return;
        if (String(val).startsWith('std:')) {
            const stdId = String(val).slice(4);
            const std = (materialStandards || []).find((s) => String(s.id) === stdId);
            if (std) applyMasterToJoint(std);
            return;
        }
        const m = (isoMaterials || []).find((item) => item.key === val);
        if (m) applyIsoItemToJoint(m);
    };

    const findPipeRecord = (nps, schedule) => {
        const cleanNps = String(nps || '').trim().toLowerCase();
        const cleanSch = String(schedule || '').trim().toLowerCase();
        if (!cleanNps) return null;
        return (pipeStandards || []).find((p) => (
            String(p.nps || '').trim().toLowerCase() === cleanNps
            && (!cleanSch || String(p.schedule || '').trim().toLowerCase() === cleanSch)
        )) || (pipeStandards || []).find((p) => String(p.nps || '').trim().toLowerCase() === cleanNps) || null;
    };

    const handleQuickMasterSaved = (saved, created) => {
        if (!dialog) return;
        if (dialog.kind === 'size' || dialog.kind === 'schedule') {
            if (created || dialog.mode === 'edit') onMasterAdded?.('pipe', saved, created);
            const patch = {
                [key('size')]: saved.nps || row[key('size')] || '',
                ...(saved.schedule && saved.schedule !== 'N/A' ? { [key('sch')]: saved.schedule } : {}),
            };
            update(patch);
            setDialog(null);
            return;
        }

        const isEdit = dialog.mode === 'edit';
        if (created || isEdit) onMasterAdded?.('material', saved, created);

        if (isEdit) {
            const nextClass = hasClassItem(saved.category) ? matchOption(saved.class, masterOptions.flangeClasses || []) : '';
            const nextSch = matchOption(saved.schedule, masterOptions.schedules || []) || (saved.schedule && saved.schedule !== 'N/A' ? saved.schedule : '');
            if (setIsoMaterials && linkedIsoItem) {
                setIsoMaterials((prev) => prev.map((m) => {
                    const matchById = m.material_standard_id && String(m.material_standard_id) === String(saved.id);
                    const matchByKey = m.key === linkedIsoItem.key;
                    if (!matchById && !matchByKey) return m;
                    return {
                        ...m,
                        material_standard_id: saved.id,
                        component_type: saved.category || m.component_type,
                        category: saved.category || m.category,
                        material_spec: saved.specification || saved.code || m.material_spec,
                        material_group: saved.material_group || m.material_group,
                        schedule: nextSch || m.schedule,
                        class: hasClassItem(saved.category) ? (nextClass || m.class) : '',
                    };
                }));
            }
            if (setRows) {
                setRows((prev) => prev.map((r) => {
                    const next = { ...r };
                    ['a', 'b'].forEach((s) => {
                        const sameKey = selectedKey && r[`mat_${s}_key`] === selectedKey;
                        const sameStd = r[`mat_${s}_std_id`] && String(r[`mat_${s}_std_id`]) === String(saved.id);
                        if (sameKey || sameStd) {
                            next[`mat_${s}_std_id`] = saved.id;
                            next[`mat_${s}_item`] = saved.category || r[`mat_${s}_item`];
                            next[`mat_${s}_category`] = saved.category || r[`mat_${s}_category`];
                            next[`mat_${s}_spec`] = saved.specification || saved.code || r[`mat_${s}_spec`];
                            next[`mat_${s}_group`] = saved.material_group || r[`mat_${s}_group`];
                            if (nextSch) next[`mat_${s}_sch`] = nextSch;
                            next[`mat_${s}_class`] = hasClassItem(saved.category) ? (nextClass || r[`mat_${s}_class`]) : '';
                        }
                    });
                    return next;
                }));
            }
        } else {
            applyMasterToJoint(saved);
        }
        setDialog(null);
    };

    const currentItem = row[key('item')] || '';
    const currentSize = row[key('size')] || '';
    const currentSch = row[key('sch')] || '';
    const currentClass = row[key('class')] || '';
    const showClass = hasClassItem(currentItem) || Boolean(currentClass);
    const isFromPoint4 = Boolean(linkedIsoItem);
    const pipeRec = findPipeRecord(currentSize, currentSch);

    return (
        <div>
            <div className="mb-2">
                <FieldLabel
                    htmlFor={inputId}
                    label={title}
                    action={canAddMaster ? (
                        <span className="d-inline-flex align-items-center gap-1">
                            <AddLink
                                title={`Tambah Master Material Baru (${title})`}
                                disabled={row.joint_locked}
                                onClick={() => setDialog({ kind: 'item', mode: 'create', initialRecord: null })}
                            />
                            {matchedStd && (
                                <EditLink
                                    title={`Edit Master ${matchedStd.code || matchedStd.specification}`}
                                    disabled={row.joint_locked}
                                    onClick={() => setDialog({ kind: 'item', mode: 'edit', initialRecord: matchedStd })}
                                />
                            )}
                        </span>
                    ) : null}
                />
                <SearchSelect
                    inputId={inputId}
                    value={selectedKey}
                    disabled={row.joint_locked}
                    ariaLabel={`${title} dari Isometric atau Master`}
                    placeholder="Pilih dari Point 4 atau Master Material"
                    options={combinedOptions}
                    emptyText={canAddMaster ? 'Klik + Baru untuk tambah ke Master' : 'Belum ada material'}
                    onChange={handleSelectMaterial}
                />
            </div>

            <div className="row g-2">
                <div className={showClass ? 'col-4' : 'col-6'}>
                    <FieldLabel
                        htmlFor={`js-${rowIndex}-${side}-size`}
                        label="Size (NPS)"
                        action={canAddMaster && !isFromPoint4 ? (
                            <span className="d-inline-flex align-items-center gap-1">
                                <AddLink
                                    title="Tambah Size (NPS) Baru"
                                    disabled={row.joint_locked}
                                    onClick={() => setDialog({ kind: 'size', mode: 'create', initialRecord: null })}
                                />
                                {pipeRec && (
                                    <EditLink
                                        title={`Edit Master Size ${pipeRec.nps}`}
                                        disabled={row.joint_locked}
                                        onClick={() => setDialog({ kind: 'size', mode: 'edit', initialRecord: pipeRec })}
                                    />
                                )}
                            </span>
                        ) : null}
                    />
                    <SearchSelect
                        inputId={`js-${rowIndex}-${side}-size`}
                        value={currentSize}
                        disabled={row.joint_locked || isFromPoint4}
                        options={withCurrent(masterOptions.sizes || [], currentSize)}
                        placeholder="Pilih Size"
                        ariaLabel={`Size ${title}`}
                        onChange={(val) => update({ [key('size')]: val || '' })}
                    />
                </div>
                <div className={showClass ? 'col-4' : 'col-6'}>
                    <FieldLabel
                        htmlFor={`js-${rowIndex}-${side}-sch`}
                        label="Schedule"
                        action={canAddMaster && !isFromPoint4 ? (
                            <span className="d-inline-flex align-items-center gap-1">
                                <AddLink
                                    title="Tambah Schedule Baru"
                                    disabled={row.joint_locked}
                                    onClick={() => setDialog({ kind: currentSize ? 'schedule' : 'size', mode: 'create', initialRecord: null })}
                                />
                                {pipeRec && currentSch && (
                                    <EditLink
                                        title={`Edit Master Schedule ${pipeRec.nps} ${pipeRec.schedule}`}
                                        disabled={row.joint_locked}
                                        onClick={() => setDialog({ kind: 'schedule', mode: 'edit', initialRecord: pipeRec })}
                                    />
                                )}
                            </span>
                        ) : null}
                    />
                    <SearchSelect
                        inputId={`js-${rowIndex}-${side}-sch`}
                        value={currentSch}
                        disabled={row.joint_locked || isFromPoint4}
                        options={withCurrent(masterOptions.schedules || [], currentSch)}
                        placeholder="Pilih Sch"
                        ariaLabel={`Schedule ${title}`}
                        onChange={(val) => update({ [key('sch')]: val || '' })}
                    />
                </div>
                {showClass && (
                    <div className="col-4">
                        <FieldLabel htmlFor={`js-${rowIndex}-${side}-cls`} label="Class" />
                        <SearchSelect
                            inputId={`js-${rowIndex}-${side}-cls`}
                            value={currentClass}
                            disabled={row.joint_locked || isFromPoint4}
                            options={withCurrent(masterOptions.flangeClasses || [], currentClass)}
                            placeholder="Class"
                            ariaLabel={`Class ${title}`}
                            onChange={(val) => update({ [key('class')]: val || '' })}
                        />
                    </div>
                )}
            </div>

            {dialog && (
                <QuickMasterDialog
                    kind={dialog.kind}
                    mode={dialog.mode}
                    initialRecord={dialog.initialRecord}
                    nps={currentSize}
                    materialStandards={materialStandards}
                    pipeStandards={pipeStandards}
                    systemParameters={systemParameters}
                    onSaved={handleQuickMasterSaved}
                    onClose={() => setDialog(null)}
                />
            )}
        </div>
    );
}

function JointCard({ isoMaterials, setIsoMaterials, row, index, rows, setRows, onInsertAfter, onRemoveUnmapped, spoolOptions, masterOptions, materialIndex, materialStandards, pipeStandards, systemParameters, onMasterAdded, canAddMaster, errors, setErrors }) {
    const update = (patch) => {
        const touchesMaterialSize = Object.keys(patch).some((k) => (
            k === 'mat_a_size' || k === 'mat_b_size'
            || k === 'mat_a_key' || k === 'mat_b_key'
            || k === 'mat_a_item' || k === 'mat_b_item'
        ));
        setRows((prev) => prev.map((r) => {
            if (r._key !== row._key) return r;
            const nextRow = { ...r, ...patch };
            if (touchesMaterialSize && !Object.prototype.hasOwnProperty.call(patch, 'joint_size')) {
                const npsOpts = extractJointNpsOptions(nextRow);
                if (needsManualJointSize(nextRow)) {
                    // Item punya 2+ ukuran atau ukuran berbeda: kosongkan dulu agar wajib dipilih manual.
                    nextRow.joint_size = '';
                } else if (npsOpts.length === 1) {
                    nextRow.joint_size = npsOpts[0];
                } else {
                    nextRow.joint_size = '';
                }
            }
            return nextRow;
        }));
        // Pesan wajib untuk field yang baru diisi tidak perlu tampil lagi.
        const fields = Object.keys(patch).map((field) => (field.startsWith('mat_') ? null : `joints.${index}.${field}`)).filter(Boolean);
        if (touchesMaterialSize && errors?.[`joints.${index}.joint_size`]) {
            fields.push(`joints.${index}.joint_size`);
        }
        if (setErrors && fields.some((key) => errors?.[key])) {
            setErrors((prev) => Object.fromEntries(Object.entries(prev || {}).filter(([key]) => !fields.includes(key))));
        }
    };
    const remove = () => {
        if (!row.id && row.joint_id && onRemoveUnmapped) onRemoveUnmapped(row.joint_id);
        setRows((prev) => prev.filter((r) => r._key !== row._key));
    };
    const messages = rowErrors(errors, index);
    const id = (field) => `js-${index}-${field}`;
    const jointNpsOptions = useMemo(() => extractJointNpsOptions(row), [row.mat_a_size, row.mat_b_size, row.size]);
    const manualSizeRequired = useMemo(() => needsManualJointSize(row), [row.mat_a_size, row.mat_b_size]);
    const computedDi = useMemo(() => calculateJointDiaInch(row), [row.joint_size, row.mat_a_size, row.mat_b_size, row.mat_a_item, row.mat_b_item, row.mat_a_category, row.mat_b_category, row.size]);
    const jointSizeSelectOptions = useMemo(() => {
        const list = [...jointNpsOptions];
        const cur = String(row.joint_size || '').trim();
        if (cur && !list.some((opt) => opt.toLowerCase() === cur.toLowerCase())) {
            list.unshift(cur);
        }
        return list;
    }, [jointNpsOptions, row.joint_size]);
    const summary = [
        [
            row.mat_a_item ? `${row.mat_a_item}${hasClassItem(row.mat_a_item) && row.mat_a_class ? ` (${row.mat_a_class})` : ''}` : '',
            row.mat_b_item ? `${row.mat_b_item}${hasClassItem(row.mat_b_item) && row.mat_b_class ? ` (${row.mat_b_class})` : ''}` : '',
        ].filter(Boolean).join(' – '),
        row.joint_size || row.mat_a_size || row.mat_b_size,
        row.joint_type,
        row.welder,
    ].filter(Boolean).join(' · ');

    return (
        <div className="border rounded bg-white" style={messages.length ? { borderColor: 'var(--pcm-danger)' } : undefined}>
            <div className={`d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2${row.collapsed ? '' : ' border-bottom'}`}>
                <button
                    type="button"
                    className="btn btn-link p-0 text-start text-decoration-none d-flex flex-column flex-sm-row align-items-sm-center gap-sm-2 flex-grow-1"
                    style={{ minWidth: 150, maxWidth: '100%' }}
                    aria-expanded={!row.collapsed}
                    onClick={() => update({ collapsed: !row.collapsed })}
                >
                    <span className="fw-bold text-dark text-nowrap">
                        {jointTitle(row)}
                    </span>
                    {row.collapsed && summary && <span className="pcm-cell-sub text-truncate">{summary}</span>}
                </button>
                <div className="d-flex flex-wrap justify-content-end align-items-center gap-2 flex-shrink-0">
                    <FitupQcChip row={row} />
                    {row.joint_status && <JointStatusChip status={row.joint_status} />}
                    {onInsertAfter && (
                        <button
                            type="button"
                            className="btn btn-link btn-sm p-0 fw-semibold text-decoration-none"
                            style={{ color: '#1e3a8a', opacity: row.joint_no ? 1 : 0.45 }}
                            onClick={() => onInsertAfter(row._key)}
                            disabled={!row.joint_no}
                            title={row.joint_no ? `Sisipkan joint baru setelah ${row.joint_no} (mis. ${formatJointNo(jointSeq(row.joint_no), nextLetterSuffix(jointSuffix(row.joint_no)))})` : 'Isi Spool terlebih dahulu untuk menyisipkan joint'}
                            aria-label={`Insert joint setelah ${row.joint_no || `baris ${index + 1}`}`}
                        >
                            Insert Joint
                        </button>
                    )}
                    <button
                        type="button"
                        className="btn btn-link text-danger btn-sm p-0 fw-bold text-decoration-none"
                        onClick={remove}
                        disabled={row.joint_locked || row.joint_deletable === false}
                        title={row.joint_locked
                            ? 'Joint sudah diinspeksi atau diuji'
                            : (row.joint_deletable === false
                                ? `Joint sudah dikerjakan di lapangan (${row.joint_status}); tidak bisa dihapus`
                                : 'Hapus joint ini')}
                    >
                        Hapus
                    </button>
                </div>
            </div>

            {!row.collapsed && (
                <div className="p-3">
                    {messages.length > 0 && (
                        <div className="alert alert-danger py-2 small mb-3">{messages.map((m) => <div key={m}>{m}</div>)}</div>
                    )}
                    {row.fitup_qc_status === 'REJECTED' && !isFitupApproved(row) && (
                        <div className="alert alert-warning py-2 small mb-2">Fit-up ditolak QC{row.fitup_qc_note ? `: ${row.fitup_qc_note}` : ''}</div>
                    )}

                    {/* Row 1: Spool & Joint No (stacked labels konsisten dengan Point 4) */}
                    <div className="row g-3 mb-3">
                        <div className="col-12 col-md-6">
                            <FieldLabel htmlFor={id('spool')} label="Spool" />
                            <SearchSelect
                                inputId={id('spool')}
                                ariaLabel="Spool"
                                placeholder="Ketik atau Pilih Spool"
                                value={row.spool_no}
                                disabled={row.joint_locked}
                                allowCustom
                                options={spoolOptions.map((spool) => ({ value: spool, label: spool }))}
                                emptyText="Ketik nomor spool, mis. SP-01"
                                onChange={(value) => {
                                    const spool = normalizeSpool(value);
                                    if (spool === row.spool_no) return;
                                    const others = rows.filter((r) => r._key !== row._key);
                                    update({ spool_no: spool, joint_no: row.joint_no || (spool ? nextJointNo(others) : '') });
                                }}
                            />
                        </div>
                        <div className="col-12 col-md-6">
                            <FieldLabel htmlFor={id('joint_no')} label="Joint No" />
                            <input
                                id={id('joint_no')}
                                type="text"
                                className="form-control pcm-code"
                                value={row.joint_no}
                                readOnly
                                tabIndex={-1}
                                aria-readonly="true"
                                style={{ background: 'var(--pcm-canvas)', cursor: 'default' }}
                                title="Nomor joint dibuat otomatis per spool"
                                placeholder="Pilih Spool terlebih dahulu"
                            />
                        </div>
                    </div>

                    {/* Row 2: Material A & Material B dalam sub-card solid */}
                    <div className="row g-3 mb-3">
                        <div className="col-12 col-md-6">
                            {isoMaterials ? (
                                <JointIsoMaterialSelector
                                    side="a"
                                    title="Material A"
                                    row={row}
                                    rowIndex={index}
                                    isoMaterials={isoMaterials}
                                    setIsoMaterials={setIsoMaterials}
                                    setRows={setRows}
                                    update={update}
                                    masterOptions={masterOptions}
                                    materialStandards={materialStandards}
                                    pipeStandards={pipeStandards}
                                    systemParameters={systemParameters}
                                    onMasterAdded={onMasterAdded}
                                    canAddMaster={canAddMaster}
                                />
                            ) : (
                                <MaterialSide side="a" title="Material Item A" row={row} rowIndex={index} update={update} masterOptions={masterOptions} materialIndex={materialIndex} materialStandards={materialStandards} pipeStandards={pipeStandards} onMasterAdded={onMasterAdded} canAddMaster={canAddMaster} disabled={row.joint_locked} />
                            )}
                        </div>
                        <div className="col-12 col-md-6">
                            {isoMaterials ? (
                                <JointIsoMaterialSelector
                                    side="b"
                                    title="Material B"
                                    row={row}
                                    rowIndex={index}
                                    isoMaterials={isoMaterials}
                                    setIsoMaterials={setIsoMaterials}
                                    setRows={setRows}
                                    update={update}
                                    masterOptions={masterOptions}
                                    materialStandards={materialStandards}
                                    pipeStandards={pipeStandards}
                                    systemParameters={systemParameters}
                                    onMasterAdded={onMasterAdded}
                                    canAddMaster={canAddMaster}
                                />
                            ) : (
                                <MaterialSide side="b" title="Material Item B" row={row} rowIndex={index} update={update} masterOptions={masterOptions} materialIndex={materialIndex} materialStandards={materialStandards} pipeStandards={pipeStandards} onMasterAdded={onMasterAdded} canAddMaster={canAddMaster} disabled={row.joint_locked} />
                            )}
                        </div>
                    </div>

                    {/* Row 2B: Pilihan Ukuran Joint (NPS) dari NPS Material A & B untuk 1 joint = 1 ukuran DI */}
                    <div className="p-2 px-3 mb-3 rounded border" style={{ background: manualSizeRequired && !row.joint_size ? '#fffbeb' : '#f8fafc', borderColor: manualSizeRequired && !row.joint_size ? '#f59e0b' : 'var(--pcm-line)' }}>
                        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                            <div className="d-flex flex-wrap align-items-center gap-2 flex-grow-1" style={{ minWidth: 240 }}>
                                <label htmlFor={id('joint_size')} className="pcm-form-label mb-0 flex-shrink-0" style={{ width: 130 }}>
                                    Ukuran Joint (NPS)
                                </label>
                                <div style={{ minWidth: 190, flex: '1 1 190px', maxWidth: 280 }}>
                                    <PcmSelect
                                        id={id('joint_size')}
                                        ariaLabel="Ukuran Joint (NPS)"
                                        value={row.joint_size || ''}
                                        disabled={row.joint_locked || jointSizeSelectOptions.length === 0}
                                        onChange={(e) => update({ joint_size: e.target.value })}
                                    >
                                        <option value="">
                                            {jointSizeSelectOptions.length ? 'Pilih Ukuran Joint (NPS)' : 'Pilih Material A/B dulu'}
                                        </option>
                                        {jointSizeSelectOptions.map((opt) => (
                                            <option key={opt} value={opt}>{opt}</option>
                                        ))}
                                    </PcmSelect>
                                </div>
                            </div>
                            <span
                                className="pcm-chip fw-bold flex-shrink-0"
                                style={{
                                    background: computedDi > 0 ? '#eff6ff' : '#f1f5f9',
                                    color: computedDi > 0 ? '#1e40af' : '#64748b',
                                    border: `1px solid ${computedDi > 0 ? '#bfdbfe' : '#cbd5e1'}`,
                                    fontSize: '0.78rem',
                                }}
                            >
                                DI Joint: {computedDi > 0 ? `${computedDi.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} DI` : 'Belum dipilih'}
                            </span>
                        </div>
                        {manualSizeRequired && !row.joint_size && (
                            <div className="small fw-semibold mt-1" style={{ color: '#b45309' }}>
                                Item memiliki 2 ukuran atau lebih — wajib pilih NPS mana yang disambung pada joint ini.
                            </div>
                        )}
                    </div>

                    {/* Row 3: Parameter Pengelasan (Kiri) & Status QA/QC / Fabrication (Kanan) */}
                    <div className="row g-3 pt-3 border-top">
                        <div className="col-12 col-lg-6 d-flex flex-column gap-2">
                            <div className="d-flex align-items-center gap-2">
                                <label htmlFor={id('location')} className="pcm-form-label mb-0 flex-shrink-0" style={{ width: 120 }}>Welding Joint</label>
                                <div className="flex-grow-1">
                                    <PcmSelect id={id('location')} ariaLabel="Welding Joint" placeholder="Pilih Shop / Field" value={row.location || ''} onChange={(e) => update({ location: e.target.value })}>
                                        <option value="">Pilih Shop / Field</option>
                                        {WELDING_JOINTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                    </PcmSelect>
                                </div>
                            </div>
                            <div className="d-flex align-items-center gap-2">
                                <label htmlFor={id('length_mm')} className="pcm-form-label mb-0 flex-shrink-0" style={{ width: 120 }}>Panjang (mm)</label>
                                <input id={id('length_mm')} className="form-control flex-grow-1" type="number" min="0" step="0.01" value={row.length_mm || ''} disabled={row.joint_locked} onChange={(e) => update({ length_mm: e.target.value })} />
                            </div>
                            <div className="d-flex align-items-center gap-2">
                                <label htmlFor={id('thickness')} className="pcm-form-label mb-0 flex-shrink-0" style={{ width: 120 }}>Ketebalan / Sch</label>
                                <input id={id('thickness')} className="form-control flex-grow-1" value={row.thickness || ''} disabled={row.joint_locked} onChange={(e) => update({ thickness: e.target.value })} />
                            </div>
                            <div className="d-flex align-items-center gap-2">
                                <label htmlFor={id('joint_type')} className="pcm-form-label mb-0 flex-shrink-0" style={{ width: 120 }}>Type</label>
                                <div className="flex-grow-1">
                                    <PcmSelect id={id('joint_type')} ariaLabel="Type" placeholder="Pilih Tipe Sambungan" value={row.joint_type || ''} onChange={(e) => update({ joint_type: e.target.value })}>
                                        <option value="">Pilih Tipe Sambungan</option>
                                        {JOINT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                        {row.joint_type && !JOINT_TYPES.some(([value]) => value === row.joint_type) && <option value={row.joint_type}>{row.joint_type}</option>}
                                    </PcmSelect>
                                </div>
                            </div>
                        </div>

                        <div className="col-12 col-lg-6 d-flex flex-column gap-2">
                            {[
                                ['Fit Up Date', isoToDisplay(row.fit_date), 'QA/QC'],
                                ['Method', row.welding_process, 'QA/QC'],
                                ['Welder Stamp', row.welder, 'QA/QC'],
                                ['Welding Date', isoToDisplay(row.weld_date), 'Fabrication'],
                            ].map(([lbl, val, owner]) => (
                                <div key={lbl} className="d-flex align-items-center gap-2">
                                    <span className="pcm-form-label mb-0 flex-shrink-0" style={{ width: 115 }}>{lbl}</span>
                                    <div className="form-control bg-light pcm-code text-truncate flex-grow-1" aria-readonly="true">{val || '-'}</div>
                                    <span className="pcm-chip pcm-chip--neutral flex-shrink-0" style={{ fontSize: '0.72rem', padding: '0.2rem 0.55rem', borderRadius: '0.375rem' }}>{owner}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export function DrawingJointSheet({ isoMaterials, setIsoMaterials, rows, setRows, onRemoveUnmapped, materialIndex, materialStandards, pipeStandards, onMasterAdded, canAddMaster = false, systemParameters, errors, setErrors, loading }) {
    const masterOptions = useMemo(() => {
        const specsByItem = {};
        (materialStandards || []).forEach((std) => {
            const spec = std.specification || std.code;
            if (!std.category || !spec) return;
            (specsByItem[std.category] = specsByItem[std.category] || []).push(spec);
        });
        Object.keys(specsByItem).forEach((cat) => { specsByItem[cat] = uniqueSorted(specsByItem[cat]); });
        const sizes = Array.from(new Set((pipeStandards || []).map((p) => String(p.nps || '').trim()).filter(Boolean)))
            .sort((a, b) => (parseInch(a) - parseInch(b)) || naturalCompare(a, b))
            .map((value) => ({ value, label: value }));
        return {
            // Kategori umum "Fitting" tidak dipakai di joint; pilih jenis fitting-nya (Elbow, Tee, ...).
            items: uniqueSorted((materialStandards || []).map((std) => std.category))
                .filter((option) => option.value.toLowerCase() !== 'fitting'),
            specs: uniqueSorted((materialStandards || []).map((std) => std.specification || std.code)),
            specsByItem,
            sizes,
            schedules: uniqueSorted((pipeStandards || []).map((p) => p.schedule)).filter((o) => o.value !== 'N/A'),
        };
    }, [materialStandards, pipeStandards]);
    // Spool tidak lagi diestimasi di bagian 3: pilihan = spool yang sudah dipakai joint di drawing ini.
    const spools = useMemo(() => {
        const used = Array.from(new Set(rows.map((row) => row.spool_no).filter(Boolean))).sort(naturalCompare);
        return used.length ? used : ['SP-01'];
    }, [rows]);
    const flangeClasses = useMemo(() => buildFlangeClassOptions(systemParameters), [systemParameters]);
    const allCollapsed = rows.length > 0 && rows.every((row) => row.collapsed);

    // Joint baru ikut spool joint terakhir; nomornya = nomor terbesar di spool itu + 1.
    const addJoint = () => setRows((prev) => {
        const spool = [...prev].reverse().find((row) => row.spool_no)?.spool_no || spools[0];
        return [
            ...prev.map((row) => ({ ...row, collapsed: true })),
            { ...emptyJointRow(), spool_no: spool, joint_no: nextJointNo(prev) },
        ];
    });

    // Sisipkan joint baru tepat setelah grup joint nomor induknya pada spool yang sama (mis. J-04 -> J-04A, J-04B).
    const insertJointAfter = (anchorKey) => setRows((prev) => {
        const anchorIdx = prev.findIndex((r) => r._key === anchorKey);
        if (anchorIdx === -1) return prev;
        const anchor = prev[anchorIdx];
        const baseSeq = jointSeq(anchor.joint_no);
        const anchorSpool = String(anchor.spool_no || '').trim().toUpperCase();
        const newJointNo = nextInsertedJointNo(prev, anchor);
        const spool = anchor.spool_no || spools[0];
        let insertAt = anchorIdx + 1;
        if (baseSeq) {
            for (let i = anchorIdx + 1; i < prev.length; i += 1) {
                const sameSpool = !anchorSpool || String(prev[i].spool_no || '').trim().toUpperCase() === anchorSpool;
                if (sameSpool && jointSeq(prev[i].joint_no) === baseSeq) insertAt = i + 1;
                else break;
            }
        }
        const collapsed = prev.map((row) => ({ ...row, collapsed: true }));
        const inserted = { ...emptyJointRow(), spool_no: spool, joint_no: newJointNo };
        return [...collapsed.slice(0, insertAt), inserted, ...collapsed.slice(insertAt)];
    });

    // Joint lama yang punya spool tapi belum bernomor diberi nomor (kolom Joint No terkunci).
    useEffect(() => {
        if (!rows.some((row) => row.spool_no && !row.joint_no)) return;
        setRows((prev) => prev.reduce((done, row) => [
            ...done,
            row.spool_no && !row.joint_no ? { ...row, joint_no: nextJointNo([...done, ...prev]) } : row,
        ], []));
    }, [rows, setRows]);

    return (
        <div className="pcm-form-section mt-4">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                <div className="pcm-form-section__title mb-0">5. Joint &amp; Welding</div>
                {rows.length > 1 && (
                    <button type="button" className="btn btn-outline-secondary btn-sm fw-bold" onClick={() => setRows((prev) => prev.map((row) => ({ ...row, collapsed: !allCollapsed })))}>
                        {allCollapsed ? 'Buka Semua' : 'Lipat Semua'}
                    </button>
                )}
            </div>

            {loading ? (
                <div className="pcm-spec pcm-cell-sub text-center py-3">Memuat joint drawing...</div>
            ) : (
                <div className="d-grid gap-2" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
                    {rows.map((row, index) => (
                        <JointCard
                            isoMaterials={isoMaterials}
                            setIsoMaterials={setIsoMaterials}
                            key={row._key}
                            row={row}
                            index={index}
                            rows={rows}
                            setRows={setRows}
                            onInsertAfter={insertJointAfter}
                            onRemoveUnmapped={onRemoveUnmapped}
                            spoolOptions={spools}
                            masterOptions={{ ...masterOptions, flangeClasses }}
                            materialIndex={materialIndex}
                            materialStandards={materialStandards}
                            pipeStandards={pipeStandards}
                            systemParameters={systemParameters}
                            onMasterAdded={onMasterAdded}
                            canAddMaster={canAddMaster}
                            errors={errors}
                            setErrors={setErrors}
                        />
                    ))}
                    <button
                        type="button"
                        className="btn btn-outline-primary w-100 d-flex align-items-center justify-content-center gap-2 fw-bold py-2"
                        style={{ borderStyle: 'dashed' }}
                        onClick={addJoint}
                    >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                            <path d="M12 5v14M5 12h14" />
                        </svg>
                        {rows.length === 0 ? 'Tambah joint pertama' : 'Tambah Joint'}
                    </button>
                </div>
            )}
        </div>
    );
}
