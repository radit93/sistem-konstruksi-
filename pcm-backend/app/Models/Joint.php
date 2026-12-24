<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Joint extends Model
{
    protected $fillable = [
        'project_id', 'drawing_id', 'drawing_no', 'line_no', 'spool_no', 'seq', 'joint_suffix', 'item_a', 'spec_a', 'item_b', 'spec_b',
        'size_in', 'shop_field', 'joint_type', 'erection_type', 'method', 'wps', 'welder', 'fit_date', 'weld_date',
        'visual', 'status', 'department_id',
        // Checklist konstruksi (fit-up QC & parameter pengelasan)
        'fitup_alignment', 'fitup_root_gap', 'fitup_bevel', 'fitup_hi_low', 'fitup_tack_weld',
        'fitup_inspector', 'fitup_inspection_date', 'welding_process', 'filler_material',
        'preheat', 'interpass_temperature', 'construction_remarks',
        // Repair tracking
        'repair_no', 'repair_defect', 'repair_method', 'repair_welder', 'repair_date', 'repair_status',
        'repair_cycle', 'repair_remarks',
    ];

    /** Kolom turunan untuk unique index; bukan data yang dibaca layar. */
    protected $hidden = ['spool_key', 'drawing_ref'];

    /*
     * ndt_selected dan ndt_reason sengaja tidak ada di $fillable: hanya
     * NdtSamplingService yang boleh mengisinya (forceFill), bukan form joint.
     */
    protected $casts = [
        'ndt_selected' => 'boolean',
    ];

    public function project()
    {
        return $this->belongsTo(Project::class);
    }

    public function drawing()
    {
        return $this->belongsTo(Drawing::class);
    }

    public function inspections()
    {
        return $this->hasMany(Inspection::class);
    }

    /** Paket uji (hydrotest/pneumatic) yang memuat joint ini. */
    public function testPackages()
    {
        return $this->belongsToMany(TestPackage::class, 'joint_test_package')
            ->withTimestamps();
    }
}
