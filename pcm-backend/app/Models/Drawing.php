<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Drawing extends Model
{
    protected $fillable = [
        'project_id',
        'drawing_type',
        'pid_drawing_id',
        'ga_drawing_id',
        'drawing_no',
        'title',
        'line_no',
        'line_service',
        'material_spec',
        'fitup_specs',
        'size_range',
        'area',
        'sheet',
        'rev',
        'total_dia_inch',
        'total_joints',
        'total_spools',
        'spool_data',
        'scan_path',
        'scan_original_name',
        'distributed_to',
        'distribution_date',
        'status',
        'department_id',
    ];

    /** Kolom turunan untuk unique index (sheet ringkas); bukan data yang dibaca layar. */
    protected $hidden = ['sheet_key'];

    protected $casts = [
        'fitup_specs' => 'array',
        'material_items' => 'array',
        'spool_data' => 'array',
    ];

    public function project()
    {
        return $this->belongsTo(Project::class);
    }

    public function pidDrawing()
    {
        return $this->belongsTo(self::class, 'pid_drawing_id');
    }

    public function gaDrawing()
    {
        return $this->belongsTo(self::class, 'ga_drawing_id');
    }

    public function billOfMaterials()
    {
        return $this->hasMany(BillOfMaterial::class);
    }

    public function materialIssuings()
    {
        return $this->hasMany(MaterialIssuing::class);
    }

    /**
     * Sheet ringkas untuk membandingkan: "Sheet 1 of 2" dan "1 of 2" sama-sama "1 of 2".
     * Aturannya sama dengan kolom turunan drawings.sheet_key.
     */
    public static function sheetKey(?string $sheet): string
    {
        return trim(str_replace('sheet', '', strtolower((string) $sheet)));
    }
}
