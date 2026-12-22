import React from 'react';
export function IsometricDetailSummary({detail,loading,error,onEdit}) {
    const ready=detail&&!loading&&!error;
    const value=(key)=>loading?'Memuat...':error?'Gagal memuat':ready?(detail.iso_actual?.[key]?.join(', ')||'-'):'-';
    return <>
        <div className="pcm-form-section__title mb-2 mt-3">Spesifikasi Isometric</div>
        <div className="row g-3">{[['sizes','Size (NPS)'],['schedules','Schedule'],['classes','Class']].map(([key,label])=><div className="col-12 col-sm-4" key={key}><div className="pcm-spec"><span className="pcm-spec__label">{label}</span><span className="pcm-spec__value">{value(key)}</span></div></div>)}
        </div>
        <div className="row g-3 mt-2">
            <div className="col-12 col-sm-4"><div className="pcm-spec"><span className="pcm-spec__label">Jumlah Joint ISO</span><span className="pcm-spec__value" role="status">{loading?'Memuat...':error?'Gagal memuat':ready&&detail.iso_actual?`${detail.iso_actual.joints} joint`:'-'}</span></div></div>
            <div className="col-12 col-sm-4"><div className="pcm-spec"><span className="pcm-spec__label">Total Dia-Inch</span><span className="pcm-spec__value">{loading?'Memuat...':error?'Gagal memuat':ready?(detail.iso_actual?.dia_inch??'-'):'-'}</span></div></div>
            <div className="col-12 col-sm-4"><div className="pcm-spec"><span className="pcm-spec__label">Total Spool</span><span className="pcm-spec__value">{loading?'Memuat...':error?'Gagal memuat':ready?(detail.iso_actual?.spools??'-'):'-'}</span></div></div>
        </div>
        {error&&<div role="alert" className="alert alert-danger mt-3">{error}</div>}
        {ready&&<section className="mt-3"><div className="d-flex flex-wrap justify-content-between gap-2 mb-2"><div><h3 className="h5 mb-0">Material Isometric</h3><small className="pcm-cell-sub">Qty &amp; satuan diisi dan dikelola di Bill of Materials.</small></div>{onEdit&&<button type="button" className="btn btn-outline-primary" onClick={onEdit}>Ubah di Isometric</button>}</div>
            <div className="table-responsive"><table className="table pcm-table"><thead><tr>{['Item','Komponen','Spesifikasi','Size (NPS)','Schedule','Class'].map((label)=><th key={label}>{label}</th>)}</tr></thead><tbody>{!detail.iso_materials?.length?<tr><td colSpan="6">Belum ada material yang diisi pada Isometric ini.</td></tr>:detail.iso_materials.map((m,i)=><tr key={m.key||i}><td>{i+1}</td><td>{m.component_type||'-'}</td><td>{m.material_spec||'-'}</td><td>{m.size||'-'}</td><td>{m.schedule||'-'}</td><td>{m.class||'-'}</td></tr>)}</tbody></table></div>
        </section>}
    </>;
}
