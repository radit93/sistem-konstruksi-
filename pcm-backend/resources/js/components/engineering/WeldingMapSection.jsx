import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { can } from '../../auth';
import { ProjectPageHead } from '../ui/PageLayout';
import { TablePagination } from '../qaqc/QcLayout';

export function WeldingMapSection({ user, projects = [], drawings = [], activeProjectId, onOpenDrawing }) {
    const [maps,setMaps]=useState([]), [loading,setLoading]=useState(true), [error,setError]=useState(''), [busy,setBusy]=useState(false);
    const [search,setSearch]=useState(''), [drawing,setDrawing]=useState(''), [location,setLocation]=useState(''), [page,setPage]=useState(1);
    const project=projects.find((p)=>String(p.id)===String(activeProjectId));
    useEffect(()=>{let live=true;setLoading(true);setError('');setSearch('');setDrawing('');setLocation('');setPage(1);api.get(`/welding-maps?project_id=${activeProjectId}`).then((rows)=>{if(live)setMaps(rows);}).catch((e)=>{if(live)setError(e.message);}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[activeProjectId]);
    const filtered=useMemo(()=>maps.filter((m)=>(!drawing||String(m.drawing_id)===drawing)&&(!location||m.location===location)&&(!search||[m.iso_drawing_no,m.joint_no,m.line_no,m.spool_no].some((v)=>String(v||'').toLowerCase().includes(search.toLowerCase())))),[maps,drawing,location,search]);
    const pages=Math.max(1,Math.ceil(filtered.length/15)), safe=Math.min(page,pages), visible=filtered.slice((safe-1)*15,safe*15);
    const download=async()=>{setBusy(true);setError('');try{const q=new URLSearchParams();if(drawing)q.set('drawing_id',drawing);if(location)q.set('location',location);if(search)q.set('search',search);await api.download(`/projects/${activeProjectId}/welding-map/excel?${q}`, 'Welding_Map.xlsx');}catch(e){setError(e.message);}finally{setBusy(false);}};
    return <div><ProjectPageHead module="Engineering" section="Welding Map" project={project} note="Joint berasal dari Isometric. Perubahan dilakukan pada drawing pemiliknya." />
        <div className="pcm-toolbar mb-3"><div className="pcm-register-search"><label className="form-label" htmlFor="wm-search">Cari joint atau ISO</label><input id="wm-search" className="form-control" type="search" value={search} onChange={(e)=>{setSearch(e.target.value);setPage(1);}} /></div>
            <div><label className="form-label" htmlFor="wm-iso">Isometric / Sheet</label><select id="wm-iso" className="form-select" value={drawing} onChange={(e)=>{setDrawing(e.target.value);setPage(1);}}><option value="">Semua Isometric</option>{drawings.filter((d)=>String(d.project_id)===String(activeProjectId)).map((d)=><option key={d.id} value={d.id}>{d.drawing_no} ({d.sheet || '-'})</option>)}</select></div>
            <div><label className="form-label" htmlFor="wm-location">Lokasi</label><select id="wm-location" className="form-select" value={location} onChange={(e)=>{setLocation(e.target.value);setPage(1);}}><option value="">Semua lokasi</option><option>Shop</option><option>Field</option></select></div>
            <button type="button" className="btn btn-primary" disabled={busy||loading||!activeProjectId} aria-busy={busy} onClick={download}>{busy?'Membuat Excel...':'Laporan Welding Map'}</button>
        </div>
        {error&&<div role="alert" className="alert alert-danger">{error}</div>}
        <p className="pcm-cell-sub">{filtered.length} joint, {filtered.reduce((n,m)=>n+Number(m.dia_inch||0),0).toLocaleString('id-ID')} DI. Excel mengikuti filter aktif.</p>
        <div className="pcm-card"><div className="table-responsive"><table className="table pcm-table"><thead><tr>{['Isometric / Sheet','Spool','Joint','Connection','Ukuran / DI','Lokasi','Aksi'].map((h)=><th key={h}>{h}</th>)}</tr></thead><tbody>
            {loading?<tr><td colSpan="7"><span role="status">Memuat Welding Map...</span></td></tr>:!visible.length?<tr><td colSpan="7">Belum ada joint yang sesuai. Tambahkan joint melalui form Isometric.</td></tr>:visible.map((m)=><tr key={m.id}><td><span className="pcm-code">{m.iso_drawing_no}</span><div className="pcm-cell-sub">{m.sheet || '-'} / {m.line_no || '-'}</div></td><td>{m.spool_no}</td><td>{m.joint_no}</td><td>{[m.mat_a_item ? `${m.mat_a_item}${m.mat_a_class ? ` (${m.mat_a_class})` : ''}` : '-', m.mat_b_item ? `${m.mat_b_item}${m.mat_b_class ? ` (${m.mat_b_class})` : ''}` : '-'].join(' - ')}<div className="pcm-cell-sub">{m.joint_type}</div></td><td>{m.size}<div className="pcm-cell-sub">{m.dia_inch} DI</div></td><td>{m.location}</td><td>{can(user,'drawing.write')&&drawings.some((d)=>d.id===m.drawing_id)?<button type="button" className="btn btn-outline-primary" onClick={()=>onOpenDrawing?.(drawings.find((d)=>d.id===m.drawing_id))}>Buka Isometric</button>:<span className="pcm-cell-sub">{m.drawing_id?'Mode baca':'ISO belum tertaut'}</span>}</td></tr>)}
        </tbody></table></div><TablePagination page={safe} totalItems={filtered.length} onPageChange={setPage} /></div>
    </div>;
}
