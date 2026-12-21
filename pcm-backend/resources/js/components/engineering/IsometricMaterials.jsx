import React from 'react';
import { SearchSelect } from '../SearchSelect';
import { newSheetKey } from './DrawingJointSheet';

export function IsometricMaterials({ items, setItems, standards = [], loading }) {
    const update = (key, patch) => setItems((rows) => rows.map((row) => row.key === key ? { ...row, ...patch } : row));
    return <section className="pcm-form-section mb-4">
        <h2 className="h5 fw-bold">4. Material Isometric</h2>
        <p className="pcm-cell-sub">Isi jumlah aktual dari drawing. Daftar ini menjadi sumber BOM dan pilihan material joint. Material yang sudah dikeluarkan gudang akan ditandai untuk ditinjau bila berubah.</p>
        {loading ? <div role="status">Memuat material...</div> : items.map((item, index) => <div key={item.key} className="border-bottom py-3">
            <div className="d-flex justify-content-between mb-2"><strong>Item {index + 1}</strong><button type="button" className="btn btn-outline-danger btn-sm" onClick={() => setItems((rows) => rows.filter((r) => r.key !== item.key))}>Hapus material</button></div>
            <label className="form-label">Material Standard</label>
            <SearchSelect value={item.material_standard_id || ''} options={standards.map((s) => ({value:String(s.id),label:`${s.code} - ${s.specification}`}))} ariaLabel={`Material Standard item ${index + 1}`} placeholder="Pilih material standard" onChange={(id) => { const s = standards.find((s) => String(s.id) === String(id)); if(s) update(item.key,{material_standard_id:s.id,component_type:s.category,category:s.category,material_spec:s.specification,material_group:s.material_group || ''}); }} />
            <div className="row g-2 mt-1">{[['component_type','Komponen'],['material_spec','Spesifikasi'],['material_group','Material group'],['size','Ukuran'],['schedule','Schedule'],['class','Class'],['qty','Jumlah aktual'],['unit','Satuan'],['spool_no','Spool (opsional)']].map(([field,label]) => <div className="col-12 col-sm-6 col-lg-4" key={field}><label className="form-label" htmlFor={`${item.key}-${field}`}>{label}</label><input id={`${item.key}-${field}`} className="form-control" type={field === 'qty' ? 'number' : 'text'} min={field === 'qty' ? '0.01' : undefined} step={field === 'qty' ? '0.01' : undefined} value={item[field] ?? ''} onChange={(e) => update(item.key,{[field]:e.target.value})} required={['component_type','material_spec','material_group','size','qty','unit'].includes(field)} /></div>)}</div>
        </div>)}
        <button type="button" className="btn btn-outline-primary mt-3" disabled={loading} onClick={() => setItems((rows) => [...rows,{key:newSheetKey(),component_type:'',material_spec:'',material_group:'',size:'',qty:'',unit:''}])}>Tambah material</button>
    </section>;
}
