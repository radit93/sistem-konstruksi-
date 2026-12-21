import React, { useEffect, useState } from 'react';
import { api } from '../../api';

/**
 * Isi tambahan modal detail isometrik (Engineering). Data diambil sekali dari
 * GET /drawings/{id}/detail; bagian yang tidak boleh dibaca role bernilai null.
 */
export function useDrawingDetail(drawingId) {
    const [state, setState] = useState({ detail: null, loading: false, error: '' });

    useEffect(() => {
        if (!drawingId) {
            setState({ detail: null, loading: false, error: '' });
            return undefined;
        }
        let active = true;
        setState({ detail: null, loading: true, error: '' });
        api.get(`/drawings/${drawingId}/detail`)
            .then((detail) => active && setState({ detail, loading: false, error: '' }))
            .catch((err) => active && setState({ detail: null, loading: false, error: err.message || 'Gagal memuat detail drawing.' }));
        return () => { active = false; };
    }, [drawingId]);

    if (state.detail && String(state.detail.drawing?.id) !== String(drawingId)) return {detail:null,loading:Boolean(drawingId),error:''};
    return state;
}

function Spec({ label, value, mono = false, col = 'col-6 col-md-3' }) {
    return (
        <div className={col}>
            <div className="pcm-spec">
                <span className="pcm-spec__label">{label}</span>
                <span className={`pcm-spec__value${mono ? ' pcm-code' : ''}`}>{value || value === 0 ? value : '-'}</span>
            </div>
        </div>
    );
}

function SectionTitle({ children }) {
    return <div className="pcm-form-section__title mb-2 mt-3">{children}</div>;
}

function Notice({ children }) {
    return <div className="pcm-spec pcm-cell-sub text-center py-3">{children}</div>;
}

function LoadState({ loading, error }) {
    if (loading) return <Notice>Memuat data terkait drawing...</Notice>;
    if (error) return <div className="alert alert-danger py-2 small mb-0">{error}</div>;
    return null;
}

const pair = (a, b, unit = '') => {
    const parts = [a, b].filter((v) => v !== null && v !== undefined && v !== '');
    return parts.length ? `${parts.join(' / ')}${unit}` : '-';
};

function ProgressTile({ label, done, total }) {
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return (
        <div className="col-6 col-md">
            <div className="pcm-spec">
                <span className="pcm-spec__label">{label}</span>
                <span className="pcm-spec__value">{total > 0 ? `${done} / ${total}` : '-'}</span>
                <div
                    className="mt-1 rounded"
                    style={{ height: 4, background: 'var(--pcm-line-soft)' }}
                    role="progressbar"
                    aria-label={label}
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                >
                    <div className="rounded" style={{ height: 4, width: `${pct}%`, background: pct === 100 ? 'var(--pcm-success)' : 'var(--pcm-primary)' }} />
                </div>
            </div>
        </div>
    );
}

/** Bagian modal detail isometrik: data proses line dan progres lapangan. */
export function DrawingSummaryExtra({ drawing, detail, loading, error }) {
    const line = detail?.line_service;
    const progress = detail?.progress;
    const welded = detail?.joints ? detail.joints.filter((j) => String(j.joint_type).toUpperCase() !== 'BOLTED').length : 0;

    return (
        <>
            <SectionTitle>Data Proses (Line Service)</SectionTitle>
            {loading || error ? <LoadState loading={loading} error={error} /> : !drawing.line_no ? (
                <Notice>Drawing ini belum punya Line Number.</Notice>
            ) : !line ? (
                <Notice>Line {drawing.line_no} belum terdaftar di menu Line Service.</Notice>
            ) : (
                <div className="row g-3">
                    <Spec label="Fluida / Kode" value={pair(line.service_name, line.fluid_code)} />
                    <Spec label="Piping Class" value={line.piping_class} mono />
                    <Spec label="Design Press / Temp" value={pair(line.design_press, line.design_temp)} />
                    <Spec label="Operating Press / Temp" value={pair(line.operating_press, line.operating_temp)} />
                    <Spec label="Test Pressure" value={line.test_press} />
                    <Spec label="Test Medium" value={line.test_medium} />
                    <Spec label="Insulasi" value={line.insulation} col="col-12 col-md-6" />
                </div>
            )}

            <SectionTitle>Progres Lapangan</SectionTitle>
            {loading || error ? <LoadState loading={loading} error={error} /> : !progress ? (
                <Notice>Role Anda tidak punya akses membaca progres joint.</Notice>
            ) : progress.total === 0 ? (
                <Notice>Belum ada joint lapangan untuk drawing ini.</Notice>
            ) : (
                <div className="row g-2">
                    <ProgressTile label="Fit-Up" done={progress.fitup} total={progress.total} />
                    <ProgressTile label="Las" done={progress.welded} total={welded} />
                    <ProgressTile label="Visual" done={progress.visual} total={progress.total} />
                    <ProgressTile label="NDT (wajib)" done={progress.ndt} total={progress.ndt_required} />
                    <ProgressTile label="Uji Tekan" done={progress.tested} total={progress.total} />
                    <div className="col-6 col-md">
                        <div className="pcm-spec">
                            <span className="pcm-spec__label">Repair Terbuka</span>
                            <span className="pcm-spec__value" style={{ color: progress.repair_open ? 'var(--pcm-warning)' : undefined }}>
                                {progress.repair_open}
                            </span>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
