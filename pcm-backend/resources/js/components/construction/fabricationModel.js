/**
 * Aturan bersama tiga menu Fabrication (Shop, Fill, Field Erection):
 * cakupan joint per menu, tahap kerja Fabrication, dan angka ringkas.
 */

/** Jenis pekerjaan joint lapangan. Nilainya dipakai backend (erection_type). */
export const ERECTION_TYPES = [
    { value: 'FILL_WELD', label: 'Fill Weld' },
    { value: 'ASSEMBLY', label: 'Assembly' },
    { value: 'BOLTED', label: 'Bolted Connection' },
];

export const erectionTypeLabel = (value) => ERECTION_TYPES.find((type) => type.value === value)?.label || value || '-';

const isShop = (joint) => String(joint.shop_field || '').toLowerCase() === 'shop';
const isField = (joint) => String(joint.shop_field || '').toLowerCase() === 'field';

/**
 * Tiga menu Fabrication. `workTypes` = pilihan Work Type saat menambah joint
 * (kosong = joint dibuat otomatis dari Welding Map Engineering).
 */
export const FAB_MODES = {
    shop: {
        title: 'Fabrication Shop',
        badge: 'FABRICATION SHOP',
        csv: 'fabrication-shop.csv',
        workTypes: [],
        includes: (joint) => isShop(joint),
        emptyText: 'Belum ada joint shop weld. Joint dibuat otomatis dari Welding Map Engineering.',
    },
    fill: {
        title: 'Fabrication Fill',
        badge: 'FABRICATION FILL',
        csv: 'fabrication-fill.csv',
        workTypes: ['FILL_WELD'],
        includes: (joint) => isField(joint) && joint.erection_type === 'FILL_WELD',
        emptyText: 'Belum ada joint fill weld. Tambahkan lewat tombol Tambah Joint.',
    },
    erection: {
        title: 'Field Erection',
        badge: 'FIELD ERECTION',
        csv: 'field-erection.csv',
        workTypes: ['ASSEMBLY', 'BOLTED'],
        includes: (joint) => isField(joint) && ['ASSEMBLY', 'BOLTED'].includes(joint.erection_type),
        emptyText: 'Belum ada joint assembly atau bolted. Tambahkan lewat tombol Tambah Joint.',
    },
};

export const isBoltedJoint = (joint) => String(joint?.joint_type || '').toUpperCase() === 'BOLTED';

const PRE_WELD = ['PLANNED', 'RECEIVED', 'ISSUED'];

/**
 * Tahap kerja Fabrication untuk satu joint:
 * - qc     : belum disetujui QA/QC (Initial Check), hanya bisa dilihat.
 * - ready  : fit-up disetujui QC, siap dilas.
 * - repair : ditolak Visual/NDT, perlu dilas ulang.
 * - done   : sudah dilas (atau bolted sudah disetujui), menunggu / lolos test QC.
 */
export const fabStageOf = (joint) => {
    const status = String(joint?.status || 'PLANNED').toUpperCase();
    if (PRE_WELD.includes(status)) return 'qc';
    if (status === 'REPAIR') return 'repair';
    if (status === 'FITUP_OK') return isBoltedJoint(joint) ? 'done' : 'ready';
    return 'done';
};

export const FAB_STAGE_FILTERS = [
    ['qc', 'Menunggu QC'],
    ['ready', 'Siap Las'],
    ['repair', 'Repair'],
    ['done', 'Selesai'],
];

/** [varian chip, teks] untuk tahap joint. */
export const fabStageChip = (joint) => {
    const stage = fabStageOf(joint);
    if (stage === 'qc') {
        return joint?.fitup_qc_status === 'REJECTED' ? ['danger', 'Ditolak QC'] : ['neutral', 'Menunggu QC'];
    }
    if (stage === 'ready') return ['primary', 'Siap Las'];
    if (stage === 'repair') return ['warning', joint?.repair_status === 'CUT_OUT' ? 'Cut Out' : 'Repair'];
    return ['success', isBoltedJoint(joint) ? 'Selesai Pasang' : 'Selesai Las'];
};

export const emptyFabStats = () => ({ total: 0, qc: 0, ready: 0, repair: 0, done: 0 });

export const fabStats = (joints) => (joints || []).reduce((acc, joint) => {
    acc.total += 1;
    acc[fabStageOf(joint)] += 1;
    return acc;
}, emptyFabStats());

/** Nama joint sama dengan Engineering dan QA/QC: "SP-01 J-03". */
export const jointLabel = (joint) => [
    joint.spool_no,
    joint.seq != null && joint.seq !== '' ? `J-${String(joint.seq).padStart(2, '0')}` : `#${joint.id}`,
].filter(Boolean).join(' ');

export const drawingKey = (drawingNo) => String(drawingNo || '').trim().toLowerCase();

/** Urutan joint seperti form isometrik: drawing, spool, lalu nomor joint. */
export const compareJoints = (a, b) => String(a.drawing_no || '').localeCompare(String(b.drawing_no || ''), undefined, { numeric: true })
    || String(a.spool_no || '').localeCompare(String(b.spool_no || ''), undefined, { numeric: true })
    || (Number(a.seq) || 0) - (Number(b.seq) || 0)
    || (a.id || 0) - (b.id || 0);

export const matchesJointSearch = (joint, query) => {
    if (!query) return true;
    return [joint.drawing_no, joint.line_no, joint.spool_no, joint.welder, joint.wps, joint.item_a, joint.item_b, jointLabel(joint)]
        .some((value) => String(value || '').toLowerCase().includes(query));
};

/** "Sheet 1 of 5" ditulis ringkas "1 of 5", sama dengan tabel Engineering dan QA/QC. */
export const sheetLabel = (sheet) => String(sheet || '').replace(/^\s*sheet\s*/i, '').trim();
