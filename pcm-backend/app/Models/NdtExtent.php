<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Persentase NDT (RT/UT/PT) untuk satu line di satu project (D-8).
 * Line tanpa baris di tabel ini memakai 100%.
 */
class NdtExtent extends Model
{
    protected $fillable = ['project_id', 'line_no', 'percent', 'updated_by'];

    protected $casts = [
        'percent' => 'integer',
    ];

    public function project()
    {
        return $this->belongsTo(Project::class);
    }
}
