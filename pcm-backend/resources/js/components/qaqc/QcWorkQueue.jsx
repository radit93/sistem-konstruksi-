import React from 'react';

/*
 * Antrian kerja QA/QC (Fase 1 analisis QC-1 dan QC-3): titik mulai kerja
 * harian. Semua angka dihitung dari status resmi joint dan flag ndt_required
 * dari API, tanpa daftar status buatan sendiri.
 */

const isBolted = (j) => (j?.joint_type || '').toUpperCase() === 'BOLTED';
const statusOf = (j) => (j?.status || 'PLANNED').toUpperCase();

/**
 * Kelompok antrian sebuah joint, atau null bila belum masuk wilayah QC.
 * vt     : sudah dilas (baut: sudah fit-up), menunggu inspeksi visual
 * ndt    : lolos visual dan wajib RT/UT/PT (sampel atau line 100%)
 * repair : FAIL, menunggu las ulang oleh Fabrication
 * clear  : lolos QC (NDT_OK/TESTED, baut lolos visual, atau bukan sampel NDT)
 */
export function qcQueueOf(j) {
    const status = statusOf(j);
    if (status === 'REPAIR') return 'repair';
    if (status === (isBolted(j) ? 'FITUP_OK' : 'WELDED')) return 'vt';
    if (status === 'VISUAL_OK') {
        if (isBolted(j)) return 'clear';
        return j?.ndt_required === false ? 'clear' : 'ndt';
    }
    if (status === 'NDT_OK' || status === 'TESTED') return 'clear';
    return null;
}

export const QC_QUEUES = [
    {
        key: 'vt',
        label: 'Menunggu Visual (VT)',
        hint: 'Sudah dilas Fabrication. Catat hasil VT.',
        tone: 'var(--pcm-primary)',
    },
    {
        key: 'ndt',
        label: 'Menunggu NDT',
        hint: 'Lolos VT dan wajib RT/UT/PT.',
        tone: 'var(--pcm-warning-ink)',
    },
    {
        key: 'repair',
        label: 'Repair',
        hint: 'Gagal inspeksi. Menunggu las ulang Fabrication.',
        tone: 'var(--pcm-danger)',
    },
    {
        key: 'clear',
        label: 'Lolos QC',
        hint: 'Siap dimasukkan ke test package.',
        tone: 'var(--pcm-success)',
    },
];

const STEPS = [
    ['1', 'Visual (VT)', 'Joint yang sudah dilas diperiksa visual. PASS menjadi VISUAL_OK, FAIL menjadi REPAIR.'],
    ['2', 'NDT', 'Joint sampel (atau semua joint bila line 100%) diperiksa RT/UT/PT. Atur persen dan sampel di tab Rencana NDT.'],
    ['3', 'Repair', 'Joint FAIL dilas ulang oleh Fabrication, lalu diperiksa ulang mulai dari VT. Repair ketiga harus cut-out.'],
    ['4', 'Lolos QC', 'Joint siap masuk test package. Joint bukan sampel ikut lolos setelah sampel lot welder-nya lolos NDT.'],
];

/**
 * @param {{
 *   joints: Array<object>,
 *   active: string,
 *   onSelect: (key: string) => void,
 * }} props
 */
export function QcWorkQueue({ joints = [], active = '', onSelect }) {
    const counts = { vt: 0, ndt: 0, repair: 0, clear: 0 };
    let rewelded = 0;
    joints.forEach((j) => {
        const queue = qcQueueOf(j);
        if (queue) counts[queue] += 1;
        if (queue === 'vt' && j.repair_no) rewelded += 1;
    });

    const [showGuide, setShowGuide] = React.useState(false);

    return (
        <div className="mb-3">
            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
                <span className="small fw-bold text-uppercase" style={{ color: 'var(--pcm-muted)', letterSpacing: '0.04em' }}>
                    Antrian Inspeksi
                </span>
                <div className="d-flex align-items-center gap-2">
                    {active && (
                        <button type="button" className="btn btn-link btn-sm p-0" onClick={() => onSelect('')}>
                            Tampilkan semua joint
                        </button>
                    )}
                    <button
                        type="button"
                        className="btn btn-link btn-sm p-0"
                        aria-expanded={showGuide}
                        onClick={() => setShowGuide((v) => !v)}
                    >
                        {showGuide ? 'Tutup alur QC' : 'Lihat alur QC'}
                    </button>
                </div>
            </div>

            <div className="row g-2">
                {QC_QUEUES.map((q) => {
                    const selected = active === q.key;
                    return (
                        <div key={q.key} className="col-6 col-lg-3">
                            <button
                                type="button"
                                onClick={() => onSelect(selected ? '' : q.key)}
                                aria-pressed={selected}
                                className="w-100 h-100 text-start bg-white border rounded p-3 shadow-sm"
                                style={{
                                    borderColor: selected ? q.tone : undefined,
                                    boxShadow: selected ? `inset 0 0 0 1px ${q.tone}` : undefined,
                                }}
                            >
                                <span className="d-block small fw-bold" style={{ color: q.tone }}>{q.label}</span>
                                <strong className="d-block h4 fw-bolder mb-1 pcm-code" style={{ color: 'var(--pcm-ink)' }}>
                                    {counts[q.key]}
                                </strong>
                                <span className="d-block small text-muted">
                                    {q.key === 'vt' && rewelded > 0 ? `${q.hint} Termasuk ${rewelded} las ulang.` : q.hint}
                                </span>
                            </button>
                        </div>
                    );
                })}
            </div>

            {showGuide && (
                <div className="bg-white border rounded p-3 mt-2">
                    <div className="row g-3">
                        {STEPS.map(([no, title, text]) => (
                            <div key={no} className="col-12 col-md-6 col-xl-3">
                                <div className="d-flex gap-2">
                                    <span
                                        className="pcm-chip pcm-chip--primary pcm-code flex-shrink-0"
                                        style={{ height: 'fit-content' }}
                                    >
                                        {no}
                                    </span>
                                    <div>
                                        <div className="fw-bold small" style={{ color: 'var(--pcm-ink)' }}>{title}</div>
                                        <div className="small text-muted">{text}</div>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
